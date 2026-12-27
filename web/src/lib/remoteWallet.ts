// A phone's ordinary browser has no wallet in the page. MetaMask Connect links it to the MetaMask app, so that the player stays in this
// browser. The library is loaded only there, and what it gives is a provider like an injected one.

import type { createEVMClient } from "@metamask/connect-evm";
import { leavePage } from "./leavePage";
import { isHandheld } from "./signIn";
import { networkForChain } from "./table/readClient";
import type { Eip1193Provider } from "./wallet";
import { anyOpenSend, isAppTimeout } from "./walletWait";

/** Says that this browser holds a connection to the MetaMask app. The library keeps the connection itself in IndexedDB, as "mmconnect". */
export const REMOTE_WALLET_KEY = "tp.remoteWallet";
export const REMOTE_LOAD_MESSAGE = "This browser could not set up the connection to MetaMask. Try again, or open this site in MetaMask.";

/** The chain the tables run on, as the page was told it. A reload restores a connection before that, so it is also in the mark. */
let configuredChain: number | null = null;

export function setRemoteChain(chainId: number | null): void {
  if (chainId !== null) configuredChain = chainId;
}

/** Null for a chain the site has no preset for: the library is then not used. */
function tableNetwork() {
  const chainId = configuredChain ?? (typeof localStorage === "undefined" ? 0 : Number(localStorage.getItem(REMOTE_WALLET_KEY)));
  return chainId ? networkForChain(chainId) : null;
}

const hexChain = (chainId: number) => `0x${chainId.toString(16)}` as const;

type Client = Awaited<ReturnType<typeof createEVMClient>>;
interface Remote {
  client: Client;
  provider: Eip1193Provider;
}

let loading: Promise<Remote> | null = null;
/** The accounts of a connection being replaced, until the new one is made or the player signs out. */
let heldAccounts: string[] | null = null;
const providers = new WeakSet<Eip1193Provider>();

/** A browser the library can open the app from, whether or not the table's chain is known yet. */
export function canReachWalletApp(): boolean {
  // An iPad asking for desktop sites reports as a Mac: the library takes it for a desktop and would not open the app.
  return isHandheld(navigator) && !/Macintosh/.test(navigator.userAgent);
}

export function remoteWalletUsable(): boolean {
  return canReachWalletApp() && tableNetwork() !== null;
}

/** True after an approval got no answer in time, until one does: the connection may be dead. */
let stalled = false;
export const walletStalled = (): boolean => stalled;

function setStalled(next: boolean): void {
  if (stalled === next) return;
  stalled = next;
  watchers.forEach((listener) => listener());
}

export function isRemoteProvider(provider: Eip1193Provider): boolean {
  return providers.has(provider);
}

const stored = (): boolean => typeof localStorage !== "undefined" && localStorage.getItem(REMOTE_WALLET_KEY) !== null;

// A phone may refuse to open an app for a script that waited first, as the library's does. So the link it made is also offered to tap,
// for as long as the request it belongs to is open. It is kept in memory only.

/** The requests the player answers in MetaMask. Reads are not among them: one that ends must not take a waiting link away. */
const APPROVALS = new Set(["eth_requestAccounts", "eth_sendTransaction", "personal_sign", "eth_signTypedData_v4", "wallet_switchEthereumChain", "wallet_addEthereumChain"]);
/** The library's request for a new connection is good for this long; the link that carries it is dead afterwards. */
const CONNECT_LINK_MS = 60_000;
const APP_LINK_HOSTS = ["metamask.app.link", "link.metamask.io"];

let appLink: string | null = null;
let expiry: ReturnType<typeof setTimeout> | undefined;
let approvals = 0;
const watchers = new Set<() => void>();

export const pendingAppLink = (): string | null => appLink;

export function watchAppLink(listener: () => void): () => void {
  watchers.add(listener);
  return () => void watchers.delete(listener);
}

function publish(link: string | null): void {
  clearTimeout(expiry);
  appLink = link;
  watchers.forEach((listener) => listener());
}

function isAppLink(link: string): boolean {
  try {
    const { protocol, hostname } = new URL(link);
    return protocol === "metamask:" || (protocol === "https:" && APP_LINK_HOSTS.includes(hostname));
  } catch {
    return false;
  }
}

/** Given to the library, which calls it in place of opening the app itself. */
function openAppLink(link: string): void {
  if (!isAppLink(link)) return;
  if (approvals > 0) {
    publish(link);
    if (new URL(link).searchParams.has("p")) expiry = setTimeout(() => publish(null), CONNECT_LINK_MS);
  }
  leavePage(link);
}

function providerFor(client: Client): Eip1193Provider {
  const inner = client.getProvider();
  const ask: Eip1193Provider["request"] = async (args) => {
    if (args.method === "eth_accounts" && heldAccounts !== null && client.accounts.length === 0) return heldAccounts;
    if (args.method !== "eth_requestAccounts") return inner.request(args);
    // Asked of the library itself, a first connection would be on Ethereum mainnet.
    const { chainId } = tableNetwork()!;
    if (client.accounts.length === 0) await client.connect({ chainIds: [hexChain(chainId)] });
    localStorage.setItem(REMOTE_WALLET_KEY, String(chainId));
    heldAccounts = null;
    return client.accounts;
  };
  const request: Eip1193Provider["request"] = async (args) => {
    if (!APPROVALS.has(args.method)) return ask(args);
    approvals += 1;
    try {
      const answer = await ask(args);
      setStalled(false);
      return answer;
    } catch (cause) {
      if (isAppTimeout(cause)) setStalled(true);
      throw cause;
    } finally {
      approvals -= 1;
      if (approvals === 0) publish(null);
    }
  };
  type Listen = typeof inner.on;
  const passed = new Map<unknown, unknown>();
  // While the connection is being replaced, its going empty is not the player leaving the account.
  const on = (event: Parameters<Listen>[0], listener: Parameters<Listen>[1]) => {
    if (event !== "accountsChanged") return inner.on(event, listener);
    const pass = ((accounts: unknown) => {
      if (heldAccounts !== null && Array.isArray(accounts) && accounts.length === 0) return;
      (listener as (value: unknown) => void)(accounts);
    }) as Parameters<Listen>[1];
    passed.set(listener, pass);
    return inner.on(event, pass);
  };
  const removeListener = (event: Parameters<Listen>[0], listener: Parameters<Listen>[1]) => inner.removeListener(event, (passed.get(listener) ?? listener) as Parameters<Listen>[1]);
  const provider = { request, on, removeListener };
  providers.add(provider);
  return provider;
}

async function create(): Promise<Remote> {
  const network = tableNetwork();
  if (network === null) throw new Error("No table network");
  const { createEVMClient } = await import("@metamask/connect-evm");
  const client = await createEVMClient({
    dapp: { name: "TelcoinPoker", url: window.location.origin },
    api: { supportedNetworks: { [hexChain(network.chainId)]: network.rpcUrls[0]! } },
    analytics: { enabled: false },
    // No dialog of the library's own: on a phone the app link does its work, and the dialog would need inline styles.
    ui: { headless: true },
    // The page must not take the connection for a wallet inside it.
    skipAutoAnnounce: true,
    mobile: { preferredOpenLink: openAppLink },
  });
  return { client, provider: providerFor(client) };
}

/** Loads the library ahead of the tap, so that the tap can open the app without waiting for a download. Sends nothing by itself. */
export function loadRemoteWallet(): Promise<Remote> {
  loading ??= create().catch((cause: unknown) => {
    loading = null;
    throw new Error(REMOTE_LOAD_MESSAGE, { cause });
  });
  return loading;
}

/** For a press: opens MetaMask to approve, unless this browser is connected already. A refusal is thrown as it is. */
export async function connectRemoteWallet(): Promise<Eip1193Provider> {
  const { provider } = await loadRemoteWallet();
  await provider.request({ method: "eth_requestAccounts" });
  return provider;
}

/** The connection made earlier, without a prompt, or null. */
export async function restoreRemoteWallet(): Promise<Eip1193Provider | null> {
  if (!remoteWalletUsable() || !stored()) return null;
  try {
    const { client, provider } = await loadRemoteWallet();
    return client.accounts.length > 0 ? provider : null;
  } catch {
    // The next press loads it again and says what failed.
    return null;
  }
}

/** For the player's own press: ends the connection that stopped answering and makes a new one. Not while a request may be approved. */
export async function reconnectRemoteWallet(): Promise<Eip1193Provider> {
  const { client, provider } = await loadRemoteWallet();
  if (anyOpenSend()) return provider;
  // Read before the mark goes: it holds the chain after a reload.
  setRemoteChain(tableNetwork()?.chainId ?? null);
  if (client.accounts.length > 0) heldAccounts = [...client.accounts];
  await end();
  return connectRemoteWallet();
}

/** For the page's own reasons to start afresh: a request that may still be approved keeps its connection. */
export async function dropRemoteWallet(): Promise<void> {
  if (!anyOpenSend()) await disconnectRemoteWallet();
}

/** Sign-out by the player. The lock on an open request stays, so signing in again finds it. */
export async function disconnectRemoteWallet(): Promise<void> {
  heldAccounts = null;
  await end();
}

async function end(): Promise<void> {
  if (!stored()) return;
  localStorage.removeItem(REMOTE_WALLET_KEY);
  try {
    await (await loadRemoteWallet()).client.disconnect();
  } catch {
    // Signing out of the site has happened already; MetaMask also lists the connection and can end it.
  }
}
