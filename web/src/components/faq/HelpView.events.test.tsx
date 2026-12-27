import { cleanup, render, screen } from "@testing-library/react";
import type { LobbyTableView } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ tables: [] as unknown[] }));
vi.mock("../../lib/lobby/load", () => ({ loadTables: async () => mocks.tables }));
vi.mock("./Faq", () => ({ Faq: () => null }));
vi.mock("../onboarding/OnboardingScope", () => ({ OnboardingScope: ({ children }: { children: never }) => children }));
vi.mock("./SetupCheck", () => ({ SetupCheck: ({ tables }: { tables: { id: number }[] }) => <p data-testid="offered">{tables.map((t) => t.id).join(",")}</p> }));

import { HelpView } from "./HelpView";

afterEach(cleanup);

describe("the tables the setup check can name", () => {
  it("names no tournament table with no game, unless the reader sits there", () => {
    const table = (id: number, extra: object) => ({ id, seats: [], ...extra }) as unknown as LobbyTableView;
    const tables = [table(1, { event: null }), table(9, { event: null }), table(10, { event: null, seats: [{ seat: 0, username: "bob" }] })];
    mocks.tables = tables;
    render(<HelpView initialTables={tables} me={null} chainId={null} />);
    expect(screen.getByTestId("offered").textContent).toBe("1");
    cleanup();
    render(<HelpView initialTables={tables} me={{ address: "0x1", profile: { username: "bob" } } as never} chainId={null} />);
    expect(screen.getByTestId("offered").textContent).toBe("1,10");
  });
});
