// An in-memory stand-in for HandLedger that follows the contract's rules by running the shared engine. Writes execute
// at call time, in call order, like queued transactions; each one mines a block. Test-only fault switches live here,
// never in production code.
import {
  Phase,
  applyAction,
  applyDeal,
  applyTimeout,
  deal,
  deriveDeck,
  hasContractSignatureForm,
  holeCommitment,
  openHand as openEngineHand,
  postBlind,
  rank7,
  settle as settleEngine,
  voidHand as voidEngineHand,
  type HandState,
} from "@telcoinpoker/shared";
import { decodeAbiParameters, keccak256, type Address, type Hex } from "viem";
import {
  CallRevertedError,
  HaltedError,
  TooEarlyError,
  type ActCall,
  type ActedEvent,
  type ActResult,
  type BlindEvent,
  type Blinds,
  type BuyInCall,
  type ChainAdapter,
  type ChainSeat,
  type ClaimBlocker,
  type HandSnapshot,
  type HandStart,
  type HandStarted,
  type HandStatus,
  type Included,
  type LeaveCall,
  type OnChainTableConfig,
  type PlayerCall,
  type SettledEvent,
  type SettledStacks,
  type StreetDeal,
  type TableChainState,
  type VoidedEvent,
} from "../../src/table/types";
import type { CallKind } from "../../src/table/relayer";
import { ClockSkew, SupersededError } from "../../src/table/timeGate";
import type { TxTimings } from "../../src/table/txTimings";

export const LEDGER: Address = "0x00000000000000000000000000000000000000a1";
export const RELAYER: Address = "0x00000000000000000000000000000000000000b1";

export const TEST_CONFIG: OnChainTableConfig = {
  smallBlind: 5n,
  bigBlind: 10n,
  minBuyIn: 100n,
  maxBuyIn: 5_000n,
  maxSeats: 6,
  rakeBps: 500,
  rakeCap: 20n,
  // Seconds of chain time. Long, so nothing times out in a test unless the test shortens them.
  actTimeout: 30,
  seedTimeout: 30,
  settleTimeout: 60,
  relayer: RELAYER,
  handFee: 0n,
};

interface FakeHand {
  snapshot: HandSnapshot;
  seedHash: Hex;
  started: boolean;
  seeds: Hex[];
  commitments: readonly Hex[] | null;
  posted: number[];
  engine: HandState;
  /** Unix seconds of the last progress, on the fake chain's clock. */
  lastProgress: number;
  done: number | null;
}

interface Core {
  block: bigint;
  config: OnChainTableConfig;
  seats: Map<number, ChainSeat>;
  keys: Map<string, Address>;
  lobby: Map<string, bigint>;
  openHandId: bigint;
  unswept: bigint;
  swept: bigint;
  /** Hand fees held by the table and not claimed yet, and the total claimed. */
  unclaimed: bigint;
  claimed: bigint;
  /** The chain's clock runs this many seconds behind the server's: a time-gated call sent on time reverts as too early. */
  clockLagSeconds: number;
  /** What each void left behind, read at the moment of the void: the seat stacks by seat number and the unclaimed fees. */
  voids: { handId: bigint; stacks: Map<number, bigint>; unclaimed: bigint }[];
  hands: Map<bigint, FakeHand>;
  lastButton: number | null;
  halted: string | null;
  failNext: Set<CallKind>;
  acted: Map<bigint, ActedEvent[]>;
  sent: CallKind[];
  /** Date.now() of each entry of `sent`, same index. */
  sentAt: number[];
  /** Runs just before an act is processed, to model another submission winning the seq. */
  beforeAct: (() => void) | null;
  /** Null: a ledger deployed before the blinds could change. */
  blindLevel: number | null;
}

const key = (a: string): string => a.toLowerCase();

export class FakeLedger implements ChainAdapter {
  readonly chainId = 2017;
  readonly handLedger = LEDGER;
  readonly core: Core;
  /** A hung adapter never answers: it models a process that died mid-hand. */
  hang = false;
  /** False: no write reports its block's timestamp, as when the real adapter could not read the block. */
  blockTimes = true;
  /** Told about every write, as the real relayer does. */
  timings: TxTimings | null = null;

  constructor(core?: Core) {
    this.core = core ?? {
      block: 100n,
      config: TEST_CONFIG,
      seats: new Map(),
      keys: new Map(),
      lobby: new Map(),
      openHandId: 0n,
      unswept: 0n,
      swept: 0n,
      unclaimed: 0n,
      claimed: 0n,
      clockLagSeconds: 0,
      voids: [],
      hands: new Map(),
      lastButton: null,
      halted: null,
      failNext: new Set(),
      acted: new Map(),
      sent: [],
      sentAt: [],
      beforeAct: null,
      blindLevel: 0,
    };
  }

  /** A second adapter over the same chain, as a restarted process would have. */
  fork(): FakeLedger {
    return new FakeLedger(this.core);
  }

  seatPlayer(seat: number, owner: Address, stack: bigint, sessionKey: Address | null): void {
    this.core.seats.set(seat, { seat, owner, stack, leaving: false });
    if (sessionKey !== null) this.core.keys.set(key(owner), sessionKey);
  }

  /** Stacks, lobby balances, unswept and swept rake: constant over time when chips are conserved. */
  totalChips(): bigint {
    const lobby = [...this.core.lobby.values()].reduce((s, x) => s + x, 0n);
    return this.totalStacks() + lobby + this.core.unswept + this.core.swept;
  }

  totalStacks(): bigint {
    return [...this.core.seats.values()].reduce((s, x) => s + x.stack, 0n);
  }

  // ------------------------------------------------------------------ plumbing

  #held: Promise<void> | null = null;
  readonly #skew = new ClockSkew();

  clockSkewMs(): number {
    return this.#skew.ms(Date.now());
  }

  clockOffsetMs(): number {
    return this.#skew.offsetMs(Date.now());
  }

  #blockTime(): number | null {
    return this.blockTimes ? this.#nowS() : null;
  }

  /** From now on every write waits, in call order, until the returned function is called: transactions queued behind a slow block. */
  holdWrites(): () => void {
    let release = (): void => undefined;
    this.#held = new Promise<void>((resolve) => {
      release = resolve;
    });
    return () => {
      this.#held = null;
      release();
    };
  }

  #write<T>(kind: CallKind, run: () => T): Promise<T> {
    if (this.#held !== null) return this.#held.then(() => this.#write(kind, run));
    if (this.hang) return new Promise<T>(() => undefined);
    const { core } = this;
    if (core.halted !== null) return Promise.reject(new HaltedError(core.halted));
    core.sent.push(kind);
    core.sentAt.push(Date.now());
    if (core.failNext.delete(kind)) {
      // Like the relayer: a player-signed buy-in or leave that reverts after its simulation passed fails alone, and so do removeSeat and openHand.
      if (kind === "openHand" || kind === "buyIn" || kind === "requestLeave" || kind === "removeSeat") return Promise.reject(new CallRevertedError(kind));
      return this.#fail(`${kind} reverted`);
    }
    core.block += 1n;
    this.#skew.observe(this.#nowS(), Date.now()); // the block's timestamp is the chain's clock at this moment
    try {
      // Execute now (call order is nonce order) but answer on a later macrotask, so timers and tests can run.
      const sentAtMs = Date.now();
      const openBefore = core.openHandId;
      const value = run();
      const outside = kind === "buyIn" || kind === "requestLeave" || kind === "removeSeat" || kind === "sweepRake" || kind === "claimHandFees" || kind === "setBlindLevel";
      const tx = { kind, handId: outside ? null : openBefore || core.openHandId, sentAtMs, blockNumber: core.block, blockTimestamp: this.#blockTime() };
      return new Promise<T>((resolve) =>
        setTimeout(() => {
          this.timings?.record({ ...tx, seenAtMs: Date.now() });
          resolve(value);
        }, 0),
      );
    } catch (error) {
      // Like the real adapter: a time-gated call that came too early is retriable and halts nothing.
      if (error instanceof TooEarlyError || error instanceof SupersededError) return Promise.reject(error);
      if (kind === "removeSeat" || kind === "openHand") return Promise.reject(new CallRevertedError(kind));
      return this.#fail(`${kind} reverted:${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The chain's clock in unix seconds. It moves with real time, never with blocks. */
  #nowS(): number {
    return Math.floor(Date.now() / 1000) - this.core.clockLagSeconds;
  }

  #fail<T>(reason: string): Promise<T> {
    this.core.halted = reason;
    return Promise.reject(new HaltedError(reason));
  }

  #hand(handId: bigint): FakeHand {
    const hand = this.core.hands.get(handId);
    if (hand === undefined) throw new Error("UnknownHand");
    return hand;
  }

  #included(): Included {
    return { blockNumber: this.core.block, txHash: `0x${this.core.block.toString(16).padStart(64, "0")}`, blockTime: this.#blockTime() };
  }

  #sync(hand: FakeHand): void {
    hand.snapshot.seats.forEach((seat, pos) => {
      const s = this.core.seats.get(seat);
      if (s !== undefined) s.stack = hand.engine.stacks[pos] as bigint;
    });
  }

  #release(seat: number): void {
    const s = this.core.seats.get(seat);
    if (s === undefined) return;
    this.core.seats.delete(seat);
    this.core.lobby.set(key(s.owner), (this.core.lobby.get(key(s.owner)) ?? 0n) + s.stack);
  }

  #finish(hand: FakeHand, phase: number): void {
    hand.done = phase;
    this.core.openHandId = 0n;
    for (const seat of hand.snapshot.seats) {
      const s = this.core.seats.get(seat);
      if (s !== undefined && (s.leaving || s.stack === 0n)) this.#release(seat);
    }
  }

  #inOpenHand(seat: number): boolean {
    const open = this.core.hands.get(this.core.openHandId);
    return open !== undefined && open.done === null && open.snapshot.seats.includes(seat);
  }

  #leave(seat: number): void {
    const s = this.core.seats.get(seat);
    if (s === undefined) throw new Error("NotSeated");
    if (s.leaving) throw new Error("AlreadyLeaving");
    if (this.#inOpenHand(seat)) s.leaving = true;
    else this.#release(seat);
  }

  // ------------------------------------------------------------------ reads

  chainBlock(): bigint {
    return this.core.block;
  }

  blockNumber(): Promise<bigint> {
    return Promise.resolve(this.core.block);
  }

  seatOf(_table: number, seat: number): Promise<ChainSeat> {
    const held = this.core.seats.get(seat);
    return Promise.resolve(held === undefined ? { seat, owner: "0x0000000000000000000000000000000000000000", stack: 0n, leaving: false } : { ...held });
  }

  loadTable(): Promise<TableChainState> {
    const { core } = this;
    return Promise.resolve({
      config: core.config,
      seats: [...core.seats.values()].sort((a, b) => a.seat - b.seat).map((s) => ({ ...s })),
      openHandId: core.openHandId,
      unsweptRake: core.unswept,
      unclaimedFees: core.unclaimed,
      blindLevel: core.blindLevel,
    });
  }

  handStatus(handId: bigint): Promise<HandStatus> {
    const hand = this.#hand(handId);
    const engine = hand.engine;
    let phase: number = hand.started ? engine.phase : Phase.Opened;
    if (hand.done !== null) phase = hand.done;
    const actorSeat = phase === Phase.Betting && engine.toAct !== null ? (engine.seatNumbers[engine.toAct] as number) : null;
    return Promise.resolve({ phase: phase as HandStatus["phase"], lastProgress: hand.lastProgress, actorSeat });
  }

  settledSince(_table: number, after: bigint): Promise<SettledStacks[]> {
    const settled = [...this.core.hands]
      .filter(([handId, hand]) => handId > after && hand.done === Phase.Settled)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([handId, { snapshot, engine }]) => ({
        handId,
        rows: snapshot.owners.map((owner, i) => ({ owner, stack: snapshot.stacks[i] as bigint, stackAfter: engine.stacks[i] as bigint })),
      }));
    return Promise.resolve(settled);
  }

  readActed(handId: bigint, fromSeq: number): Promise<ActedEvent[]> {
    return Promise.resolve((this.core.acted.get(handId) ?? []).filter((e) => e.seq >= fromSeq));
  }

  simulate(call: PlayerCall): Promise<string | null> {
    if (call.kind !== "act") return Promise.resolve(null);
    const hand = this.core.hands.get(call.handId);
    if (hand === undefined || hand.engine.nextSeq !== call.seq) return Promise.resolve(null);
    if (!hasContractSignatureForm(call.signature)) return Promise.resolve("BadSignature");
    try {
      applyAction(hand.engine, { pos: hand.engine.toAct as number, action: call.action as 0, amount: call.amount });
      return Promise.resolve(null);
    } catch (error) {
      return Promise.resolve(error instanceof Error ? error.message : "revert");
    }
  }

  #keyReadsHeld: Promise<void> | null = null;

  /** From now on every session key read waits until the returned function is called: a loop that has read the seats but not yet sent. */
  holdKeyReads(): () => void {
    let release = (): void => undefined;
    this.#keyReadsHeld = new Promise<void>((resolve) => {
      release = resolve;
    });
    return () => {
      this.#keyReadsHeld = null;
      release();
    };
  }

  async activeSessionKey(owner: Address): Promise<Address | null> {
    if (this.#keyReadsHeld !== null) await this.#keyReadsHeld;
    return this.core.keys.get(key(owner)) ?? null;
  }

  // What the contracts would refuse a buy-in for. Empty and false until a test says otherwise.
  readonly staff = new Set<string>();
  readonly flagged = new Set<string>();
  moneyInPaused = false;

  /** Like the real adapter's, without the key's expiry: a key in `core.keys` is a lasting one. */
  claimBlocker(player: Address, minBuyIn: bigint): Promise<ClaimBlocker | null> {
    const who = key(player);
    if (this.staff.has(who)) return Promise.resolve("staff");
    if (this.moneyInPaused) return Promise.resolve("paused");
    if (this.flagged.has(who)) return Promise.resolve("flagged");
    if ((this.core.lobby.get(who) ?? 0n) < minBuyIn) return Promise.resolve("balance");
    return Promise.resolve(this.core.keys.has(who) ? null : "sessionKey");
  }

  halt(reason: string): void {
    this.core.halted ??= reason;
  }

  // ------------------------------------------------------------------ writes

  openHand(_table: number, handId: bigint, seedHash: Hex): Promise<HandSnapshot | null> {
    const { core } = this;
    // Like the contract's snapshot: a seat that cannot pay the hand fee and keep a chip sits the hand out.
    const eligibleNow = (): ChainSeat[] =>
      [...core.seats.values()]
        .filter((s) => !s.leaving && s.stack > core.config.handFee && core.keys.has(key(s.owner)))
        .sort((a, b) => a.seat - b.seat);
    if (eligibleNow().length < 2 || core.openHandId !== 0n) return Promise.resolve(null);
    return this.#write<HandSnapshot | null>("openHand", () => {
      // Like the contract: the seats are read when the transaction runs, not when it was simulated.
      const eligible = eligibleNow();
      if (eligible.length < 2) throw new Error("NotEnoughPlayers");
      if (core.openHandId !== 0n) throw new Error("HandAlreadyOpen");
      const seats = eligible.map((s) => s.seat);
      const engine = openEngineHand(
        {
          smallBlind: core.config.smallBlind,
          bigBlind: core.config.bigBlind,
          rakeBps: core.config.rakeBps,
          rakeCap: core.config.rakeCap,
          handFee: core.config.handFee,
        },
        eligible.map((s) => ({ seat: s.seat, stack: s.stack })),
        core.lastButton,
      );
      const buttonSeat = engine.seatNumbers[engine.buttonPos] as number;
      core.lastButton = buttonSeat;
      const snapshot: HandSnapshot = {
        handId,
        buttonSeat,
        seats,
        owners: eligible.map((s) => s.owner),
        keys: eligible.map((s) => core.keys.get(key(s.owner)) as Address),
        stacks: eligible.map((s) => s.stack),
        blockNumber: core.block,
        blockTime: this.#blockTime(),
      };
      core.hands.set(handId, { snapshot, seedHash, started: false, seeds: [], commitments: null, posted: [], engine, lastProgress: this.#nowS(), done: null });
      core.openHandId = handId;
      return snapshot;
    }).catch((error: unknown) => {
      // Like the real adapter: a reverted openHand opens no hand.
      if (error instanceof CallRevertedError) return null;
      throw error;
    });
  }

  /** The four writes in one burst: executed in order at call time, answered together. */
  async startAndDeal(start: HandStart): Promise<HandStarted> {
    const { handId } = start;
    const [, small, big, deal0] = await Promise.all([
      this.startHand(handId, start.playerSeeds, start.seedSigs),
      this.postBlind(handId, start.smallBlindSeat),
      this.postBlind(handId, start.bigBlindSeat),
      this.dealStreet(handId, 0, start.commitments),
    ]);
    return { small, big, blockTime: deal0.blockTime };
  }

  startHand(handId: bigint, playerSeeds: Hex[], seedSigs: Hex[]): Promise<Included> {
    return this.#write("startHand", () => {
      const hand = this.#hand(handId);
      if (hand.started || playerSeeds.length !== hand.snapshot.seats.length) throw new Error("BadSeedCount");
      // Like SigLib.recover: the form only. Who signed is not checked here.
      if (!seedSigs.every(hasContractSignatureForm)) throw new Error("BadSignature");
      hand.seeds = playerSeeds;
      hand.started = true;
      hand.lastProgress = this.#nowS();
      // The contract debits the hand fee here, from the stack of every dealt-in seat.
      this.#sync(hand);
      return this.#included();
    });
  }

  postBlind(handId: bigint, seat: number): Promise<Included & BlindEvent> {
    return this.#write("postBlind", () => {
      const hand = this.#hand(handId);
      const step = postBlind(hand.engine);
      if (hand.engine.seatNumbers[step.posted.pos] !== seat) throw new Error("WrongBlindSeat");
      hand.engine = step.state;
      this.#sync(hand);
      hand.lastProgress = this.#nowS();
      return { ...this.#included(), seat, kind: step.posted.kind === "small" ? 0 : 1, amount: step.posted.amount };
    });
  }

  /** The writes in one burst: executed in order at call time, answered together. */
  async dealStreets(handId: bigint, streets: readonly StreetDeal[]): Promise<Included> {
    return (await Promise.all(streets.map(({ street, data }) => this.dealStreet(handId, street, data)))).at(-1) as Included;
  }

  dealStreet(handId: bigint, street: number, data: Hex): Promise<Included> {
    return this.#write("dealStreet", () => {
      const hand = this.#hand(handId);
      if (street === 0) hand.commitments = decodeAbiParameters([{ type: "bytes32[]" }], data)[0];
      else hand.posted.push(...[...Buffer.from(data.slice(2), "hex")]);
      hand.engine = applyDeal(hand.engine, street);
      hand.lastProgress = this.#nowS();
      return this.#included();
    });
  }

  #applyActed(hand: FakeHand, handId: bigint, run: (e: HandState) => HandState, timedOut: boolean, action: number, amount: bigint): ActedEvent {
    const before = hand.engine;
    const pos = before.toAct as number;
    const after = run(before);
    const event: ActedEvent = {
      seq: before.nextSeq,
      seat: before.seatNumbers[pos] as number,
      action,
      amount,
      moved: (before.stacks[pos] as bigint) - (after.stacks[pos] as bigint),
      timedOut,
    };
    hand.engine = after;
    this.#sync(hand);
    hand.lastProgress = this.#nowS();
    this.core.acted.set(handId, [...(this.core.acted.get(handId) ?? []), event]);
    return event;
  }

  act(call: ActCall): Promise<ActResult> {
    this.core.beforeAct?.();
    this.core.beforeAct = null;
    return this.#write("act", (): ActResult => {
      const hand = this.#hand(call.handId);
      if (call.seq !== hand.engine.nextSeq) return { applied: false };
      if (!hasContractSignatureForm(call.signature)) throw new Error("BadSignature");
      const pos = hand.engine.toAct as number;
      const event = this.#applyActed(hand, call.handId, (e) => applyAction(e, { pos, action: call.action as 0, amount: call.amount }), false, call.action, call.amount);
      return { applied: true, event, blockTime: this.#blockTime() };
    });
  }

  /** What a third party calling `timeout` on the chain would do. Test-only. */
  externalTimeout(handId: bigint): void {
    const hand = this.#hand(handId);
    this.core.block += 1n;
    const pos = hand.engine.toAct as number;
    const checks = hand.engine.betToMatch === (hand.engine.streetCommitted[pos] as bigint);
    this.#applyActed(hand, handId, applyTimeout, true, checks ? 1 : 0, 0n);
  }

  timeout(handId: bigint): Promise<ActedEvent & { blockTime: number | null }> {
    return this.#write("timeout", () => {
      const hand = this.#hand(handId);
      // The contract's order: the phase first (BadPhase, which the real adapter reads as superseded), then the clock.
      if (hand.done !== null || !hand.started || hand.engine.phase !== Phase.Betting) throw new SupersededError();
      const seat = hand.engine.seatNumbers[hand.engine.toAct as number] as number;
      const leaving = this.core.seats.get(seat)?.leaving === true;
      if (!leaving && this.#nowS() < hand.lastProgress + this.core.config.actTimeout) throw new TooEarlyError("timeout");
      const pos = hand.engine.toAct as number;
      const checks = hand.engine.betToMatch === (hand.engine.streetCommitted[pos] as bigint);
      return { ...this.#applyActed(hand, handId, applyTimeout, true, checks ? 1 : 0, 0n), blockTime: this.#blockTime() };
    });
  }

  settle(handId: bigint, serverSeed: Hex): Promise<Included & (SettledEvent | VoidedEvent)> {
    return this.#write("settle", () => {
      const hand = this.#hand(handId);
      if (keccak256(serverSeed) !== hand.seedHash) throw new Error("BadSeed");
      const n = hand.snapshot.seats.length;
      const { holes, board } = deal(deriveDeck(serverSeed, hand.seeds), n);
      const fresh = holes.map((h, i) => holeCommitment(serverSeed, handId, hand.snapshot.seats[i] as number, h[0], h[1]));
      if (hand.commitments === null || fresh.some((c, i) => c !== hand.commitments?.[i])) throw new Error("hole commitments differ");
      if (hand.posted.some((c, i) => c !== board[i])) throw new Error("board differs");
      const scores = holes.map((h, i) => (hand.engine.folded[i] ? 0 : rank7([...h, ...board])));
      const result = settleEngine(hand.engine, scores);
      hand.engine = result.state;
      this.#sync(hand);
      this.core.unswept += result.rake;
      this.core.unclaimed += result.handFeeTotal;
      this.#finish(hand, Phase.Settled);
      return { ...this.#included(), kind: "settled" as const, rake: result.rake, uncalled: result.uncalled, payouts: [...result.payouts] };
    });
  }

  /** What a player calling `act` from their own wallet does: the seat to act folds. Test-only. `nextLeaves` marks the seat after it as leaving. */
  externalAct(handId: bigint, nextLeaves = false): void {
    const hand = this.#hand(handId);
    this.core.block += 1n;
    const pos = hand.engine.toAct as number;
    this.#applyActed(hand, handId, (e) => applyAction(e, { pos, action: 0, amount: 0n }), false, 0, 0n);
    const next = hand.engine.toAct;
    if (nextLeaves && next !== null) {
      const s = this.core.seats.get(hand.engine.seatNumbers[next] as number);
      if (s !== undefined) s.leaving = true;
    }
  }

  /** What a player calling `voidHand` from their own wallet once the deadline passed does. Test-only: skips the deadline. */
  externalVoid(handId: bigint): void {
    this.core.block += 1n;
    this.#voidNow(handId);
  }

  voidHand(handId: bigint): Promise<Included & VoidedEvent> {
    return this.#write("voidHand", () => {
      const hand = this.#hand(handId);
      const { seedTimeout, settleTimeout } = this.core.config;
      const phase = hand.started ? hand.engine.phase : Phase.Opened;
      const wait = phase === Phase.Opened ? seedTimeout : settleTimeout;
      // The contract answers NotVoidable for a hand that is over or in Betting; the real adapter reads that as too early.
      if (hand.done !== null || phase === Phase.Betting) throw new TooEarlyError("voidHand");
      if (this.#nowS() < hand.lastProgress + wait) throw new TooEarlyError("voidHand");
      return this.#voidNow(handId);
    });
  }

  #voidNow(handId: bigint): Included & VoidedEvent {
    {
      const hand = this.#hand(handId);
      const refunds = hand.engine.committed.map((c) => c);
      // A void returns every committed chip and the hand fee: each seat is back at its stack from before the hand.
      const voided = voidEngineHand(hand.engine);
      hand.snapshot.seats.forEach((seat, pos) => {
        const s = this.core.seats.get(seat);
        if (s !== undefined) s.stack = voided.stacks[pos] as bigint;
      });
      this.core.voids.push({
        handId,
        stacks: new Map(hand.snapshot.seats.map((seat) => [seat, this.core.seats.get(seat)?.stack ?? 0n])),
        unclaimed: this.core.unclaimed,
      });
      this.#finish(hand, Phase.Voided);
      return { ...this.#included(), kind: "voided" as const, reason: 1, refunds };
    }
  }

  buyIn(call: BuyInCall): Promise<Included> {
    return this.#write("buyIn", () => {
      if (this.core.seats.has(call.seat)) throw new Error("SeatTaken");
      this.core.seats.set(call.seat, { seat: call.seat, owner: call.player, stack: call.amount, leaving: false });
      return this.#included();
    });
  }

  requestLeave(call: LeaveCall): Promise<Included> {
    return this.#write("requestLeave", () => {
      const seat = [...this.core.seats.values()].find((s) => key(s.owner) === key(call.player));
      if (seat === undefined) throw new Error("NotSeated");
      this.#leave(seat.seat);
      return this.#included();
    });
  }

  /** What a player calling `requestLeaveDirect` from their own wallet does. Test-only. */
  externalLeave(seat: number): void {
    this.core.block += 1n;
    this.#leave(seat);
  }

  removeSeat(_table: number, seat: number): Promise<Included> {
    return this.#write("removeSeat", () => {
      // Like the contract: a seat in the open hand's snapshot is only ever marked by its owner's own leave.
      if (this.#inOpenHand(seat)) throw new Error("HandInProgress");
      this.#leave(seat);
      return this.#included();
    });
  }

  setBlindLevel(_table: number, level: number): Promise<Blinds | null> {
    const { core } = this;
    const current = core.blindLevel;
    if (current === null || core.openHandId !== 0n) return Promise.resolve(null);
    const to = (blind: bigint): bigint => ((blind >> BigInt(current)) << BigInt(level));
    const blinds = { level, smallBlind: to(core.config.smallBlind), bigBlind: to(core.config.bigBlind) };
    if (level === current || (level > current && blinds.bigBlind * 20n > core.config.maxBuyIn)) return Promise.resolve(null);
    return this.#write("setBlindLevel", () => {
      core.blindLevel = level;
      core.config = { ...core.config, smallBlind: blinds.smallBlind, bigBlind: blinds.bigBlind };
      return blinds;
    });
  }

  /** Like the real adapter: what has nothing to collect is left out, the rest goes in one burst. */
  async sweepAndClaim(_table: number, what: { rake: boolean; fees: boolean }): Promise<void> {
    const sends: Promise<Included>[] = [];
    if (what.rake && this.core.unswept > 0n) sends.push(this.#sweepRake());
    if (what.fees && this.core.unclaimed > 0n) sends.push(this.#claimHandFees());
    await Promise.all(sends);
  }

  #claimHandFees(): Promise<Included> {
    return this.#write("claimHandFees", () => {
      this.core.claimed += this.core.unclaimed;
      this.core.unclaimed = 0n;
      return this.#included();
    });
  }

  #sweepRake(): Promise<Included> {
    return this.#write("sweepRake", () => {
      this.core.swept += this.core.unswept;
      this.core.unswept = 0n;
      return this.#included();
    });
  }
}
