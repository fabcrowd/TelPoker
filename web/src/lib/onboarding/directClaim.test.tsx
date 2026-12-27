// The claim that pays straight into the lobby balance: one signed message, no transaction from the player's wallet.
import { handLedgerAbi, playerVaultAbi, type FaucetDirectView, type MyAccount } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { decodeFunctionData, encodeFunctionResult, zeroAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DirectNote } from "../../app/about/DirectNote";
import { HelpView } from "../../components/faq/HelpView";
import { MoneyPanel } from "../../components/lobby/MoneyPanel";
import { ClaimTel } from "../../components/onboarding/ClaimTel";
import { GetStarted } from "../../components/onboarding/GetStarted";
import { OnboardingScope } from "../../components/onboarding/OnboardingScope";
import { ApiError, apiRequest } from "../api";
import { lobbyTable, TEL } from "../lobby/fixtures";
import { amountLabel } from "../table/amounts";
import { accountOf, loadSessionKey, sessionKeyStorageKey } from "../table/sessionKey";
import { setDisplayChain } from "../unit";
import { resolveWallet, type Eip1193Provider } from "../wallet";
import { useFaucet } from "./useFaucet";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../lobby/load", () => ({ loadTables: async () => [], loadBalances: async () => ({ lobby: 0n, wallet: 0n }) }));

const shared = vi.hoisted(() => ({ ensure: vi.fn(), reader: { request: vi.fn() } }));
vi.mock("@telcoinpoker/shared", async (original) => ({ ...(await original<object>()), ensureTelcoinNetwork: shared.ensure }));
vi.mock("../api", async (original) => ({ ...(await original<object>()), apiRequest: vi.fn() }));
vi.mock("../wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));
vi.mock("../table/readClient", async (original) => ({ ...(await original<object>()), publicHasContracts: async () => true, chooseReader: () => shared.reader }));

const OWNER = "0x00000000000000000000000000000000000000d4";
const VAULT = "0x1111111111111111111111111111111111111111";
const OTHER_VAULT = "0x2222222222222222222222222222222222222222";
const HASH = `0x${"ab".repeat(32)}` as const;
const SIGNATURE = `0x${"11".repeat(32)}${"22".repeat(32)}1b`;
const AMOUNT_WEI = TEL / 200n;
const CLAIM = { amountWei: AMOUNT_WEI.toString(), txHash: HASH, claimedAt: "2026-12-26T00:00:00.000Z" };
const MAX_EXPIRY = 7 * 24 * 60 * 60;
const DIRECT = { vault: VAULT as Address, toWalletWei: "1000", maxExpirySeconds: MAX_EXPIRY };
const OFFER: FaucetDirectView = { enabled: true, amountWei: AMOUNT_WEI.toString(), available: true, claim: null, direct: DIRECT };
const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const SIGN_LINE = "Sign one message in your wallet. No fee. It lets this browser play your lobby balance for up to 7 days. It cannot withdraw it.";
const SILENT_LINE ="No request on your screen? Open your wallet app and look for it there.";

let view: FaucetDirectView;
let configChain: number;
let code: string;
let chainKey: Address;
let chainExpiry: bigint;
/** The vault cannot be read. */
let chainDown: boolean;
let seat: "none" | "seated" | "unreadable";
let sign: () => Promise<unknown>;
let post: (body: unknown) => Promise<unknown>;
let posts: unknown[];
let signed: { owner: string; data: { domain: Record<string, unknown>; primaryType: string; message: Record<string, string> } }[];
let storedAtSign: number;
const claimed = vi.fn();

/** The sponsored deposit is in: the chain shows the signed key with the signed expiry. */
const lands = (body: unknown): typeof CLAIM => {
  const authorization = (body as { authorization?: { key: Address; expiry: string } } | undefined)?.authorization;
  if (authorization !== undefined) [chainKey, chainExpiry] = [authorization.key, BigInt(authorization.expiry)];
  return CLAIM;
};

const pendingSlots = (): string[] => Object.keys(localStorage).filter((k) => k.includes(":pending:"));
const provider: Eip1193Provider = {
  request: async ({ method, params }) => {
    if (method === "eth_signTypedData_v4") {
      const [owner, json] = params as [string, string];
      signed.push({ owner, data: JSON.parse(json) });
      storedAtSign = pendingSlots().length;
      return sign();
    }
    return method === "eth_chainId" ? "0x7e1" : [OWNER];
  },
};

function Page() {
  const faucet = useFaucet(OWNER, { onClaimed: claimed });
  return <ClaimTel {...faucet} signedIn network={{ chainId: 2017, chainName: "Adiri", rpcUrls: [], nativeCurrency: { name: "TEL", symbol: "TEL", decimals: 18 } } as never} stuck={false} />;
}

const settle = (ms = 10): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const show = async (): Promise<void> => {
  render(<Page />);
  await settle();
};
const direct = () => screen.queryByRole("button", { name: "Get free chips" });
const plain = () => screen.queryByRole("button", { name: `Claim ${amountLabel(AMOUNT_WEI)}` });
const press = async (): Promise<void> => {
  fireEvent.click(direct()!);
  await settle();
};
// The claim's own status line comes first; the silent-wallet line is a second one.
const status = (): string => screen.getAllByRole("status")[0]!.textContent ?? "";
const keyOfPost = (at: number): string => (posts[at] as { authorization: { key: string } }).authorization.key;

beforeEach(() => {
  // As the layout does on Adiri: amounts are chips.
  setDisplayChain(2017);
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  view = OFFER;
  configChain = 2017;
  code = "0x";
  chainKey = zeroAddress;
  sign = async () => SIGNATURE;
  post = async (body) => lands(body);
  posts = [];
  signed = [];
  storedAtSign = 0;
  shared.ensure.mockResolvedValue(undefined);
  chainExpiry = BigInt(NOW / 1000 + MAX_EXPIRY);
  chainDown = false;
  seat = "none";
  shared.reader.request.mockImplementation(async ({ method, params }: { method: string; params?: unknown[] }) => {
    if (method === "eth_getCode") return code;
    if (method === "eth_call") {
      const [{ to, data }] = params as [{ to: string; data: Hex }];
      if (chainDown) throw new Error("unreadable");
      if (to === VAULT) return encodeFunctionResult({ abi: playerVaultAbi, functionName: "sessionKeyOf", result: [chainKey, chainExpiry] });
      expect(decodeFunctionData({ abi: handLedgerAbi, data }).functionName).toBe("seatOfOwner");
      if (seat === "unreadable") throw new Error("unreadable");
      return encodeFunctionResult({ abi: handLedgerAbi, functionName: "seatOfOwner", result: [seat === "seated", 0] });
    }
    throw new Error(`unexpected ${method}`);
  });
  vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
  vi.mocked(apiRequest).mockImplementation(async (path, options) => {
    if (path === "/api/faucet") return { data: view, meta: undefined } as never;
    if (path === "/api/table/config")
      return { data: { chainId: configChain, contracts: { playerVault: VAULT, handLedger: OTHER_VAULT, complianceRegistry: OTHER_VAULT }, tables: [{ table: 1, rules: {} }],wsUrl: "ws://x", explorerUrl: null }, meta: undefined } as never;
    if (path === "/api/faucet/claim") {
      posts.push(options?.body);
      return { data: await post(options?.body), meta: undefined } as never;
    }
    throw new Error(`unexpected ${path}`);
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe("the claim that needs one signature", () => {
  it("offers Get free chips and says that it costs no fee", async () => {
    await show();
    expect(direct()).toBeTruthy();
    expect(screen.getByText(SIGN_LINE)).toBeTruthy();
    expect(plain()).toBeNull();
  });

  const storedKey = (): string | null => {
    const stored = loadSessionKey(localStorage, OWNER, 2017, VAULT);
    return stored === null ? null : privateKeyToAccount(stored).address.toLowerCase();
  };

  it("offers the claim again and keeps the key when a copied signature set it and the deposit never landed", async () => {
    post = async (body) => {
      chainKey = (body as { authorization: { key: Address } }).authorization.key;
      throw new ApiError("NETWORK", "lost", 0);
    };
    await show();
    await press();
    expect(direct()).toBeNull();
    await settle(25 * 60 * 1000);
    expect(direct()).toBeTruthy();
    expect(storedKey()).toBe(keyOfPost(0).toLowerCase());
    expect(pendingSlots()).toEqual([]);
  });

  it("keeps the key of a refused deposit that the chain names", async () => {
    post = async (body) => {
      chainKey = (body as { authorization: { key: Address } }).authorization.key;
      throw new ApiError("FAUCET_DIRECT_REFUSED", "refused", 409);
    };
    await show();
    await press();
    expect(storedKey()).toBe(keyOfPost(0).toLowerCase());
    expect(direct()).toBeTruthy();
    await settle(25 * 60 * 1000);
    expect(storedKey()).toBe(keyOfPost(0).toLowerCase());
  });

  it("keeps a refused claim pending while the chain cannot be read", async () => {
    post = async () => {
      chainDown = true;
      throw new ApiError("FAUCET_DIRECT_REFUSED", "refused", 409);
    };
    await show();
    await press();
    expect(pendingSlots()).toHaveLength(1);
    expect(direct()).toBeNull();
  });

  const holdKey = (secret: Hex): Address => {
    localStorage.setItem(sessionKeyStorageKey(OWNER, 2017, VAULT), secret);
    return privateKeyToAccount(secret).address;
  };
  const SECRET: Hex = `0x${"07".repeat(32)}`;

  it("signs for the key this browser already holds, so that nothing is replaced", async () => {
    chainKey = holdKey(SECRET);
    seat = "seated";
    await show();
    await press();
    expect(signed[0]!.data.message.key!.toLowerCase()).toBe(chainKey.toLowerCase());
    expect(Number(signed[0]!.data.message.expiry)).toBeGreaterThan(NOW / 1000);
    expect(pendingSlots()).toEqual([]);
    expect(storedKey()).toBe(chainKey.toLowerCase());
  });

  it.each(["seated", "unreadable"] as const)("goes today's way when another browser's key is live and the seat is %s", async (where) => {
    chainKey = privateKeyToAccount(SECRET).address;
    seat = where;
    await show();
    await press();
    expect(signed).toEqual([]);
    expect(posts).toEqual([undefined]);
    expect(pendingSlots()).toEqual([]);
  });

  it.each([
    ["the account sits nowhere", () => undefined],
    ["the other key has expired", () => ((chainExpiry = BigInt(NOW / 1000 - 1)), (seat = "seated"))],
  ])("signs for a new key when %s", async (_why, arrange) => {
    chainKey = privateKeyToAccount(SECRET).address;
    arrange();
    await show();
    await press();
    expect(signed).toHaveLength(1);
    expect(signed[0]!.data.message.key).not.toBe(chainKey);
  });

  it.each([
    [MAX_EXPIRY, "7 days"],
    [3600, "1 day"],
  ])("says what the signed key may do, for as long as it lasts (%s s)", async (maxExpirySeconds, days) => {
    view = { ...OFFER, direct: { ...DIRECT, maxExpirySeconds } };
    await show();
    expect(screen.getByText(`Sign one message in your wallet. No fee. It lets this browser play your lobby balance for up to ${days}. It cannot withdraw it.`)).toBeTruthy();
  });

  it("stores the key before the signature, signs for the table's vault and sends only the key's address", async () => {
    await show();
    await press();
    expect(storedAtSign).toBe(1);
    const [{ owner, data }] = signed as [(typeof signed)[number]];
    expect(owner).toBe(OWNER);
    expect(data.primaryType).toBe("AuthorizeSessionKey");
    expect(data.domain).toMatchObject({ chainId: 2017, verifyingContract: VAULT });
    const now = NOW / 1000;
    expect(Number(data.message.deadline) - now).toBeGreaterThanOrEqual(899);
    expect(Number(data.message.deadline) - now).toBeLessThanOrEqual(901);
    expect(Number(data.message.expiry) - now).toBeLessThanOrEqual(MAX_EXPIRY - 299);
    expect(Number(data.message.expiry) - now).toBeGreaterThan(MAX_EXPIRY - 400);
    expect(BigInt(data.message.nonce!)).toBeGreaterThan(1n << 128n);
    const body = posts[0] as { authorization: Record<string, string> };
    expect({ ...body.authorization, key: body.authorization.key!.toLowerCase() }).toEqual({ key: data.message.key!.toLowerCase(),expiry: data.message.expiry, nonce: data.message.nonce, deadline: data.message.deadline, signature: SIGNATURE });
    // The chain shows the signed key, so the candidate is the session key by now.
    const secret = loadSessionKey(localStorage, OWNER, 2017, VAULT)!;
    expect(accountOf(secret)).toBe(body.authorization.key);
    expect(JSON.stringify(posts)).not.toContain(secret.slice(2));
    expect(claimed).toHaveBeenCalledOnce();
    expect(status()).toBe("Your chips are in your lobby balance.");
  });

  it("makes the candidate the session key once the chain shows it", async () => {
    post = async (body) => {
      chainKey = (body as { authorization: { key: Address } }).authorization.key;
      return CLAIM;
    };
    await show();
    await press();
    const stored = loadSessionKey(localStorage, OWNER, 2017, VAULT);
    expect(stored && privateKeyToAccount(stored).address).toBe(chainKey);
    expect(pendingSlots()).toEqual([]);
  });

  it.each([
    ["the claim names another vault than the table's", () => (view = { ...OFFER, direct: { ...DIRECT, vault: OTHER_VAULT } })],
    ["the table is on a chain this site does not know", () => (configChain = 999)],
    ["the account is a smart-contract wallet", () => (code = "0x6001600055")],
    ["the server offers no direct claim", () => (view = { ...OFFER, direct: undefined })],
  ])("keeps today's claim when %s", async (_why, arrange) => {
    arrange();
    await show();
    expect(direct()).toBeNull();
    expect(screen.queryByText(/Sign one message/)).toBeNull();
    fireEvent.click(plain()!);
    await settle();
    expect(signed).toEqual([]);
    expect(posts).toEqual([undefined]);
  });

  it("takes an account with a delegation (EIP-7702) as an ordinary wallet", async () => {
    code = `0xef0100${"33".repeat(20)}`;
    await show();
    expect(direct()).toBeTruthy();
  });

  it("claims nothing when the signature is refused", async () => {
    sign = async () => Promise.reject(Object.assign(new Error("no"), { code: 4001 }));
    await show();
    await press();
    expect(posts).toEqual([]);
    expect(pendingSlots()).toEqual([]);
    expect(status()).toBe("You declined in your wallet. Nothing was sent.");
    expect(direct()).toBeTruthy();
  });

  it.each([4200, -32601])("goes today's way when the wallet cannot sign typed data (%s)", async (number) => {
    sign = async () => Promise.reject(Object.assign(new Error("unsupported"), { code: number }));
    await show();
    await press();
    expect(posts).toEqual([undefined]);
    expect(pendingSlots()).toEqual([]);
  });

  it("goes today's way for a signature in another form", async () => {
    sign = async () => `0x${"11".repeat(100)}`;
    await show();
    await press();
    expect(posts).toEqual([undefined]);
  });

  it("offers to sign again, with a new nonce and key, when the chain refused the deposit", async () => {
    post = async () => Promise.reject(new ApiError("FAUCET_DIRECT_REFUSED", "The chain refused the deposit and no test TEL moved. Please sign a new request and try again.", 409));
    await show();
    await press();
    expect(status()).toMatch(/sign a new request/);
    expect(pendingSlots()).toEqual([]);
    await press();
    expect(signed).toHaveLength(2);
    expect(signed[0]!.data.message.nonce).not.toBe(signed[1]!.data.message.nonce);
    expect(keyOfPost(0)).not.toBe(keyOfPost(1));
  });

  it("reads the faucet again and goes today's way when the direct claim was switched off", async () => {
    post = async (body) => {
      if (body === undefined) return CLAIM;
      view = { ...OFFER, direct: undefined };
      throw new ApiError("FAUCET_DIRECT_OFF", "off", 409);
    };
    await show();
    await press();
    expect(posts).toHaveLength(2);
    expect(posts[1]).toBeUndefined();
    expect(pendingSlots()).toEqual([]);
    expect(claimed).toHaveBeenCalledOnce();
  });

  it("says in plain words that the clock may be wrong", async () => {
    post = async () => Promise.reject(new ApiError("FAUCET_AUTHORIZATION_INVALID", "The signature's deadline must lie within the next hour.", 400));
    await show();
    await press();
    expect(status()).toBe("The server did not accept your signature. Check that your device's date and time are right, then try again.");
    expect(pendingSlots()).toEqual([]);
    expect(direct()).toBeTruthy();
  });

  it.each([
    ["the answer is lost", new ApiError("NETWORK", "Could not reach the server.", 0)],
    ["the transfer is pending", new ApiError("FAUCET_PENDING", "on its way", 409)],
  ])("keeps the key and watches when %s, also after a reload and when it is slow", async (_why, error) => {
    post = async () => Promise.reject(error);
    await show();
    await press();
    const slots = pendingSlots();
    expect(slots).toHaveLength(1);
    expect(direct()).toBeNull();
    expect(plain()).toBeNull();
    expect(status()).toMatch(/on their way/);
    cleanup();
    await show();
    expect(direct()).toBeNull();
    expect(status()).toMatch(/on their way/);
    await settle(3 * 60 * 1000);
    expect(status()).toBe("Still on its way. This page keeps checking.");
    expect(direct()).toBeNull();
    expect(pendingSlots()).toEqual(slots);
    expect(posts).toHaveLength(1);
    lands(posts[0]);
    view = { ...OFFER, claim: CLAIM };
    await settle(31_000);
    expect(pendingSlots()).toEqual([]);
    expect(localStorage.getItem(sessionKeyStorageKey(OWNER, 2017, VAULT))).not.toBeNull();
    expect(claimed).toHaveBeenCalled();
    expect(status()).toBe("Your chips are in your lobby balance.");
  });

  it.each([
    ["answers the press with it", async () => CLAIM],
    ["shows it after a lost answer", async () => Promise.reject(new ApiError("NETWORK", "lost", 0))],
  ])("does not say the chips are in the lobby balance when the server %s: an earlier plain claim", async (_how, answer) => {
    // The chain names this browser's key from before, so the key alone proves nothing.
    chainKey = holdKey(SECRET);
    post = answer;
    await show();
    await press();
    view = { ...OFFER, claim: CLAIM };
    await settle(31_000);
    expect(status()).not.toContain("lobby balance");
    expect(claimed).toHaveBeenCalled();
  });

  it("offers the claim again once the signature has run out and the chain never showed the key", async () => {
    post = async () => Promise.reject(new ApiError("NETWORK", "lost", 0));
    await show();
    await press();
    await settle(19 * 60 * 1000);
    expect(direct()).toBeNull();
    await settle(2 * 60 * 1000);
    expect(direct()).toBeTruthy();
    expect(pendingSlots()).toEqual([]);
    expect(status()).toBe("Your chips did not arrive. Please try again.");
  });

  it("points to the wallet app when the signature request is not answered", async () => {
    sign = () => new Promise(() => undefined);
    await show();
    await press();
    const waiting = screen.getByRole<HTMLButtonElement>("button", { name: "Waiting for your wallet…" });
    expect(waiting.disabled).toBe(true);
    expect(screen.queryByText(SILENT_LINE)).toBeNull();
    await settle(8_000);
    expect(screen.getByText(SILENT_LINE)).toBeTruthy();
  });
});

describe("the words around the one-signature claim", () => {
  const me: MyAccount = { address: OWNER, profile: { bot: false, username: "bob", country: "US", memberSince: "2026-12-01T00:00:00.000Z", showOnLeaderboards: true } };
  const tables = [lobbyTable(1, 0)];
  const text = (): string => document.body.textContent ?? "";
  const places = [
    ["the common questions", () => <HelpView initialTables={tables} me={null} chainId={2017} />],
    ["the lobby's money panel", () => (
      <OnboardingScope chainId={2017} me={me} tables={tables}>
        <MoneyPanel balances={null} lost={false} username="bob" tables={tables} tablesLost={false} cashierTable={1} />
      </OnboardingScope>
    )],
    ["/about", () => <DirectNote />],
  ] as const;

  it.each(places)("%s say one message and no fee only where the server takes it", async (_name, place) => {
    render(place());
    await settle();
    expect(text()).toMatch(/sign one message[^.]*no fee/i);
    cleanup();
    view = { ...OFFER, direct: undefined };
    render(place());
    await settle();
    expect(text()).not.toMatch(/no fee|one message/i);
  });

  it("say in the common questions what the signed key may do", async () => {
    render(<HelpView initialTables={tables} me={null} chainId={2017} />);
    await settle();
    expect(text()).toContain("It lets this browser play your lobby balance for up to 7 days. It cannot withdraw it.");
  });

  it("lead straight from the claim to a free seat", async () => {
    render(<GetStarted chainId={2017} me={me} tables={tables} pickHref="#tables" signInHere />);
    await settle();
    expect(text()).toContain("This site puts them in your lobby balance. You do not need a faucet.");
    await press();
    expect(within(screen.getByTestId("step-play")).getByText("Pick a free seat.")).toBeTruthy();
  });
});
