// One hand, from openHand to settle or void, played confirmed: the next turn, street or result opens only after every
// earlier transaction of the hand is included. Operator-only runs (start, blinds, hole deal; the streets of an
// all-in run-out) are queued back to back. The engine is the shared one; every event from the chain is checked
// against it, and a disagreement halts the table.
import {
  Phase,
  IllegalActionError,
  actionTypedData,
  applyAction,
  applyDeal,
  applyTimeout,
  hasContractSignatureForm,
  legalActions,
  openHand as openEngineHand,
  pokerDomain,
  postBlind as postEngineBlind,
  rank7,
  seedTypedData,
  settle as settleEngine,
  type ClientActionMessage,
  type ClientSeedMessage,
  type HandActionView,
  type HandResultView,
  type HandStage,
  type HandState,
  type PhaseValue,
  type PublicHandView,
  type ServerMessage,
  type TableErrorCode,
} from "@telcoinpoker/shared";
import { bytesToHex, encodeAbiParameters, recoverTypedDataAddress, type Address, type Hex } from "viem";
import type { HandReveal } from "../repos/stats";
import { HandDealer, type RandomSource } from "./dealer";
import { blindAction, describeAction, potViews, publicHand, seatOverlays, type ActiveTurn, type SeatOverlay } from "./handView";
import { allInRunOut, shownAtShowdown } from "./showdown";
import { dueAtMs, SupersededError, sendTimeGated } from "./timeGate";
import { safeReason, type ActCall, type ActedEvent, type BlockTime, type ChainAdapter, type HandSnapshot, type LoopOptions, type OnChainTableConfig, type SettledHand, type StreetDeal, type TableSink } from "./types";

export class DivergenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DivergenceError";
  }
}

export type Reply = { ok: true } | { ok: false; code: TableErrorCode; message: string };
export const OK: Reply = { ok: true };
export const refuse = (code: TableErrorCode, message: string): Reply => ({ ok: false, code, message });

export interface HandContext {
  table: number;
  chain: ChainAdapter;
  sink: TableSink;
  config: OnChainTableConfig;
  options: LoopOptions;
  random?: RandomSource;
  now(): number;
  isLeaving(seat: number): boolean;
  /** A leave of this player is under way here, or a reload has shown the seat as leaving. The chain is asked too. */
  askedToLeave(seat: number, owner: Address): boolean;
  displayName(owner: Address, seat: number): string;
  isBot(owner: Address): boolean;
  /** The public state changed; publish it. */
  changed(): void;
  warn?(obj: object, msg: string): void;
  /** Runs the openHand call once every relayed request still queued has been included, and before any later one is sent. */
  guardOpen?<T>(open: () => Promise<T>): Promise<T | null>;
  /** A tournament table's: what the settle about to be sent leaves each dealt-in player. No card or seed with it. */
  beforeSettle?(handId: bigint, rows: { owner: Address; stack: bigint; stackAfter: bigint }[]): Promise<void>;
}

export interface MissingSeat {
  seat: number;
  owner: Address;
}

/** A seat that had at least one turn in the hand. */
export interface SeatTurns extends MissingSeat {
  /** False when the chain recorded every one of its turns as a timeout, whoever sent it, and the player sent no signed action in time. */
  acted: boolean;
}

export type HandOutcome =
  | { kind: "skipped" }
  /** The table stops and the hand did not end within the grace: it stays open on the chain, where players can time it out or void it. */
  | { kind: "abandoned" }
  /** `settledAtMs`: the server's clock when settle was confirmed. */
  | { kind: "settled"; rake: bigint; result: HandResultView; settledAtMs: number; hand: SettledHand; turns: SeatTurns[]; runoutStreets: number; busted: { seat: number; owner: Address }[] }
  | { kind: "voided"; missing: MissingSeat[]; result: HandResultView };

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const sleepMs = (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));

function timer(ms: number): { promise: Promise<"clock">; cancel: () => void } {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<"clock">((resolve) => {
    handle = setTimeout(() => resolve("clock"), Math.max(0, ms));
  });
  return { promise, cancel: () => clearTimeout(handle) };
}

/** An action that arrived in time holds the turn's timeout this long at most while it is being checked. */
const ACTION_HOLD_MS = 5_000;
/** Re-reads, tooEarlyRetryMs apart, before an answer that a lagging node could have given counts as a divergence. */
export const RESYNC_MAX_RETRIES = 5;

interface TurnControl {
  turn: ActiveTurn;
  pos: number;
  closed: boolean;
  /** The clock ran out: actions that arrive now are too late, those in `checking` still count. */
  expired: boolean;
  checking: Set<Promise<Reply>>;
  submitted: Deferred<ActCall>;
  leaver: Deferred<"leaver">;
}

type TurnOutcome = { kind: "action"; call: ActCall } | { kind: "timeout" } | { kind: "abandoned" };

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export class HandPlay {
  readonly handId: bigint;
  readonly #dealer: HandDealer;
  #stage: HandStage = "opening";
  #snapshot: HandSnapshot | null = null;
  #engine: HandState | null = null;
  #board: number[] = [];
  #actions: HandActionView[] = [];
  /** Seats that had a turn, from the chain's Acted events: true once one of its turns was not a timeout. */
  #turns = new Map<number, boolean>();
  /** Seats that sent a correctly signed action in time that the chain did not refuse, whether or not it reached the chain. */
  #present = new Set<number>();
  /** Unix seconds of the hand's last progress on the chain, as last read. */
  #lastProgress: number | null = null;
  /** True while `#lastProgress` is the block time of the hand's latest known step, so the next turn needs no status read. */
  #progressKnown = false;
  #control: TurnControl | null = null;
  #awaiting: Map<number, { pos: number; owner: Address; key: Address }> | null = null;
  #seeds = new Map<number, { seed: Hex; sig: Hex }>();
  #seedsDone = deferred<void>();
  #abandoned = deferred<"abandoned">();
  #seedDeadlineMs = 0;
  #holes = new Map<number, Extract<ServerMessage, { type: "hole" }>>();
  /** Seat to the cards it has face up on the table before the settle. */
  #tabled = new Map<number, [number, number]>();
  /** Streets dealt without a bet in between, in the last burst. */
  #runoutStreets = 0;

  constructor(
    private readonly ctx: HandContext,
    handId: bigint,
  ) {
    this.handId = handId;
    this.#dealer = new HandDealer(handId, ctx.random);
  }

  // ------------------------------------------------------------------ views

  publicView(): PublicHandView {
    return publicHand({
      handId: this.handId,
      stage: this.#stage,
      buttonSeat: this.#snapshot?.buttonSeat ?? null,
      engine: this.#engine,
      board: this.#board,
      turn: this.#control?.turn ?? null,
      actions: this.#actions,
      lastProgress: this.#lastProgress,
    });
  }

  overlays(): Map<number, SeatOverlay> {
    return this.#engine === null ? new Map() : seatOverlays(this.#engine);
  }

  /** The hands lying face up before the settle; empty unless an all-in hand has its whole board on the chain. */
  tabled(): ReadonlyMap<number, [number, number]> {
    return this.#tabled;
  }

  /** Messages a (re)connecting owner needs: its hole cards, and the seed request while one is open. */
  replayFor(owner: Address): ServerMessage[] {
    const out: ServerMessage[] = [];
    const snap = this.#snapshot;
    if (snap === null) return out;
    const pos = snap.owners.findIndex((o) => sameAddress(o, owner));
    if (pos < 0) return out;
    const seat = snap.seats[pos] as number;
    const hole = this.#holes.get(seat);
    if (hole !== undefined) out.push(hole);
    if (this.#stage === "seeds" && this.#awaiting?.has(seat) === true && !this.#seeds.has(seat)) {
      out.push(this.#seedRequest(seat));
    }
    return out;
  }

  // ------------------------------------------------------------------ inbound

  async submitSeed(owner: Address, msg: ClientSeedMessage): Promise<Reply> {
    const entry = this.#awaiting?.get(msg.seat);
    // Every tab of a player answers the seed request: a second copy of a seed we have is no error, at any stage of the hand.
    if (entry !== undefined && msg.handId === this.handId.toString() && sameAddress(entry.owner, owner) && this.#seeds.has(msg.seat)) return OK;
    if (this.#stage !== "seeds" || entry === undefined) return refuse("STALE", "No seed is awaited.");
    if (msg.handId !== this.handId.toString()) return refuse("STALE", "That is not the open hand.");
    if (!sameAddress(entry.owner, owner)) return refuse("NOT_SEATED", "That seat is not yours.");
    const typed = seedTypedData(this.#domain(), {
      table: this.ctx.table,
      handId: this.handId,
      seat: msg.seat,
      playerSeed: msg.playerSeed,
    });
    const signer = await recoverTypedDataAddress({ ...typed, signature: msg.signature }).catch(() => null);
    // The form counts too: startHand is sent without a simulation, and its revert would halt the table.
    if (signer === null || !sameAddress(signer, entry.key) || !hasContractSignatureForm(msg.signature)) {
      return refuse("AUTH_FAILED", "The seed is not signed by your session key.");
    }
    if (this.#seeds.has(msg.seat)) return OK; // the other copy was stored while this one was being checked
    if (this.#stage !== "seeds") return refuse("STALE", "The seed round is over.");
    this.#seeds.set(msg.seat, { seed: msg.playerSeed, sig: msg.signature });
    if (this.#seeds.size === this.#awaiting?.size) this.#seedsDone.resolve();
    return OK;
  }

  submitAction(owner: Address, msg: ClientActionMessage): Promise<Reply> {
    const control = this.#control;
    const reply = this.#checkAction(owner, msg);
    // The clock waits for an action that arrived in time, so a slow node cannot fold a player who answered.
    if (control !== null && !control.expired) control.checking.add(reply);
    return reply;
  }

  async #checkAction(owner: Address, msg: ClientActionMessage): Promise<Reply> {
    const control = this.#control;
    const snap = this.#snapshot;
    const engine = this.#engine;
    if (control === null || control.closed || control.expired || snap === null || engine === null) return refuse("STALE", "No action is awaited.");
    if (msg.handId !== this.handId.toString() || msg.seq !== control.turn.seq) return refuse("STALE", "That turn is over.");
    if (!sameAddress(snap.owners[control.pos] as Address, owner)) return refuse("NOT_YOUR_TURN", "It is not your turn.");
    if (msg.deadline < this.ctx.now() / 1000 + this.ctx.options.minDeadlineSeconds) {
      return refuse("REJECTED", `The deadline must be at least ${this.ctx.options.minDeadlineSeconds} seconds ahead.`);
    }
    const amount = BigInt(msg.amount);
    try {
      applyAction(engine, { pos: control.pos, action: msg.action as 0 | 1 | 2 | 3, amount });
    } catch (error) {
      if (error instanceof IllegalActionError) return refuse("ILLEGAL", error.message);
      throw error;
    }
    const call: ActCall = {
      kind: "act",
      handId: this.handId,
      seq: msg.seq,
      action: msg.action,
      amount,
      deadline: BigInt(msg.deadline),
      signature: msg.signature,
    };
    const typed = actionTypedData(this.#domain(), {
      table: this.ctx.table,
      handId: this.handId,
      seq: call.seq,
      action: call.action,
      amount,
      deadline: call.deadline,
    });
    const signer = await recoverTypedDataAddress({ ...typed, signature: call.signature }).catch(() => null);
    if (signer === null || !sameAddress(signer, snap.keys[control.pos] as Address) || !hasContractSignatureForm(call.signature)) {
      return refuse("AUTH_FAILED", "The action is not signed by your session key.");
    }
    let why: string | null;
    try {
      why = await this.ctx.chain.simulate(call);
    } catch (error) {
      this.#present.add(control.turn.seat);
      this.ctx.warn?.({ handId: this.handId.toString(), seat: control.turn.seat, reason: safeReason(error) }, "the simulation of an action failed");
      return refuse("REJECTED", "The chain did not answer. Try again.");
    }
    if (why !== null) return refuse("REJECTED", `The chain would refuse that action: ${why}`);
    this.#present.add(control.turn.seat);
    if (control.closed || this.#control !== control) return refuse("STALE", "That turn is over.");
    control.closed = true;
    control.submitted.resolve(call);
    control.turn = { ...control.turn, received: true };
    this.ctx.changed();
    return OK;
  }

  /** The loop reloaded the seats: a seat that asked to leave loses its turn at once. */
  seatsChanged(): void {
    const control = this.#control;
    if (control !== null && !control.closed && this.ctx.isLeaving(control.turn.seat)) control.leaver.resolve("leaver");
  }

  /** Ends the waits for a player or for the clock. A hand that needs neither any more still runs to its end. */
  abandon(): void {
    this.#abandoned.resolve("abandoned");
  }

  // ------------------------------------------------------------------ the hand

  async run(): Promise<HandOutcome> {
    const { chain, table } = this.ctx;
    this.ctx.changed();
    const open = (): Promise<HandSnapshot | null> => chain.openHand(table, this.handId, this.#dealer.seedHash);
    const snap = await (this.ctx.guardOpen === undefined ? open() : this.ctx.guardOpen(open));
    if (snap === null) return { kind: "skipped" };
    this.#snapshot = snap;
    this.#engine = this.#openEngine(snap);
    this.#noteStep(snap.blockTime);
    if (!this.#progressKnown) this.#lastProgress = (await chain.handStatus(this.handId)).lastProgress;
    this.#stage = "seeds";
    this.ctx.changed();

    const seeds = await this.#collectSeeds(snap);
    if (seeds === "abandoned") return { kind: "abandoned" };
    if (seeds === "clock") return this.#voidMissingSeeds(snap);
    this.#dealer.receiveSeeds(snap.seats, snap.seats.map((s) => (this.#seeds.get(s) as { seed: Hex }).seed));
    this.#stage = "dealing";
    this.ctx.changed();
    await this.#startAndDeal(snap);

    while (this.#engine !== null && this.#engine.phase !== Phase.AwaitSettle) {
      if (this.#engine.phase === Phase.AwaitDeal) await this.#dealStreets();
      else if (this.#engine.phase === Phase.Betting) {
        if ((await this.#bettingTurn()) === "abandoned") return { kind: "abandoned" };
      } else throw new DivergenceError(`unexpected phase ${this.#engine.phase}`);
    }
    return this.#settle();
  }

  #domain(): ReturnType<typeof pokerDomain> {
    return pokerDomain(this.ctx.chain.chainId, this.ctx.chain.handLedger);
  }

  #openEngine(snap: HandSnapshot): HandState {
    const { config } = this.ctx;
    const seats = snap.seats.map((seat, i) => ({ seat, stack: snap.stacks[i] as bigint }));
    const at = snap.seats.indexOf(snap.buttonSeat);
    if (at < 0) throw new DivergenceError("the button seat is not in the snapshot");
    const engine = openEngineHand(
      { smallBlind: config.smallBlind, bigBlind: config.bigBlind, rakeBps: config.rakeBps, rakeCap: config.rakeCap, handFee: config.handFee },
      seats,
      at === 0 ? null : (snap.seats[at - 1] as number),
    );
    if (engine.seatNumbers[engine.buttonPos] !== snap.buttonSeat) throw new DivergenceError("the engine and the chain chose different buttons");
    return engine;
  }

  #seedRequest(seat: number): Extract<ServerMessage, { type: "seedRequest" }> {
    return { type: "seedRequest", table: this.ctx.table, handId: this.handId.toString(), seat, deadlineMs: this.#seedDeadlineMs };
  }

  async #collectSeeds(snap: HandSnapshot): Promise<"done" | "clock" | "abandoned"> {
    this.#awaiting = new Map(snap.seats.map((seat, pos) => [seat, { pos, owner: snap.owners[pos] as Address, key: snap.keys[pos] as Address }]));
    this.#seedDeadlineMs = this.ctx.now() + this.ctx.options.seedWaitMs;
    for (const [seat, entry] of this.#awaiting) this.ctx.sink.sendTo(entry.owner, this.#seedRequest(seat));
    const wait = timer(this.ctx.options.seedWaitMs);
    const winner = await Promise.race([this.#seedsDone.promise.then(() => "done" as const), wait.promise, this.#abandoned.promise]);
    wait.cancel();
    return winner;
  }

  /** Adopts a status read's lastProgress unless it is older than the one known: on the chain it only grows, so that node lags. */
  #adoptProgress(read: number): number {
    this.#lastProgress = Math.max(this.#lastProgress ?? 0, read);
    return this.#lastProgress;
  }

  /**
   * A step of ours was included. The contract sets lastProgress = block.timestamp in openHand, startHand, postBlind,
   * dealStreet, an applied act and timeout, so the block's time is the new value; without it the next turn reads the status.
   */
  #noteStep(blockTime: number | null): void {
    this.#progressKnown = blockTime !== null;
    if (blockTime !== null) this.#adoptProgress(blockTime);
  }

  async #voidMissingSeeds(snap: HandSnapshot): Promise<HandOutcome> {
    const missing: MissingSeat[] = snap.seats
      .filter((seat) => !this.#seeds.has(seat))
      .map((seat) => ({ seat, owner: snap.owners[snap.seats.indexOf(seat)] as Address }));
    this.#stage = "settling";
    this.ctx.changed();
    // The chain's clock does not move by itself: wait on ours, then send the void, which makes the block.
    const { chain } = this.ctx;
    // The first read came right after openHand and a lagging node may have answered it, so read again once due.
    for (let opened: number | null = null; opened !== this.#lastProgress; ) {
      opened = this.#lastProgress as number;
      const due = timer(dueAtMs(opened, this.ctx.config.seedTimeout, this.#marginMs()) - this.ctx.now());
      const winner = await Promise.race([due.promise, this.#abandoned.promise]);
      due.cancel();
      if (winner === "abandoned") return { kind: "abandoned" };
      this.#adoptProgress((await chain.handStatus(this.handId)).lastProgress);
    }
    // A hand that is no longer waiting for seeds was ended by someone else (a player's own voidHand): nothing to send.
    // NotVoidable is ambiguous (before the deadline, or the hand is over), so each refusal re-reads the hand and the retries are the bound.
    // Phase None is a node that has not seen openHand yet.
    let phase = Phase.Opened as PhaseValue;
    const over = async (): Promise<boolean> => {
      phase = (await chain.handStatus(this.handId)).phase;
      return phase !== Phase.Opened && phase !== Phase.None;
    };
    let sent = false;
    try {
      if (!(await over())) {
        await sendTimeGated(() => chain.voidHand(this.handId), this.ctx.options, sleepMs, async () => !(await over()));
        sent = true;
      }
    } catch (error) {
      if (!(error instanceof SupersededError)) throw error;
    }
    if (!sent && phase !== Phase.Voided) {
      throw new DivergenceError("the hand left the seed wait but was not voided");
    }
    return { kind: "voided", missing, result: this.#resultView(true, null, 0n, 0n) };
  }

  async #startAndDeal(snap: HandSnapshot): Promise<void> {
    const engine = this.#engine as HandState;
    const { chain } = this.ctx;
    const sbSeat = engine.seatNumbers[engine.smallBlindPos] as number;
    const bbSeat = engine.seatNumbers[engine.bigBlindPos] as number;
    const commitments = encodeAbiParameters([{ type: "bytes32[]" }], [this.#dealer.commitments()]);
    const { small: sb, big: bb, blockTime } = await chain.startAndDeal({
      handId: this.handId,
      playerSeeds: snap.seats.map((s) => (this.#seeds.get(s) as { seed: Hex }).seed),
      seedSigs: snap.seats.map((s) => (this.#seeds.get(s) as { sig: Hex }).sig),
      smallBlindSeat: sbSeat,
      bigBlindSeat: bbSeat,
      commitments,
    });
    this.#noteStep(blockTime);
    const first = postEngineBlind(engine);
    const second = postEngineBlind(first.state);
    for (const [step, event] of [[first, sb], [second, bb]] as const) {
      const seat = engine.seatNumbers[step.posted.pos];
      if (event.seat !== seat || event.amount !== step.posted.amount) throw new DivergenceError("a blind differs from the chain");
    }
    const state = second.state;
    this.#actions = [
      blindAction(sb.seat, "small", first.posted.amount),
      blindAction(bb.seat, "big", second.posted.amount),
    ];
    this.#engine = applyDeal(state, 0);
    snap.seats.forEach((seat, pos) => {
      const deal = this.#dealer.holeFor(pos);
      const message = { type: "hole" as const, table: this.ctx.table, handId: this.handId.toString(), seat, cards: deal.cards, salt: deal.salt };
      this.#holes.set(seat, message);
      this.ctx.sink.sendTo(snap.owners[pos] as Address, message);
    });
    this.ctx.changed();
  }

  /**
   * Sends every street the engine can deal without a bet in between as one burst, then waits for all of them. The board is
   * shown only then: until a deal is included the hand is in AwaitDeal, where anyone may void it after settleTimeout, so a
   * player who saw the cards of a stalled deal could take the bets back. Once the turn is open the contract refuses that.
   */
  async #dealStreets(): Promise<void> {
    let state = this.#engine as HandState;
    const streets: StreetDeal[] = [];
    const dealt: number[][] = [];
    while (state.phase === Phase.AwaitDeal) {
      const cards = this.#dealer.board(state.street);
      dealt.push(cards);
      streets.push({ street: state.street, data: bytesToHex(Uint8Array.from(cards)) });
      state = applyDeal(state, state.street);
    }
    this.#noteStep((await this.ctx.chain.dealStreets(this.handId, streets)).blockTime);
    this.#engine = state;
    for (const cards of dealt) this.#board = [...this.#board, ...cards];
    if (allInRunOut(state)) this.#runoutStreets = streets.length;
    this.#tableHands();
    this.ctx.changed();
  }

  /**
   * Tables the live hands of an all-in hand. Only in AwaitSettle: no bet can come any more and the board is on the chain. Not earlier,
   * for the reason the board waits in #dealStreets: a player who saw that the hand is lost could void a stalled deal. If the settle
   * itself stalls past settleTimeout, a void is still possible (PLAN 3.12 "Show and muck").
   */
  #tableHands(): void {
    const engine = this.#engine as HandState;
    if (engine.phase !== Phase.AwaitSettle || !allInRunOut(engine)) return;
    engine.seatNumbers.forEach((seat, pos) => {
      const hole = this.#holes.get(seat);
      if (engine.folded[pos] !== true && hole !== undefined) this.#tabled.set(seat, hole.cards);
    });
  }

  async #bettingTurn(): Promise<"played" | "abandoned"> {
    const engine = this.#engine as HandState;
    const pos = engine.toAct as number;
    const legal = legalActions(engine);
    if (legal === null) throw new DivergenceError("no legal actions in Betting");
    // The contract's clock: anyone may time this turn out from lastProgress + actTimeout (seconds of chain time).
    if (!this.#progressKnown) this.#adoptProgress((await this.ctx.chain.handStatus(this.handId)).lastProgress);
    const deadlineAt = (this.#lastProgress as number) + this.ctx.config.actTimeout;
    const turn: ActiveTurn = {
      seat: engine.seatNumbers[pos] as number,
      seq: engine.nextSeq,
      legal,
      deadlineAt,
      deadlineMs: deadlineAt * 1000 + this.ctx.chain.clockOffsetMs(),
    };
    const control: TurnControl = { turn, pos, closed: false, expired: false, checking: new Set(), submitted: deferred<ActCall>(), leaver: deferred<"leaver">() };
    this.#stage = "betting";
    this.#control = control;
    this.ctx.changed();
    this.seatsChanged();
    let outcome: TurnOutcome;
    try {
      outcome = await this.#awaitTurn(control);
    } finally {
      control.closed = true;
    }
    if (outcome.kind === "action") await this.#relayAction(control, outcome.call);
    else if (outcome.kind === "timeout") await this.#relayTimeout(control);
    this.#control = null;
    this.ctx.changed();
    return outcome.kind === "abandoned" ? "abandoned" : "played";
  }

  async #awaitTurn(control: TurnControl): Promise<TurnOutcome> {
    const submitted = control.submitted.promise.then((call): TurnOutcome => ({ kind: "action", call }));
    const leaver = control.leaver.promise.then((): TurnOutcome => ({ kind: "timeout" }));
    // Due when our clock passes the contract's deadline plus a margin: the chain's timestamp is the block producer's clock.
    const due = control.turn.deadlineAt * 1000 + this.#marginMs();
    const clock = timer(due - this.ctx.now());
    const expired = clock.promise.then(async (): Promise<TurnOutcome> => {
      control.expired = true;
      if (control.checking.size > 0) {
        const hold = timer(ACTION_HOLD_MS);
        await Promise.race([Promise.allSettled([...control.checking]), hold.promise]);
        hold.cancel();
      }
      return { kind: "timeout" };
    });
    const abandoned = this.#abandoned.promise.then((kind): TurnOutcome => ({ kind }));
    const first = await Promise.race([submitted, leaver, expired, abandoned]);
    clock.cancel();
    return first;
  }

  async #relayAction(control: TurnControl, call: ActCall): Promise<void> {
    const engine = this.#engine as HandState;
    const result = await this.ctx.chain.act(call);
    if (!result.applied) {
      await this.#resync(true);
      return;
    }
    const next = applyAction(engine, { pos: control.pos, action: call.action as 0 | 1 | 2 | 3, amount: call.amount });
    this.#checkActed(engine, next, result.event);
    this.#noteStep(result.blockTime);
    this.#actions = [...this.#actions, describeAction(engine, next, call.action, false)];
    this.#noteTurn(result.event);
    this.#engine = next;
  }

  /** The fixed margin plus how far the server's clock runs ahead of the chain's. */
  #marginMs(): number {
    return this.ctx.options.timeoutMarginMs + this.ctx.chain.clockSkewMs();
  }

  async #relayTimeout(control: TurnControl): Promise<void> {
    const engine = this.#engine as HandState;
    const seat = control.turn.seat;
    const lastProgress = this.#lastProgress as number;
    // The timeout belongs to this seat's turn only: if the seat acted (or the hand moved on) since the deadline was
    // worked out, a timeout would hit the next seat, or the next street's clock. Re-read before every send.
    let same = true;
    const unchanged = async (): Promise<boolean> => {
      const status = await this.ctx.chain.handStatus(this.handId);
      same = status.phase === Phase.Betting && status.actorSeat === seat && status.lastProgress === lastProgress;
      return same;
    };
    if (!(await unchanged())) {
      await this.#resync(false);
      return;
    }
    let event: ActedEvent & BlockTime;
    try {
      event = await sendTimeGated(() => this.ctx.chain.timeout(this.handId), this.ctx.options, sleepMs, unchanged);
    } catch (error) {
      if (!(error instanceof SupersededError)) throw error;
      // Superseded although the last read still matched: the chain itself refused the call, so the hand did move on.
      await this.#resync(same);
      return;
    }
    // The chain may have taken another step first (the seat's own act, then a leaving seat's fold): its events are the truth.
    if (event.seq !== engine.nextSeq || event.seat !== seat) {
      await this.#resync(true);
      return;
    }
    const next = applyTimeout(engine);
    this.#checkActed(engine, next, event);
    this.#noteStep(event.blockTime);
    this.#actions = [...this.#actions, describeAction(engine, next, event.action, true)];
    this.#noteTurn(event);
    this.#engine = next;
  }

  #noteTurn({ seat, timedOut }: ActedEvent): void {
    this.#turns.set(seat, this.#turns.get(seat) === true || !timedOut);
  }

  #checkActed(before: HandState, after: HandState, event: ActedEvent): void {
    const pos = before.toAct as number;
    const moved = (before.stacks[pos] as bigint) - (after.stacks[pos] as bigint);
    const seat = before.seatNumbers[pos];
    if (event.seq !== before.nextSeq || event.seat !== seat || event.moved !== moved) {
      throw new DivergenceError(`Acted seq ${event.seq} seat ${event.seat} differs from the engine`);
    }
  }

  /**
   * Another submission won the seq (a direct act, a timeout): reload those steps from the chain's Acted events.
   * `moved` is false when only a status read says so. That read, or the one the turn started from, may come from a lagging
   * node: with the same seat still to act and no event, the turn goes on from the newest lastProgress.
   */
  async #resync(moved: boolean): Promise<void> {
    let engine = this.#engine as HandState;
    this.#progressKnown = false; // the steps read here are not ours: the next turn reads the status
    const { chain, options } = this.ctx;
    let events = await chain.readActed(this.handId, engine.nextSeq);
    for (let attempt = 0; events.length === 0; attempt++) {
      if (!moved) {
        const status = await chain.handStatus(this.handId);
        if (status.phase === Phase.Betting && status.actorSeat === engine.seatNumbers[engine.toAct as number]) {
          const known = this.#lastProgress as number;
          // Nothing newer means the turn is due already: a pause keeps a lagging node from being asked in a tight loop.
          if (this.#adoptProgress(status.lastProgress) === known) await sleepMs(options.tooEarlyRetryMs);
          return;
        }
      }
      if (attempt >= RESYNC_MAX_RETRIES) throw new DivergenceError("the seq was taken but no Acted event is on the chain");
      await sleepMs(options.tooEarlyRetryMs);
      events = await chain.readActed(this.handId, engine.nextSeq);
    }
    for (const event of events) {
      if (event.seq !== engine.nextSeq) throw new DivergenceError(`Acted seq ${event.seq}, expected ${engine.nextSeq}`);
      const pos = engine.seatNumbers.indexOf(event.seat);
      const next = applyAction(engine, { pos, action: event.action as 0 | 1 | 2 | 3, amount: event.amount });
      // A real divergence still halts: the engine must move the same chips as the chain did.
      if ((engine.stacks[pos] as bigint) - (next.stacks[pos] as bigint) !== event.moved) {
        throw new DivergenceError(`Acted seq ${event.seq} seat ${event.seat} moved ${event.moved} on the chain but not in the engine`);
      }
      this.#actions = [...this.#actions, describeAction(engine, next, event.action, event.timedOut)];
      this.#noteTurn(event);
      engine = next;
    }
    this.#engine = engine;
  }

  async #settle(): Promise<HandOutcome> {
    const engine = this.#engine as HandState;
    this.#stage = "settling";
    this.#tableHands();
    this.ctx.changed();
    const snap = this.#snapshot as HandSnapshot;
    // Asked before the settle, which frees an empty seat, of every seat that can end with nothing. Not awaited here, so it
    // never delays the settle; a read that fails counts as "was leaving", so no seat is held on a guess.
    const stays = snap.seats.map((seat, pos) => {
      const owner = snap.owners[pos] as Address;
      if (engine.stacks[pos] !== 0n || this.ctx.askedToLeave(seat, owner)) return false;
      // A read that does not answer soon counts as a failed one, so it never holds back the result.
      const limit = timer(this.ctx.options.seatReadLimitMs);
      const read = this.ctx.chain.seatOf(this.ctx.table, seat).then(
        (now) => !now.leaving && now.owner.toLowerCase() === owner.toLowerCase(),
        () => false,
      );
      return Promise.race([read, limit.promise.then(() => false)]).finally(limit.cancel);
    });
    const serverSeed = this.#dealer.revealSeed();
    const { holes, board } = this.#dealer.revealedHand();
    const scores = holes.map((hole, pos) => (engine.folded[pos] === true ? 0 : rank7([...hole, ...board])));
    const settled = settleEngine(engine, scores);
    await this.ctx.beforeSettle?.(
      this.handId,
      snap.seats.map((_, pos) => ({ owner: snap.owners[pos] as Address, stack: snap.stacks[pos] as bigint, stackAfter: settled.state.stacks[pos] as bigint })),
    );
    const done = await this.ctx.chain.settle(this.handId, serverSeed);
    const settledAtMs = this.ctx.now();
    if (done.kind === "voided") throw new DivergenceError(`the chain voided the hand at settle (reason ${done.reason})`);
    const same = settled.payouts.length === done.payouts.length && settled.payouts.every((p, i) => p === done.payouts[i]);
    if (!same || settled.rake !== done.rake || settled.uncalled !== done.uncalled) {
      throw new DivergenceError("the engine's payouts differ from the chain's");
    }
    await this.#checkStacks(settled.state, snap);
    this.#board = board.slice(0, engine.boardCount);
    this.#engine = settled.state;
    const pots = potViews(settled.pots, snap.seats);
    const view = this.#resultView(false, done.payouts, done.rake, done.uncalled, settled.handFee);
    const potWinners = new Set(settled.pots.flatMap((pot) => pot.winners.map((w) => w.pos)));
    const shown = shownAtShowdown({ engine, scores, potWinners, actions: this.#actions });
    const result: HandResultView = { ...view, pots, seats: view.seats.map((seat, pos) => ({ ...seat, shown: [shown[pos] === true, shown[pos] === true] })) };
    const hand: SettledHand & HandReveal = {
      board: this.#board,
      settleTxHash: done.txHash,
      holes: new Map(snap.seats.map((seat, pos) => [seat, holes[pos] as [number, number]])),
      handId: this.handId.toString(),
      table: this.ctx.table,
      endedAt: new Date(done.blockTime === null ? settledAtMs : done.blockTime * 1000),
      bigBlind: this.ctx.config.bigBlind,
      boardCount: engine.boardCount,
      seats: snap.seats.map((seat, pos) => ({
        seat,
        owner: snap.owners[pos] as Address,
        committed: engine.committed[pos] as bigint,
        payout: done.payouts[pos] as bigint,
        folded: engine.folded[pos] as boolean,
      })),
      actions: this.#actions,
      rake: done.rake,
      uncalled: done.uncalled,
    };
    const turns = [...this.#turns].map(([seat, acted]) => ({ seat, owner: snap.owners[snap.seats.indexOf(seat)] as Address, acted: acted || this.#present.has(seat) }));
    // The settle freed these seats on the chain: nothing was left in them. A player who was leaving anyway is left out.
    const stayed = await Promise.all(stays);
    const busted = snap.seats.flatMap((seat, pos) => (settled.state.stacks[pos] === 0n && stayed[pos] === true ? [{ seat, owner: snap.owners[pos] as Address }] : []));
    return { kind: "settled", rake: done.rake, result, settledAtMs, hand, turns, runoutStreets: this.#runoutStreets, busted };
  }

  /** The stacks the chain holds after settle must equal the engine's, hand fee taken: payouts alone would miss a fee difference. */
  async #checkStacks(settled: HandState, snap: HandSnapshot): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const loaded = await this.ctx.chain.loadTable(this.ctx.table);
      const differing = snap.seats.flatMap((seat, pos) => {
        const onChain = loaded.seats.find((s) => s.seat === seat);
        // A seat that asked to leave was paid out and freed at settle; its chips are in the lobby, not in a stack.
        if (onChain === undefined || onChain.stack === (settled.stacks[pos] as bigint)) return [];
        return [`seat ${seat} holds ${onChain.stack} on the chain but ${settled.stacks[pos]} in the engine`];
      });
      if (differing.length === 0) return;
      // The read may come from a node that has not seen the settle yet: only a difference that stays is one.
      if (attempt >= RESYNC_MAX_RETRIES) throw new DivergenceError(differing[0] as string);
      await sleepMs(this.ctx.options.tooEarlyRetryMs);
    }
  }

  #resultView(voided: boolean, payouts: readonly bigint[] | null, rake: bigint, uncalled: bigint, handFee = 0n): HandResultView {
    const snap = this.#snapshot as HandSnapshot;
    const engine = this.#engine as HandState;
    const revealed = voided ? null : this.#dealer.revealedHand();
    return {
      handId: this.handId.toString(),
      voided,
      board: [...this.#board],
      rake: rake.toString(),
      uncalled: uncalled.toString(),
      handFeeTotal: (handFee * BigInt(snap.seats.length)).toString(),
      seats: snap.seats.map((seat, pos) => {
        const hole = revealed?.holes[pos];
        return {
          seat,
          username: this.ctx.displayName(snap.owners[pos] as Address, seat),
          bot: this.ctx.isBot(snap.owners[pos] as Address),
          folded: engine.folded[pos] as boolean,
          hole: hole === undefined ? null : [hole[0], hole[1]],
          committed: voided ? "0" : (engine.committed[pos] as bigint).toString(),
          payout: (payouts?.[pos] ?? 0n).toString(),
          handFee: handFee.toString(),
        };
      }),
    };
  }
}
