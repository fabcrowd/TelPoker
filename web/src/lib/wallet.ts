import { discoverWallets, type ChallengeResponse, type DiscoveredWallet, type MyAccount } from "@telcoinpoker/shared";
import { apiRequest } from "./api";
import { chooseProvider, WALLET_CHOICE_KEY } from "./table/pickProvider";
import { switchWalletToTable } from "./table/readClient";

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
  return { provider: chooseProvider(wallets, getInjectedProvider(), stored), wallets };
}

export function rememberWalletChoice(rdns: string, store: WalletChoiceStore = localStorage): void {
  store.setItem(WALLET_CHOICE_KEY, rdns);
}

export function isUserRejection(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === USER_REJECTED;
}

/**
 * One signature, no gas. The server builds the EIP-4361 message; we only sign it. With the tables' chain, the wallet is first asked to add or
 * switch to it. Signing in needs no network, so a wallet or a player that refuses the switch still gets the signature request.
 */
export async function signInWithWallet(provider: Eip1193Provider, chainId: number | null = null): Promise<MyAccount> {
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  const address = accounts[0];
  if (!address) throw new Error("Your wallet did not share an account.");
  if (chainId !== null) await switchWalletToTable(provider, chainId);

  const { data: challenge } = await apiRequest<ChallengeResponse>("/api/auth/challenge", {
    method: "POST",
    body: { address },
  });
  const signature = (await provider.request({
    method: "personal_sign",
    params: [challenge.message, address],
  })) as string;
  const { data: account } = await apiRequest<MyAccount>("/api/auth/verify", {
    method: "POST",
    body: { message: challenge.message, signature },
  });
  return account;
}
