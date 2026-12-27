import type { MyAccount } from "@telcoinpoker/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ shared: null as unknown }));
vi.mock("./OnboardingScope", () => ({ useSharedOnboarding: () => mocks.shared }));
vi.mock("./GetStarted", () => ({ GetStarted: () => <div data-testid="get-started" /> }));
vi.mock("./ClaimTel", () => ({ ClaimTel: () => <button type="button">Get free chips</button> }));

import { GetStartedPlace } from "./GetChipsRow";

afterEach(cleanup);

const ME: MyAccount = { address: "0x0000000000000000000000000000000000000001", profile: null };

interface Facts {
  lobby?: bigint;
  claimed?: boolean;
  tel?: string;
  unread?: "balances" | "faucet";
  seatedAt?: number | null;
}
function show(me: MyAccount | null, { lobby = 0n, claimed = false, tel = "todo", unread, seatedAt = null }: Facts = {}): void {
  mocks.shared = {
    network: {},
    onboarding: { states: { tel }, seatedAt, balances: unread === "balances" ? null : { wallet: 0n, lobby }, faucet: unread === "faucet" ? null : { claim: claimed ? {} : null }, claiming: { watch: "idle", sent: false, busy: false } },
  };
  render(<GetStartedPlace chainId={2017} me={me} tables={[]} pickHref="#tables" closed={false} onClose={() => undefined} />);
}
const card = (): HTMLElement | null => screen.queryByTestId("get-started");
const row = (): HTMLElement | null => screen.queryByTestId("get-chips-row");

describe("what stands in the steps' place", () => {
  it("is the whole card for a signed-out visitor", () => {
    show(null);
    expect(card()).not.toBeNull();
    expect(row()).toBeNull();
  });

  it("is one row with the claim for a signed-in player without chips and without a claim", () => {
    show(ME);
    expect(card()).toBeNull();
    expect(row()?.id).toBe("get-started");
    expect(screen.getByRole("button", { name: "Get free chips" })).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("is one short line for a signed-in player who has claimed and is short", () => {
    show(ME, { claimed: true, tel: "attention", lobby: 1n });
    expect(card()).toBeNull();
    expect(row()).toBeNull();
    expect(screen.getByTestId("chips-short").id).toBe("get-started");
  });

  it.each([
    ["with chips in the lobby", { lobby: 5n }],
    ["with enough to play", { tel: "done" }],
    ["who has claimed", { claimed: true }],
    ["who is seated", { seatedAt: 1 }],
    ["whose balances are not read", { unread: "balances" as const }],
    ["whose claim is not read", { unread: "faucet" as const }],
  ])("is nothing for a signed-in player %s", (_who, facts) => {
    show(ME, facts);
    expect(card()).toBeNull();
    expect(row()).toBeNull();
  });
});
