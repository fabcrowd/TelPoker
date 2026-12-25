import { cleanup, render, screen } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ serverApi: vi.fn(async () => ({ data: [] })), getMe: vi.fn(async () => null), chainId: vi.fn(async (): Promise<number | null> => 2017) }));
vi.mock("../../lib/server-api", () => ({ serverApi: mocks.serverApi, getMe: mocks.getMe }));
vi.mock("../../lib/network", () => ({ getTableChainId: mocks.chainId }));
vi.mock("../../lib/lobby/load", async (original) => ({ ...(await original<object>()), loadTables: vi.fn(async () => []), loadBalances: vi.fn() }));
vi.mock("../../lib/wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn(async () => ({ provider: null, wallets: [] })) }));

import HelpPage, { metadata } from "./page";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function show(): Promise<void> {
  render(await HelpPage());
  await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
}

describe("/help", () => {
  it("is titled Help, with the setup check above the common questions", async () => {
    await show();
    expect(metadata.title).toBe("Help");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Help");
    const setup = screen.getByTestId("setup-check");
    expect(setup.id).toBe("setup");
    const questions = screen.getByRole("region", { name: "Common questions" });
    expect(questions.id).toBe("questions");
    expect(setup.compareDocumentPosition(questions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Your setup", "Common questions"]);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Getting chips", "Finding your way around", "Fairness and trouble"]);
    expect(questions.querySelectorAll("details")).toHaveLength(21);
  });

  it("names the site's own Telegram group in its first line, as the place to ask a person", async () => {
    await show();
    const intro = screen.getByTestId("help-intro");
    expect(intro.textContent).toBe("Check your setup, find your question below, or ask in the Telegram group.");
    const group = screen.getByRole("link", { name: "Telegram group" });
    expect(group.getAttribute("href")).toBe("https://t.me/telcoinpoker");
    expect(intro.contains(group)).toBe(true);
  });

  it("shows neither for another chain, where the testnet words would be wrong", async () => {
    mocks.chainId.mockResolvedValueOnce(2018);
    await show();
    expect(screen.queryByTestId("setup-check")).toBeNull();
    expect(screen.queryByRole("region", { name: "Common questions" })).toBeNull();
  });
});
