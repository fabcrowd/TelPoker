// Test fixtures only: lobby tables as GET /api/tables sends them.
import type { LobbyTableView } from "@telcoinpoker/shared";

export const TEL = 10n ** 18n;

const NAMES = ["alice", "bob", "carol", "dave", "erin", "frank", "grace", "heidi", "ivan"];

/** A table with `taken` players in seats 0, 1, 2 and so on, 100 TEL each. */
export function lobbyTable(id: number, taken: number, overrides: Partial<LobbyTableView> = {}): LobbyTableView {
  return {
    id,
    name: `Table ${id}`,
    game: "No-limit hold'em",
    smallBlind: (TEL / 2000n).toString(),
    bigBlind: (TEL / 1000n).toString(),
    minBuyIn: (TEL / 25n).toString(),
    maxBuyIn: (TEL / 10n).toString(),
    handFee: (TEL / 100_000n).toString(),
    maxSeats: 6,
    houseBots: 0,
    seats: NAMES.slice(0, taken).map((username, seat) => ({ seat, username, country: "US", stack: (100n * TEL).toString(), bot: false })),
    status: "running",
    handInPlay: false,
    pot: null,
    stats: { handsSettled: 0, handsPerHour: null, avgPotBb: null },
    ...overrides,
  };
}
