import type { LeaderboardEntry } from "@telcoinpoker/shared";
import { cleanup, render, type RenderResult } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lobbyTable } from "../lib/lobby/fixtures";
import { tableState } from "../lib/table/fixtures";
import { PlayerIdentity } from "./account/PlayerIdentity";
import { LeaderboardTable } from "./leaderboard/LeaderboardTable";
import { TablePreview } from "./lobby/TablePreview";
import { SeatView } from "./table/SeatView";

afterEach(cleanup);

const CODE = "3.0.5.2.9.1";
const drawnCode = ({ container }: RenderResult) => container.querySelector("svg[data-portrait]")!.getAttribute("data-portrait-code");

describe("a chosen portrait reaches every drawing of the player", () => {
  it("at the table", () => {
    const seat = { ...tableState().seats[0]!, portrait: CODE };
    const view = render(
      <SeatView seatNo={0} at={[0, 0]} side="c" seat={seat} isHero={false} isTurn={false} clock={null} clockLow={false}
        pendingBuyIn={false} pendingLeave={false} canSit={false} minBuyIn="0" won={null} onSit={vi.fn()} />,
    );
    expect(drawnCode(view)).toBe(CODE);
  });

  it("in the lobby", () => {
    const table = lobbyTable(1, 1);
    const seats = table.seats.map((seat) => ({ ...seat, portrait: CODE }));
    expect(drawnCode(render(<TablePreview table={{ ...table, seats }} username={null} />))).toBe(CODE);
  });

  it("on a leaderboard", () => {
    const entry: LeaderboardEntry = { rank: 1, username: "night_owl", country: "NL", bot: false, hands: 3, netWei: "0", bb100: null, portrait: CODE };
    const view = render(<LeaderboardTable entries={[entry]} metric="hands" caption="Top" total={1} you={null} />);
    expect(drawnCode(view)).toBe(CODE);
  });

  it("on the profile", () => {
    const player = { username: "night_owl", country: "NL" as const, memberSince: "2026-12-20T00:00:00.000Z", bot: false, portrait: CODE };
    expect(drawnCode(render(<PlayerIdentity player={player} headingTestId="h" />))).toBe(CODE);
  });
});
