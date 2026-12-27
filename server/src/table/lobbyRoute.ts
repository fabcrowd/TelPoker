// GET /api/tables: the lobby's list. It is built from the state every spectator gets, so it can hold nothing more than that.
import type { ApiResponse, ClientMessage, HandResultView, LobbyTableStats, LobbyTableView, PublicTableState } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import type { TableHub } from "./hub";
import type { TableLoop } from "./tableLoop";

const HOUR_MS = 60 * 60_000;
/** Fewer hands than this in the last hour say too little about a table, so no rate is given. */
const MIN_HANDS_FOR_RATES = 10;
const GAME = "No-limit hold'em";
/** The settled hands a table lists with their pots. */
const LISTED_POTS = 5;

/** What was played for: every committed chip except the uncalled part. Rake is included. */
export function settledPot(result: HandResultView): bigint {
  return result.seats.reduce((sum, s) => sum + BigInt(s.committed), 0n) - BigInt(result.uncalled);
}

/** The hands of one table that settled in the last hour, noted from the results the table publishes. */
export class SettledHands {
  #hands: { atMs: number; pot: bigint }[] = [];
  /** The state repeats the last result until the next hand ends: it is noted once, also after it has left the hour. */
  #lastId: string | null = null;
  #pots: NonNullable<LobbyTableView["pots"]> = [];

  note(result: HandResultView, nowMs: number): void {
    if (result.voided || result.handId === this.#lastId) return;
    this.#lastId = result.handId;
    const pot = settledPot(result);
    this.#hands = [...this.#recent(nowMs), { atMs: nowMs, pot }];
    this.#pots = [...this.#pots, { hand: result.handId, pot: pot.toString(), players: result.seats.filter((s) => !s.bot).length }].slice(-LISTED_POTS);
  }

  /** The last few settled hands, oldest first. */
  pots(): NonNullable<LobbyTableView["pots"]> {
    return this.#pots;
  }

  rates(nowMs: number, bigBlind: bigint): Pick<LobbyTableStats, "handsPerHour" | "avgPotBb"> {
    const hands = this.#recent(nowMs);
    if (hands.length < MIN_HANDS_FOR_RATES || bigBlind <= 0n) return { handsPerHour: null, avgPotBb: null };
    const total = hands.reduce((sum, h) => sum + h.pot, 0n);
    return { handsPerHour: hands.length, avgPotBb: Number((total * 100n) / (bigBlind * BigInt(hands.length))) / 100 };
  }

  #recent(nowMs: number): { atMs: number; pot: bigint }[] {
    return this.#hands.filter((h) => nowMs - h.atMs < HOUR_MS);
  }
}

/** The free seats that cannot be bought now, once each: held for a player, with a buy-in in flight, or kept for a house bot (no name). */
function heldSeats({ seats, holds = [], pending, bots }: PublicTableState): NonNullable<LobbyTableView["held"]> {
  const taken = new Set(seats.map((s) => s.seat));
  const held: NonNullable<LobbyTableView["held"]> = [];
  for (const { kind, seat, username } of [...holds.map((h) => ({ ...h, kind: "buyIn" as const })), ...pending]) {
    if (kind !== "buyIn" || seat === null || taken.has(seat)) continue;
    taken.add(seat);
    held.push({ seat, username });
  }
  for (const seat of bots?.seats ?? []) {
    if (taken.has(seat)) continue;
    taken.add(seat);
    held.push({ seat, username: "" });
  }
  return held;
}

/** `staff` holds the seats of the operator's own accounts: the one thing here that no spectator's state says. */
function tableView(state: PublicTableState, settled: SettledHands, staff: ReadonlySet<number>): LobbyTableView {
  const { rules, hand } = state;
  return {
    id: state.table,
    ...(state.number === undefined ? {} : { number: state.number }),
    name: `Table ${state.number ?? state.table}`,
    game: GAME,
    smallBlind: rules.smallBlind,
    bigBlind: rules.bigBlind,
    minBuyIn: rules.minBuyIn,
    maxBuyIn: rules.maxBuyIn,
    handFee: rules.handFee ?? "0",
    maxSeats: rules.maxSeats,
    houseBots: state.houseBots,
    botsMax: state.bots?.max,
    seats: state.seats.map(({ seat, username, country, portrait, stack, bot }) => ({ seat, username, country, portrait, stack, bot, ...(staff.has(seat) ? { staff: true as const } : {}) })),
    status: state.status,
    handInPlay: hand !== null,
    pot: hand?.pot ?? null,
    stats: { handsSettled: state.handsPlayed, ...settled.rates(Date.now(), BigInt(rules.bigBlind)) },
    claims: (state.claims ?? []).map((c) => c.seat),
    held: heldSeats(state),
    pots: settled.pots(),
    event: state.event ?? null,
  };
}

export function registerLobbyRoute(app: FastifyInstance, { hub, loops }: { hub: TableHub; loops: ReadonlyMap<number, TableLoop> }): void {
  const settled = new Map<number, SettledHands>([...loops.keys()].map((table) => [table, new SettledHands()]));
  // A spectator inside the process: it never proves a session key, so the hub sends it public state only.
  const spectator = hub.connect({
    send: (message) => {
      if (message.type === "state" && message.state.lastResult !== null) settled.get(message.state.table)?.note(message.state.lastResult, Date.now());
    },
    close: () => undefined,
  });
  for (const table of loops.keys()) {
    const watch: ClientMessage = { type: "watch", table };
    spectator.receive(JSON.stringify(watch)).catch((error: unknown) => {
      app.log.error({ err: error, table }, "the lobby cannot watch a table");
    });
  }
  app.addHook("onClose", async () => spectator.closed());

  app.get("/api/tables", async (): Promise<ApiResponse<LobbyTableView[]>> => ({
    success: true,
    data: [...loops]
      .map(([table, loop]) => tableView(loop.state(), settled.get(table) ?? new SettledHands(), loop.staffSeats()))
      .sort((a, b) => (a.number ?? a.id) - (b.number ?? b.id)),
  }));
}
