// Scripted players and a recording sink for the table loop tests.
import {
  actionTypedData,
  pokerDomain,
  seedTypedData,
  type EventView,
  type HandResultView,
  type LegalView,
  type PublicTableState,
  type ServerMessage,
} from "@telcoinpoker/shared";
import { bytesToHex, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { createHandIdGenerator, TableLoop, type LoopLogger } from "../../src/table/tableLoop";
import type { TournamentStore } from "../../src/table/tournament";
import type { IdentityResolver, LoopOptions, OnChainTableConfig, SettledHandSink, TableSink } from "../../src/table/types";
import { FakeLedger, LEDGER } from "./fakeLedger";

export interface Move {
  action: 0 | 1 | 2 | 3;
  amount: bigint;
}
export type Strategy = (legal: LegalView) => Move;

export const callStation: Strategy = (l) => (l.check ? { action: 1, amount: 0n } : l.call !== null ? { action: 2, amount: 0n } : { action: 0, amount: 0n });
export const folder: Strategy = () => ({ action: 0, amount: 0n });
export const shover: Strategy = (l) => (l.raiseMax !== null ? { action: 3, amount: BigInt(l.raiseMax) } : callStation(l));
export const minRaiser: Strategy = (l) => (l.raiseMin !== null ? { action: 3, amount: BigInt(l.raiseMin) } : callStation(l));

const CURVE_ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/** The same signature with s' = n - s and v flipped: it still recovers to the signer, and the contract refuses it. */
export function highS(sig: Hex): Hex {
  const s = CURVE_ORDER - BigInt(`0x${sig.slice(66, 130)}`);
  return `${sig.slice(0, 66) as Hex}${s.toString(16).padStart(64, "0")}${sig.endsWith("1b") ? "1c" : "1b"}`;
}

/** The same signature with v written as 0 or 1: it still recovers to the signer, and the contract refuses it. */
export function lowV(sig: Hex): Hex {
  return `${sig.slice(0, 130) as Hex}${sig.endsWith("1b") ? "00" : "01"}`;
}

export interface PlayerSpec {
  seat: number;
  stack: bigint;
  strategy?: Strategy;
  silentSeed?: boolean;
  silentAction?: boolean;
  noSessionKey?: boolean;
  /** The seed this player sends for every hand, for a test that needs known cards; random without one. */
  playerSeed?: Hex;
}

export class TestPlayer {
  readonly owner: PrivateKeyAccount = privateKeyToAccount(generatePrivateKey());
  readonly session: PrivateKeyAccount = privateKeyToAccount(generatePrivateKey());
  readonly inbox: ServerMessage[] = [];
  /** When the player's page last closed, as the hub would remember it; null while online or when it never connected. */
  offlineSince: number | null = null;
  /** Set to false for a player who is online with another table's page only. */
  watching = true;
  #online = true;
  readonly #answered = new Set<string>();

  constructor(
    readonly spec: PlayerSpec,
    readonly name: string,
    private readonly table: { sink: TestSink },
  ) {}

  get address(): Address {
    return this.owner.address;
  }

  get online(): boolean {
    return this.#online;
  }

  set online(value: boolean) {
    this.#online = value;
    this.offlineSince = value ? null : Date.now();
  }

  onPrivate(msg: ServerMessage): void {
    this.inbox.push(msg);
    if (msg.type === "seedRequest" && this.spec.silentSeed !== true) void this.#sendSeed(msg.handId, msg.seat);
  }

  onState(state: PublicTableState): void {
    const turn = state.hand?.turn;
    if (!turn || turn.seat !== this.spec.seat || this.spec.silentAction === true || !this.online) return;
    const id = `${state.hand?.handId}:${turn.seq}`;
    if (this.#answered.has(id)) return;
    this.#answered.add(id);
    void this.#sendAction(state.hand?.handId as string, turn.seq, turn.legal);
  }

  async #sendSeed(handId: string, seat: number): Promise<void> {
    const table = this.table.sink.loop().table;
    const playerSeed = this.spec.playerSeed ?? bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    const typed = seedTypedData(pokerDomain(2017, LEDGER), { table, handId: BigInt(handId), seat, playerSeed });
    const signature = await this.session.signTypedData(typed);
    await this.table.sink.loop().submitSeed(this.address, { type: "seed", table, handId, seat, playerSeed, signature });
  }

  async #sendAction(handId: string, seq: number, legal: LegalView): Promise<void> {
    const move = (this.spec.strategy ?? callStation)(legal);
    const deadline = Math.floor(Date.now() / 1000) + 86_400;
    const table = this.table.sink.loop().table;
    const typed = actionTypedData(pokerDomain(2017, LEDGER), { table, handId: BigInt(handId), seq, action: move.action, amount: move.amount, deadline: BigInt(deadline) });
    const signature = await this.session.signTypedData(typed);
    const reply = await this.table.sink.loop().submitAction(this.address, {
      type: "action", table, handId, seq, action: move.action, amount: move.amount.toString(), deadline, signature,
    });
    if (!reply.ok && reply.code !== "STALE") throw new Error(`action refused: ${reply.code} ${reply.message}`);
  }
}

export class TestSink implements TableSink {
  readonly publicLog: ServerMessage[] = [];
  readonly privateLog: { owner: Address; msg: ServerMessage }[] = [];
  readonly players = new Map<string, TestPlayer>();
  #loop: TableLoop | null = null;

  setLoop(loop: TableLoop): void {
    this.#loop = loop;
  }

  loop(): TableLoop {
    if (this.#loop === null) throw new Error("no loop");
    return this.#loop;
  }

  publish(_table: number, msg: ServerMessage): void {
    this.publicLog.push(msg);
    if (msg.type === "state") for (const p of this.players.values()) p.onState(msg.state);
  }

  sendTo(owner: Address, msg: ServerMessage): void {
    this.privateLog.push({ owner, msg });
    this.players.get(owner.toLowerCase())?.onPrivate(msg);
  }

  isOnline(owner: Address): boolean {
    return this.players.get(owner.toLowerCase())?.online === true;
  }

  isWatching(owner: Address, _table: number): boolean {
    return this.isOnline(owner) && this.players.get(owner.toLowerCase())?.watching === true;
  }

  offlineSince(owner: Address): number | null {
    return this.players.get(owner.toLowerCase())?.offlineSince ?? null;
  }

  /** Every call of `keepKey`, in order. */
  readonly keptKeys: { owner: Address; key: Address }[] = [];

  keepKey(owner: Address, key: Address): void {
    this.keptKeys.push({ owner, key });
  }

  results(): HandResultView[] {
    const out: HandResultView[] = [];
    for (const m of this.publicLog) if (m.type === "state" && m.state.lastResult && !out.some((r) => r.handId === m.state.lastResult?.handId)) out.push(m.state.lastResult);
    return out;
  }

  lastState(): PublicTableState {
    for (let i = this.publicLog.length - 1; i >= 0; i--) {
      const m = this.publicLog[i] as ServerMessage;
      if (m.type === "state") return m.state;
    }
    throw new Error("no state yet");
  }
}

export const TEST_LOOP_OPTIONS: LoopOptions = {
  seedWaitMs: 2_000,
  idlePollMs: 15,
  voidBackoffMs: 10,
  handGapMs: 0,
  runoutStreetMs: 0,
  showCardsMs: 0,
  minDeadlineSeconds: 60,
  sweepEveryRakedHands: 10,
  timeoutMarginMs: 0,
  tooEarlyRetryMs: 20,
  offlineGraceMs: 60_000,
  seatHoldMs: 60_000,
  seatReadLimitMs: 2_000,
};

/** Loop options, plus overrides of the fake chain's table config (timeouts are seconds of chain time, the fee is wei). */
export type SetupOptions = Partial<LoopOptions> & { config?: Partial<OnChainTableConfig>; houseBots?: ReadonlySet<string>; identity?: IdentityResolver; now?: () => number; event?: () => EventView | null; table?: number; tournaments?: TournamentStore; number?: number; handIdNow?: () => number };

export interface Scenario {
  ledger: FakeLedger;
  loop: TableLoop;
  sink: TestSink;
  players: TestPlayer[];
  seeds: Hex[];
}

export function setup(specs: PlayerSpec[], setupOptions: SetupOptions = {}, ledger = new FakeLedger(), logger?: LoopLogger, recorder?: SettledHandSink): Scenario {
  const { config, houseBots, identity, now, event, table, tournaments, number, handIdNow, ...options } = setupOptions;
  if (config !== undefined) ledger.core.config = { ...ledger.core.config, ...config };
  const sink = new TestSink();
  const players = specs.map((spec, i) => new TestPlayer(spec, ["alice", "bob", "carol", "dave", "erin", "frank"][i] as string, { sink }));
  for (const p of players) {
    sink.players.set(p.address.toLowerCase(), p);
    ledger.seatPlayer(p.spec.seat, p.address, p.spec.stack, p.spec.noSessionKey === true ? null : p.session.address);
  }
  const names = new Map(players.map((p) => [p.address.toLowerCase(), p.name]));
  const seeds: Hex[] = [];
  let counter = 0;
  const loop = new TableLoop({
    table: table ?? 1,
    tournaments,
    number,
    chain: ledger,
    sink,
    identity:
      identity ??
      (async (owner) => {
        const username = names.get(owner.toLowerCase());
        return username === undefined ? null : { username, country: "US" };
      }),
    handIds: createHandIdGenerator(handIdNow ?? (() => 1_000_000 + counter)),
    options: { ...TEST_LOOP_OPTIONS, ...options },
    timings: ledger.timings ?? undefined,
    logger,
    recorder,
    houseBots,
    now,
    event,
    random: (n) => {
      counter += 1;
      const bytes = new Uint8Array(n).fill(counter % 251);
      bytes[0] = 0xa0 + (counter % 16);
      seeds.push(bytesToHex(bytes));
      return bytes;
    },
  });
  sink.setLoop(loop);
  return { ledger, loop, sink, players, seeds };
}

/** From now on the chain refuses every removeSeat, so the loop's retries of a removal run out. */
export function refuseRemovals(ledger: FakeLedger): void {
  const removeSeat = ledger.removeSeat.bind(ledger);
  ledger.removeSeat = (table, seat) => {
    ledger.core.failNext.add("removeSeat");
    return removeSeat(table, seat);
  };
}

export async function until(condition: () => boolean, label: string, timeoutMs = 8_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for: ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
