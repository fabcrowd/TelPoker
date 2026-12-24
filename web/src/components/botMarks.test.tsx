// A house bot is marked wherever its name is shown; a visitor never is.
import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTracker, trackState, type ActionTracker } from "../lib/table/actionLog";
import { eventAnnouncements, announcement } from "../lib/table/announce";
import { tableState } from "../lib/table/fixtures";
import { forceReducedMotion } from "../lib/table/motion";
import { resultLines } from "../lib/table/resultLines";
import { DEFAULT_SETTINGS } from "../lib/table/settings";
import { ActionArea } from "./table/ActionArea";
import { ActionLog, CompactLog } from "./table/ActionLog";
import { ResultPanel } from "./table/ResultPanel";
import { Stage } from "./table/Stage";

const mocks = vi.hoisted(() => ({ serverApi: vi.fn(), getMe: vi.fn(), getMeOrThrow: vi.fn() }));
vi.mock("../lib/server-api", () => mocks);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh: () => {} }) }));

import AccountPage from "../app/account/page";
import LeaderboardPage from "../app/leaderboard/page";
import PlayerPage from "../app/players/[username]/page";

const NOW = 1_700_000_000_000;
const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * E).toString();
const LINE = "A house bot: a program the operator runs.";
const table = tableState();

/** Seat 1 ("bob" in the fixtures) is a bot or a visitor. */
const seats = (bot: boolean): PublicTableState["seats"] => table.seats.map((s, i) => ({ ...s, inHand: true, folded: false, bot: bot && i === 1 }));
const BOT_SEAT = seats(true)[1]!;
const name = BOT_SEAT.username;
const legal = { fold: true, check: false, call: w(1), raiseMin: w(4), raiseMax: w(90) };
const live = (bot: boolean): PublicTableState => ({
  ...table,
  status: "running",
  seats: seats(bot),
  hand: {
    handId: "4", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: w(3), betToMatch: w(2),
    turn: { seat: BOT_SEAT.seat, seq: 3, deadlineAt: 0, deadlineMs: NOW + 20_000, legal } as never,
  },
});
const result = (bot: boolean): HandResultView => ({
  handId: "4", voided: false, board: [], rake: "0", uncalled: "0",
  seats: [{ seat: BOT_SEAT.seat, bot, username: name, folded: false, hole: null, committed: w(2), payout: w(4) }],
});
const tracked = (bot: boolean): ActionTracker => trackState(emptyTracker(), { ...live(bot), seats: seats(bot).map((s) => ({ ...s, streetBet: w(1) })) });
const tags = (): number => screen.queryAllByText("BOT").length;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  forceReducedMotion(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  forceReducedMotion(null);
});

describe.each([true, false])("a seat whose bot flag is %s", (bot) => {
  const expected = bot ? 1 : 0;
  const shows = (element: ReactElement): void => {
    render(element);
    expect(tags()).toBe(expected);
  };

  it("in the hand log", () => {
    shows(<ActionLog tracker={tracked(bot)} defaultOpen />);
    expect(document.body.textContent).toContain(name);
  });

  it("in the short log on the stage", () => shows(<CompactLog tracker={tracked(bot)} />));
  it("on the receipt", () => shows(<ResultPanel result={result(bot)} onVerify={null} />));
  it("on the line saying who is to act", () => shows(<ActionArea state={live(bot)} mySeat={0} nowMs={NOW} hint="" onAct={() => {}} />));

  it("on the result line under the pot", () => {
    render(<Stage mySeat={0} hole={null} commitment={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName="land" nowMs={NOW} onSit={() => {}} tracker={emptyTracker()} state={{ ...table, seats: seats(bot) }} result={result(bot)} />);
    const line = screen.getByTestId("result-line");
    expect(line.textContent).toContain(bot ? `${name}BOT wins` : `${name} wins`);
    expect(line.textContent).not.toContain("(bot)");
  });

  it("in my summary after the hand", () => {
    const mine = { ...live(bot), hand: null };
    render(<ActionArea state={mine} mySeat={0} nowMs={NOW} hint="" onAct={() => {}} resultShowing result={{ ...result(bot), seats: [{ ...result(bot).seats[0]! }, { seat: 0, bot: false, username: "alice", folded: true, hole: null, committed: w(1), payout: "0" }] }} />);
    expect(screen.getByTestId("hand-summary").textContent).toContain(bot ? `${name}BOT won` : `${name} won`);
  });

  it("in what a screen reader hears", () => {
    const spoken = [announcement(live(bot), 0), eventAnnouncements(tracked(bot).fresh), resultLines(result(bot), 0).join(" ")];
    for (const text of spoken) expect(text.includes(`${name} (bot)`), text).toBe(bot);
  });

  it("on the profile page, with one line saying what it is", async () => {
    mocks.serverApi.mockResolvedValue({
      data: {
        player: { username: name, country: "US", memberSince: "2026-12-01T00:00:00.000Z", bot },
        stats: { hands: 0, netWei: "0", bb100: null, vpip: null, pfr: null, threeBet: null, cbet: null, wtsd: null, wsd: null, wwsf: null, af: null },
      },
    });
    shows(await PlayerPage({ params: Promise.resolve({ username: name }), searchParams: Promise.resolve({}) }));
    expect(screen.queryByText(LINE) !== null).toBe(bot);
  });

  it("in a leaderboard row", async () => {
    mocks.getMe.mockResolvedValue(null);
    mocks.serverApi.mockResolvedValue({ data: [{ rank: 1, username: name, country: "US", hands: 500, netWei: w(3), bb100: 1, bot }], meta: {} });
    shows(await LeaderboardPage({ searchParams: Promise.resolve({}) }));
  });

  it("on the account page", async () => {
    const profile = { username: name, country: "US", memberSince: "2026-12-01T00:00:00.000Z", showOnLeaderboards: true, bot };
    mocks.getMeOrThrow.mockResolvedValue({ address: "0x0000000000000000000000000000000000000001", profile });
    mocks.serverApi.mockResolvedValue({ data: { player: profile, stats: { hands: 0, netWei: "0", bb100: null, vpip: null, pfr: null, threeBet: null, cbet: null, wtsd: null, wsd: null, wwsf: null, af: null } } });
    render(await AccountPage({ searchParams: Promise.resolve({}) }));
    expect(tags()).toBe(expected);
  });
});
