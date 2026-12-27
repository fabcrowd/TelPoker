import { metaMaskDeepLink, WalletRequestPendingError } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../lib/api";
import { leavePage } from "../lib/leavePage";
import { withSignInMarker } from "../lib/signIn";
import { resolveWallet, type Eip1193Provider } from "../lib/wallet";
import { LoginButton } from "./LoginButton";

// `vi.resetAllMocks` clears what a `vi.fn` does, not the calls' home: the object stays the same one.
const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("../lib/leavePage", () => ({ leavePage: vi.fn() }));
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

const PHONE_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148";
const agent = (value: string): void => void vi.spyOn(navigator, "userAgent", "get").mockReturnValue(value);

describe("LoginButton after the signature", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  it.each([
    ["/login?next=%2Ftable%2F3", { username: "bob" }, "/table/3"],
    ["/login?next=%2Ftable%2F3", null, "/welcome?next=%2Ftable%2F3"],
    ["/login?next=%2F%2Fevil.example", { username: "bob" }, "/"],
    ["/login?next=https%3A%2F%2Fevil.example", { username: "bob" }, "/"],
    ["/login", { username: "bob" }, "/"],
    ["/login", null, "/welcome"],
  ])("from %s with profile %j goes to %s", async (address, profile, to) => {
    window.history.replaceState(null, "", address);
    vi.mocked(apiRequest).mockImplementation(async (path) => ({ data: path === "/api/auth/challenge" ? { message: "sign me" } : { profile }, meta: undefined }) as never);
    await press();
    expect(router.replace).toHaveBeenCalledWith(to);
  });
});

describe("LoginButton without a wallet, on a phone", () => {
  beforeEach(() => {
    agent(PHONE_AGENT);
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
  });
  afterEach(() => vi.restoreAllMocks());

  const marked = (): string => metaMaskDeepLink(withSignInMarker(window.location.href));

  it("is a real link to this page in MetaMask, so the tap itself switches the app", async () => {
    render(<LoginButton chainId={null} />);
    await later(10);
    expect(button().tagName).toBe("A");
    expect(button().getAttribute("href")).toBe(marked());
    expect(button().textContent).toBe("Sign in with your wallet");
    fireEvent.click(button());
    await later(10);
    expect(leavePage).not.toHaveBeenCalled();
    expect(screen.getByText("Opening MetaMask…")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nothing happened? Open MetaMask" }).getAttribute("href")).toBe(marked());
  });

  const inject = (): (() => void) => {
    const page = window as unknown as { ethereum?: Eip1193Provider };
    page.ethereum = provider;
    return () => void delete page.ethereum;
  };
  const announce = (): (() => void) => {
    const answer = (): void => void window.dispatchEvent(new Event("eip6963:announceProvider"));
    window.addEventListener("eip6963:requestProvider", answer);
    return () => window.removeEventListener("eip6963:requestProvider", answer);
  };

  it.each([
    ["in window.ethereum", inject],
    ["that only announces itself", announce],
  ])("signs in on a tap when a wallet %s came too late to change the link", async (_name, arrive) => {
    render(<LoginButton chainId={null} />);
    await later(4_000);
    const leave = arrive();
    vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
    // False: the tap's own navigation was stopped.
    expect(fireEvent.click(button())).toBe(false);
    await later(1_000);
    expect(asked.filter((m) => m === "personal_sign")).toHaveLength(1);
    expect(leavePage).not.toHaveBeenCalled();
    leave();
  });

  it("is a button again when a wallet arrives late", async () => {
    render(<LoginButton chainId={null} />);
    await later(1_000);
    vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
    await act(async () => void window.dispatchEvent(new Event("ethereum#initialized")));
    await later(10);
    expect(button().tagName).toBe("BUTTON");
  });

  it("goes to this page in MetaMask, marked, and says so with a link and an install link", async () => {
    // Pressed before the search for wallets has ended, so it is still the ordinary button.
    vi.mocked(resolveWallet).mockReturnValueOnce(never());
    await press();
    const link = "https://metamask.app.link/dapp/localhost:3000/?signin=metamask";
    expect(leavePage).toHaveBeenCalledExactlyOnceWith(link);
    expect(screen.getByText("Opening MetaMask…")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nothing happened? Open MetaMask" }).getAttribute("href")).toBe(link);
    expect(screen.getByRole("link", { name: "Get MetaMask" }).getAttribute("href")).toBe("https://metamask.io/download/");
    expect(screen.queryByTestId("login-error")).toBeNull();
    expect(button().disabled).toBe(false);
  });
});

describe("LoginButton with a wallet, on a phone", () => {
  beforeEach(() => agent(PHONE_AGENT));
  afterEach(() => vi.restoreAllMocks());

  it("asks the wallet in the page: a button, no link, no navigation", async () => {
    render(<LoginButton chainId={null} />);
    await later(10);
    expect(button().tagName).toBe("BUTTON");
    fireEvent.click(button());
    await later(10);
    expect(asked.filter((m) => m === "personal_sign")).toHaveLength(1);
    expect(screen.queryByRole("link")).toBeNull();
    expect(leavePage).not.toHaveBeenCalled();
  });
});

describe("LoginButton without a wallet, on a desktop", () => {
  it("opens the MetaMask download page in a new tab and says to reload", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    await press();
    expect(open).toHaveBeenCalledExactlyOnceWith("https://metamask.io/download/", "_blank", "noopener,noreferrer");
    expect(screen.getByRole("status").textContent).toContain("Install a wallet such as MetaMask or the Telcoin wallet, then reload this page.");
    expect(screen.getByRole("link", { name: "Open the MetaMask download page" }).getAttribute("href")).toBe("https://metamask.io/download/");
    expect(leavePage).not.toHaveBeenCalled();
    expect(button().disabled).toBe(false);
    expect(screen.queryByRole("link", { name: "Open this site in MetaMask" })).toBeNull();
    open.mockRestore();
  });

  it("also links into MetaMask on a touch device that does not look like a phone or tablet", async () => {
    // An Android tablet that asks for the desktop site.
    agent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36");
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    await press();
    expect(screen.getByRole("link", { name: "Open this site in MetaMask" }).getAttribute("href")).toBe(metaMaskDeepLink(withSignInMarker(window.location.href)));
    Reflect.deleteProperty(navigator, "maxTouchPoints");
    expect(open).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});

describe("LoginButton opened from the MetaMask link", () => {
  beforeEach(() => window.history.replaceState(null, "", "/login?signin=metamask"));
  afterEach(() => window.history.replaceState(null, "", "/"));

  async function open(signedIn = false): Promise<void> {
    render(
      <StrictMode>
        <LoginButton chainId={null} signedIn={signedIn} />
      </StrictMode>,
    );
    await later(10);
  }

  it("signs in without a press, once", async () => {
    await open();
    expect(asked.filter((m) => m === "personal_sign")).toHaveLength(1);
    expect(window.location.search).toBe("");
  });

  it("signs in once when pressed before the search for wallets has ended", async () => {
    render(<LoginButton chainId={null} />);
    fireEvent.click(button());
    await later(1_000);
    expect(asked.filter((m) => m === "personal_sign")).toHaveLength(1);
  });

  it("is an ordinary button with the error after a refusal", async () => {
    answers["personal_sign"] = () => Promise.reject({ code: 4001 });
    await open();
    await later(60_000);
    expect(asked.filter((m) => m === "personal_sign")).toHaveLength(1);
    expect(screen.getByTestId("login-error").textContent).toBe("You declined the request in your wallet. Nothing was signed.");
    expect(button().disabled).toBe(false);
  });

  it("asks nothing when the person is signed in", async () => {
    await open(true);
    expect(asked).toEqual([]);
  });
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
