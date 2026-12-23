import { WalletRequestPendingError } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../lib/api";
import { resolveWallet, type Eip1193Provider } from "../lib/wallet";
import { LoginButton } from "./LoginButton";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../lib/api", async (original) => ({ ...(await original<object>()), apiRequest: vi.fn() }));
vi.mock("../lib/wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));

const ADDRESS = "0x00000000000000000000000000000000000000d4";
const SILENT = "No request on your screen? Open your wallet app and look for it there.";
const PENDING = "Your wallet already has a request open. Open your wallet app and answer it.";
const never = (): Promise<never> => new Promise(() => undefined);

/** What the wallet does for one method; every other method answers at once. */
let answers: Record<string, () => Promise<unknown>>;
let asked: string[];
const provider: Eip1193Provider = {
  request: ({ method }) => {
    asked.push(method);
    return answers[method]?.() ?? Promise.resolve(method === "eth_requestAccounts" ? [ADDRESS] : method === "personal_sign" ? "0xsigned" : null);
  },
};

const later = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = () => screen.getByTestId<HTMLButtonElement>("login-button");

async function press(): Promise<void> {
  render(<LoginButton chainId={null} />);
  fireEvent.click(button());
  await later(10);
}

beforeEach(() => {
  vi.useFakeTimers();
  answers = {};
  asked = [];
  vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
  vi.mocked(apiRequest).mockImplementation(async (path) => ({ data: path === "/api/auth/challenge" ? { message: "sign me" } : { profile: null }, meta: undefined }) as never);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("LoginButton with a wallet that does not answer", () => {
  it.each(["eth_requestAccounts", "personal_sign"])("points to the wallet app 8 seconds into %s, and asks only once", async (method) => {
    answers[method] = never;
    await press();
    await later(7_000);
    expect(screen.queryByText(SILENT)).toBeNull();
    await later(1_000);
    expect(screen.getByText(SILENT)).toBeTruthy();
    expect(button().disabled).toBe(true);
    fireEvent.click(button());
    await later(60_000);
    expect(asked.filter((m) => m === method)).toHaveLength(1);
  });

  it("takes the text away when the wallet answers", async () => {
    let answer: (value: unknown) => void = () => undefined;
    answers["personal_sign"] = () => new Promise((resolve) => (answer = resolve));
    await press();
    await later(8_000);
    expect(screen.getByText(SILENT)).toBeTruthy();
    await act(async () => answer("0xsigned"));
    await later(10);
    expect(screen.queryByText(SILENT)).toBeNull();
  });

  it("points to the wallet app when the reconnection prompt is the one left open", async () => {
    answers["personal_sign"] = () => Promise.reject({ code: -32602, message: "Invalid parameters: must provide an Ethereum address." });
    answers["wallet_revokePermissions"] = never;
    await press();
    await later(8_000);
    expect(screen.getByText(SILENT)).toBeTruthy();
  });

  it("does not blame the wallet for a slow server", async () => {
    vi.mocked(apiRequest).mockImplementation(never);
    await press();
    await later(60_000);
    expect(screen.queryByText(SILENT)).toBeNull();
  });
});

describe("LoginButton with a request already open in the wallet", () => {
  const raw = { code: -32002, message: "Request of type 'personal_sign' already pending." };

  it.each([
    ["eth_requestAccounts", raw],
    ["personal_sign", raw],
    ["personal_sign", new WalletRequestPendingError()],
  ])("says so when %s answers it, and leaves the button usable", async (method, error) => {
    answers[method] = () => Promise.reject(error);
    await press();
    expect(screen.getByTestId("login-error").textContent).toBe(PENDING);
    expect(button().disabled).toBe(false);
  });
});
