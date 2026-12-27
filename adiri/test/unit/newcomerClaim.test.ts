import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimsOnSite, parseNewcomerArgs, votesOnSite } from "../../src/table/browser/newcomer/args.js";
import type { Ctx } from "../../src/table/browser/newcomer/context.js";
import { CAP_REFUSAL, exactShown, shown }from "../../src/table/browser/newcomer/expect.js";
import { hostedClaim, hostedFunding } from "../../src/table/browser/newcomer/hosted.js";
import { claim } from "../../src/table/browser/newcomer/lobbySteps.js";
import { anotherPerson } from "../../src/table/browser/newcomer/playSteps.js";
import { send } from "../../src/table/chain.js";

vi.mock("../../src/key.js", async (original) => ({ ...(await original<object>()), loadTestKey: () => "0x01" }));
vi.mock("../../src/table/chain.js", async (original) => ({ ...(await original<object>()), makeActor: vi.fn(async () => ({})), send: vi.fn(async () => undefined) }));

const CLAIM_WEI = 10n ** 18n;
const AMOUNT = shown(CLAIM_WEI);
const NOT_MADE = "step 4: the claim (not made: a hosted walk does not spend the site's claims; pass --claim to make it)";

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => vi.mocked(send).mockClear());

/** A signed-in lobby as the page shows it: the money panel, the chips row with its Claim button, and a refusal once it is pressed. */
function walk(makeClaim: boolean) {
  const requests: string[] = [];
  const pressed: string[] = [];
  const oks: string[] = [];
  let refused = false;
  const funded = (): boolean => vi.mocked(send).mock.calls.length > 0;
  vi.stubGlobal("fetch", async (url: string, init?: { method?: string }) => {
    requests.push(`${init?.method ?? "GET"} ${url}`);
    return { status: 429, text: async () => "RATE_LIMITED" };
  });
  const button = { count: async () => 1, textContent: async () => `Claim ${AMOUNT} chips`, click: async () => void (pressed.push("claim"), (refused = true)) };
  // Funded with enough for a table, the row is gone.
  const row = {
    count: async () => (funded() ? 0 : 1),
    textContent: async () => (refused ? CAP_REFUSAL : ""),
    waitFor: async ({ state }: { state: string }) => {
      if ((state === "detached") !== funded()) throw new Error(`the chips row is not ${state}`);
    },
    getByRole: () => button,
  };
  const figure = (wei: () => bigint) => ({ locator: () => ({ count: async () => 1, getAttribute: async () => exactShown(wei()) }) });
  const parts: Record<string, unknown> = { "get-chips-row": row, "money-wallet": figure(() => (funded() ? CLAIM_WEI : 0n)), "money-lobby": figure(() => 0n) };
  const page = { getByTestId: (id: string) => parts[id], evaluate: async <A>(fn: (a: A) => unknown, arg: A) => fn(arg) };
  const ctx = {
    mode: "real", makeClaim, apiBase: "https://api.example", claimWei: CLAIM_WEI, notChecked: [] as string[], log: {},
    newcomer: { page, address: `0x${"ab".repeat(20)}` }, client: { getBalance: async () => 0n },
    shot: async () => undefined, ok: (line: string) => void oks.push(line),
  };
  return { ctx: ctx as unknown as Ctx, requests, pressed, oks };
}

describe("step 4 on a running site", () => {
  it("by default sends no claim request, presses no claim button, funds the claim's amount and says so", async () => {
    const { ctx, requests, pressed, oks } = walk(false);
    expect(await claim(ctx)).toBeNull();
    expect(requests.filter((r) => r.includes("/api/faucet/claim"))).toEqual([]);
    expect(pressed).toEqual([]);
    expect(vi.mocked(send).mock.calls.map((call) => [call[2].to, call[2].value])).toEqual([[ctx.newcomer.address, CLAIM_WEI]]);
    expect(ctx.notChecked).toEqual([NOT_MADE]);
    expect(oks).toEqual([`4. no claim made: the newcomer was funded from the test wallet with ${CLAIM_WEI} wei (${AMOUNT} chips) and the wallet balance shows it; pass --claim to make the site's claim`]);
  });

  it("with --claim presses the button and, on the day's cap, checks the refusal before it funds", async () => {
    const { ctx, requests, pressed, oks } = walk(true);
    expect(await claim(ctx)).toBeNull();
    expect(pressed).toEqual(["claim"]);
    expect(requests).toEqual(["POST https://api.example/api/faucet/claim"]);
    expect(vi.mocked(send)).toHaveBeenCalledTimes(1);
    expect(ctx.notChecked).toEqual(["step 4: the claim transfer, the second claim and the claim after a reload (the day's claims of this network are used up)"]);
    expect(oks[0]).toMatch(/^4\. claim: refused for the day's cap/);
  });
});

describe("the amount a running site's walk funds with", () => {
  const answers = (status: number, data: unknown) => vi.stubGlobal("fetch", async () => ({ ok: status === 200, status, json: async () => ({ success: status === 200, data }) }));
  const view = { enabled: true, amountWei: "7", available: true, claim: null };

  it("is the site's claim amount, even from a faucet that would not send", async () => {
    answers(200, { ...view, available: false });
    expect(await hostedFunding("https://api.example")).toEqual({ wei: 7n, fromSite: true });
  });

  it.each([
    ["is off", 200, { ...view, enabled: false, amountWei: "0", available: false }],
    ["has no route", 404, undefined],
  ])("is the launch config's when the faucet %s, and does not stop the walk", async (_, status, data) => {
    answers(status, data);
    expect(await hostedFunding("https://api.example")).toEqual({ wei: CLAIM_WEI, fromSite: false });
  });

  it("still stops a --claim walk on a faucet that is off", async () => {
    answers(200, { ...view, enabled: false, available: false });
    await expect(hostedClaim("https://api.example")).rejects.toThrow("would not send a claim");
  });
});

describe("--claim", () => {
  const hosted = ["--site", "https://a.example", "--api", "https://b.example", "--return-to", `0x${"ab".repeat(20)}`];

  it("is off for a running site unless given", () => {
    expect(parseNewcomerArgs(hosted)).toMatchObject({ mode: "hosted", claim: false });
    expect(parseNewcomerArgs([...hosted, "--claim"])).toMatchObject({ mode: "hosted", claim: true });
    expect(claimsOnSite(parseNewcomerArgs(hosted))).toBe(false);
    expect(claimsOnSite(parseNewcomerArgs([...hosted, "--claim"]))).toBe(true);
    expect(parseNewcomerArgs(hosted)).toMatchObject({ mode: "hosted", votes: false });
    expect(votesOnSite(parseNewcomerArgs(hosted))).toBe(false);
    expect(votesOnSite(parseNewcomerArgs([...hosted, "--votes"]))).toBe(true);
    expect(votesOnSite(parseNewcomerArgs(["--fork"]))).toBe(true);
    expect(() => parseNewcomerArgs(["--fork", "--votes"])).toThrow("--votes is for a running site only");
    expect(() => parseNewcomerArgs(["--recover", "2026-12-22T01-02-03-004Z", "--api", "https://b.example", "--return-to", hosted[5] as string, "--votes"])).toThrow("--votes is for a running site only");
    const seat = { occupied: true, mine: false, bot: false };
    expect(anotherPerson([{ ...seat, mine: true }, { ...seat, bot: true }, { ...seat, occupied: false }])).toBe(false);
    expect(anotherPerson([{ ...seat, mine: true }, { ...seat, bot: true }, seat])).toBe(true);
  });

  it("is not needed for the fork run, which claims", () => {
    expect(claimsOnSite(parseNewcomerArgs(["--fork"]))).toBe(true);
  });

  it.each([
    [["--fork", "--claim"]],
    [["--recover", "2026-12-22T01-02-03-004Z", "--api", "https://b.example", "--return-to", `0x${"ab".repeat(20)}`, "--claim"]],
  ])("is refused where it means nothing: %j", (argv) => {
    expect(() => parseNewcomerArgs(argv)).toThrow("--claim is for a running site only");
  });
});
