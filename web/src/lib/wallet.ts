import { discoverWallets, type ChallengeResponse, type DiscoveredWallet, type MyAccount } from "@telcoinpoker/shared";
import { stringToHex } from "viem";
import { apiRequest } from "./api";
import { isRemoteProvider, restoreRemoteWallet } from "./remoteWallet";
import { chooseProvider, WALLET_CHOICE_KEY } from "./table/pickProvider";
import { switchWalletToTable } from "./table/readClient";
import { APP_TIMEOUT_TEXT, isAppTimeout, isConnectionError } from "./walletWait";

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export const NO_WALLET_MESSAGE = "Install a wallet such as MetaMask or the Telcoin wallet";
export const REJECTED_MESSAGE = "You declined the request in your wallet. Nothing was signed.";
const USER_REJECTED = 4001;

export function getInjectedProvider(): Eip1193Provider | null {
  const candidate = (globalThis as { ethereum?: Eip1193Provider }).ethereum;
  return candidate ?? null;
}

export interface WalletChoiceStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ResolvedWallet {
  provider: Eip1193Provider | null;
  /** Every wallet the browser announced (EIP-6963), for the picker. */
  wallets: DiscoveredWallet[];
}

/**
 * The wallet every page uses: the one the player chose, else MetaMask, else window.ethereum. With several wallet
 * extensions installed they fight over window.ethereum, so sign-in and the table must both come through here.
 */
export async function resolveWallet(
  win: Parameters<typeof discoverWallets>[0] = window as unknown as Parameters<typeof discoverWallets>[0],
  store: WalletChoiceStore | null = typeof localStorage === "undefined" ? null : localStorage,
): Promise<ResolvedWallet> {
  const wallets = await discoverWallets(win).catch(() => [] as DiscoveredWallet[]);
  const stored = store?.getItem(WALLET_CHOICE_KEY) ?? null;
  // With no wallet in the page, a phone may hold a connection to the MetaMask app from earlier.
  return { provider: chooseProvider(wallets, getInjectedProvider(), stored) ?? (await restoreRemoteWallet()), wallets };
}

export function rememberWalletChoice(rdns: string, store: WalletChoiceStore = localStorage): void {
  store.setItem(WALLET_CHOICE_KEY, rdns);
}

export function isUserRejection(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === USER_REJECTED;
}

const MAX_WALLET_REASON = 160;

/**
 * What to tell the player when a wallet call failed. MetaMask rejects with a plain `{ code, message }` object, not an `Error`, so its reason
 * must be read from the object: without it every refusal reads as the fallback and nobody can tell what the wallet objected to.
 */
export function walletErrorText(cause: unknown, fallback: string): string {
  if (isUserRejection(cause)) return REJECTED_MESSAGE;
  if (isAppTimeout(cause)) return APP_TIMEOUT_TEXT;
  // The connection library's own words ("RPCErr53: …") tell a player nothing.
  if (isConnectionError(cause)) return fallback;
  if (cause instanceof Error && cause.message) return cause.message;
  if (typeof cause !== "object" || cause === null) return fallback;
  const { code, message } = cause as { code?: unknown; message?: unknown };
  const suffix = typeof code === "number" ? ` (code ${code})` : "";
  if (typeof message !== "string" || message.trim() === "") return `${fallback}${suffix}`;
  return `Your wallet refused: ${message.trim().slice(0, MAX_WALLET_REASON)}${suffix}`;
}

const INVALID_PARAMS = -32602;
/** EIP-1193: this site is not allowed to use the account or the method. Nothing was signed or sent. */
const UNAUTHORIZED = 4100;
const UNPERMITTED_TEXT = /must provide an Ethereum address/i;
/** EIP-1193: the wallet is not connected to the requested chain. Nothing was sent. */
const CHAIN_DISCONNECTED = 4901;
const NO_ACCOUNT_MESSAGE = "Your wallet did not share an account.";
export const WRONG_NETWORK_MESSAGE = "Your wallet reconnected on another network, so nothing was sent. Switch your wallet back to the table's network and try again.";
export const APP_ACCOUNT_MESSAGE =
  "MetaMask did not allow this account for this site, so nothing was sent. In MetaMask, pick the account you signed in with for this site, then try again.";
export const UNPERMITTED_MESSAGE =
  "Your wallet has not allowed your account on this network for this site. In your wallet, open this site's connection settings, disconnect the site, then come back and try again.";
/** Shown when the wallet cannot revoke the site's permission, so the player has to disconnect it in the wallet. */
export const DISCONNECT_MANUAL_MESSAGE =
  "This wallet cannot disconnect the site by itself. In your wallet, open this site's connection settings and disconnect the site, then sign in with the account you want.";

/**
 * MetaMask mobile, 8.18 and later: a network the site added is permitted for the site with no account on it, and every signature and
 * transaction on that network is then refused with this error before the player sees a prompt, however often they retry
 * (MetaMask/metamask-mobile issue 40127). `eth_accounts` still lists the account, so the refusal is the only sign of it.
 */
export function isUnpermittedAccount(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return code === INVALID_PARAMS && typeof message === "string" && UNPERMITTED_TEXT.test(message);
}

/**
 * The wallet's own "not authorized" answer (EIP-1193 code 4100). Pressing the button again gets the same answer until the site is connected
 * afresh, so it is repaired the same way as `isUnpermittedAccount`.
 */
function isUnauthorized(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === UNAUTHORIZED;
}

/** True when one reconnection can make the same call succeed. */
function needsFreshPermission(error: unknown): boolean {
  return isUnpermittedAccount(error) || isUnauthorized(error);
}

/** Carries the wallet's own code, which says that nothing was signed or sent. */
export function unpermittedError(): Error {
  return Object.assign(new Error(UNPERMITTED_MESSAGE), { code: INVALID_PARAMS });
}

async function chainOf(provider: Eip1193Provider): Promise<string | null> {
  try {
    const chain = await provider.request({ method: "eth_chainId" });
    return typeof chain === "string" ? chain : null;
  } catch {
    return null;
  }
}

/** When each provider's reconnection began. */
const reconnecting = new WeakMap<Eip1193Provider, number>();
/** A connection prompt left unanswered for this long no longer counts: the site is then simply disconnected. */
export const RECONNECT_GRACE_MS = 2 * 60 * 1000;

/** True while `reconnectWallet` has the site disconnected. The wallet shares no account then, which is not the player changing account. */
export function isWalletReconnecting(provider: Eip1193Provider, now: number = Date.now()): boolean {
  const since = reconnecting.get(provider);
  return since !== undefined && now - since < RECONNECT_GRACE_MS;
}

/**
 * Connects the site to the wallet afresh, which is what repairs `isUnpermittedAccount`: the network exists in the wallet by now, so the new
 * connection permits the account on it. The player approves one connection prompt. A new connection starts on the wallet's own network, so
 * `restoreNetwork` puts the wallet back on the one it was on and answers whether it is there. Returns the accounts shared after it; a refusal by the player is thrown as it is.
 */
export async function reconnectWallet(provider: Eip1193Provider): Promise<{ accounts: string[]; restoreNetwork: () => Promise<boolean> }> {
  const chainBefore = await chainOf(provider);
  const permission = [{ eth_accounts: {} }];
  let accounts: string[];
  reconnecting.set(provider, Date.now());
  try {
    try {
      await provider.request({ method: "wallet_revokePermissions", params: permission });
    } catch (cause) {
      if (isUserRejection(cause)) throw cause;
      // A wallet that cannot revoke is asked for the permission again, which shows the same connection prompt.
      await provider.request({ method: "wallet_requestPermissions", params: permission });
    }
    accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  } finally {
    reconnecting.delete(provider);
  }
  const restoreNetwork = async (): Promise<boolean> => {
    if (chainBefore === null) return false;
    if ((await chainOf(provider)) === chainBefore) return true;
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainBefore }] });
    } catch {
      // The answer below says whether the wallet is back; a page that needs the network asks for it again.
    }
    return (await chainOf(provider)) === chainBefore;
  };
  return { accounts, restoreNetwork };
}

/**
 * Drops this site's permission to see the wallet's accounts, so the next sign-in can ask for a different account.
 * "unsupported" means the wallet has no revoke call: the site can still sign out, and the player disconnects in the wallet.
 * A refusal by the player is thrown as it is.
 */
export async function disconnectWallet(provider: Eip1193Provider): Promise<"revoked" | "unsupported"> {
  reconnecting.set(provider, Date.now());
  try {
    await provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] });
    return "revoked";
  } catch (cause) {
    if (isUserRejection(cause)) throw cause;
    return "unsupported";
  } finally {
    reconnecting.delete(provider);
  }
}

/**
 * Runs one wallet call that names the player's account. When the wallet refuses it because the account is not permitted on this network,
 * or because this site is not authorized for the account or the method (code 4100), the site is reconnected once and the call is made again
 * with the account shared after it. Any other error is thrown as it is.
 * `anyNetwork` is for a call that works on every network (a signature): it is retried on the network the new connection starts on, where
 * the account is certainly permitted, and the wallet is put back afterwards. Every other call is retried on the network it was made on.
 */
export async function withPermittedAccount<T>(
  provider: Eip1193Provider,
  account: string,
  call: (account: string) => Promise<T>,
  { anyNetwork = false }: { anyNetwork?: boolean } = {},
): Promise<T> {
  try {
    return await call(account);
  } catch (cause) {
    if (!needsFreshPermission(cause)) throw cause;
  }
  // Over the app connection a revocation ends the connection, a request still open in MetaMask included, so nothing is revoked there.
  if (isRemoteProvider(provider)) throw Object.assign(new Error(APP_ACCOUNT_MESSAGE), { code: INVALID_PARAMS });
  const { accounts, restoreNetwork } = await reconnectWallet(provider).catch((cause: unknown) => {
    // Nothing was signed or sent, and the error has to say so: a failure without a code reads as "may have been sent".
    throw isUserRejection(cause) ? cause : unpermittedError();
  });
  const again = Array.isArray(accounts) ? accounts[0] : undefined;
  if (!again) throw unpermittedError();
  // A transaction retried on another network would go to an address that means something else there, so it is not sent at all.
  if (!anyNetwork && !(await restoreNetwork())) throw Object.assign(new Error(WRONG_NETWORK_MESSAGE), { code: CHAIN_DISCONNECTED });
  try {
    return await call(again);
  } catch (cause) {
    throw needsFreshPermission(cause) ? unpermittedError() : cause;
  } finally {
    if (anyNetwork) await restoreNetwork();
  }
}

/**
 * One signature, no gas. The server builds the EIP-4361 message; we only sign it. With the tables' chain, the wallet is first asked to add or
 * switch to it. Signing in needs no network, so a wallet or a player that refuses the switch still gets the signature request.
 * `onWallet` says when the wallet is being waited for, as opposed to the server, so that the page can tell the player where to look.
 */
export async function signInWithWallet(provider: Eip1193Provider, chainId: number | null = null, onWallet: (waiting: boolean) => void = () => undefined): Promise<MyAccount> {
  onWallet(true);
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  const address = accounts[0];
  if (!address) throw new Error(NO_ACCOUNT_MESSAGE);
  if (chainId !== null) {
    onWallet(true);
    await switchWalletToTable(provider, chainId);
  }

  // Stays true through a refused signature, because the reconnection prompt that may follow is also the wallet's.
  onWallet(true);
  // The message names the account, so a second attempt, which may be for another account, starts from a new message.
  const signed = await withPermittedAccount(provider, address, async (signer) => {
    onWallet(false);
    const { data: challenge } = await apiRequest<ChallengeResponse>("/api/auth/challenge", {
      method: "POST",
      body: { address: signer },
    });
    onWallet(true);
    // `personal_sign` takes the message as hex-encoded UTF-8 bytes. Some wallets also take plain text, but not all, and the wallet libraries
    // send hex. The wallet still shows the text, and the server checks the signature against the text.
    const signature = (await provider.request({
      method: "personal_sign",
      params: [stringToHex(challenge.message), signer],
    })) as string;
    return { message: challenge.message, signature };
  }, { anyNetwork: true });
  onWallet(false);
  const { data: account } = await apiRequest<MyAccount>("/api/auth/verify", { method: "POST", body: signed });
  return account;
}
