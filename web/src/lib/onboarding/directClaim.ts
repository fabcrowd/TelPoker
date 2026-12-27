// The claim that pays straight into the lobby balance (PLAN 3.12 "New-player path"): the player signs one message that names
// a session key, and the server sends the deposit. The private key is made and kept in this browser; only its address leaves.
import {
  authorizeSessionKeyTypedData,
  ensureTelcoinNetwork,
  hasContractSignatureForm,
  parseWeiString,
  pokerDomain,
  type FaucetClaimView,
  type FaucetDirectView,
  type TableServiceConfig,
  type TelcoinNetwork,
} from "@telcoinpoker/shared";
import { bytesToHex, getTypesForEIP712Domain, isAddress, serializeTypedData, zeroAddress, type Address, type EIP1193Provider, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ApiError, apiRequest } from "../api";
import { seatOfOwner, sessionKeyOf, walletChainId, type ChainContext } from "../table/chain";
import { chooseReader, networkForChain, publicHasContracts } from "../table/readClient";
import { parseTableConfig } from "../table/rememberedConfig";
import { createSessionKey, discardPendingKey, finishCandidate, promotePendingKey, refreshStoredKey, SESSION_KEY_TTL_SECONDS } from "../table/sessionKey";
import { isUserRejection, resolveWallet, walletErrorText, withPermittedAccount, type Eip1193Provider } from "../wallet";
import { isRequestPending, WALLET_PENDING_TEXT } from "../walletWait";

const DEADLINE_SECONDS = 15 * 60;
/** How far under the server's longest expiry the key's stays, so that clocks which differ do not fail it. */
const EXPIRY_MARGIN_SECONDS = 5 * 60;
/** After the deadline no deposit with this signature can be mined; this much later the page stops waiting for one. */
const GIVE_UP_AFTER_SECONDS = 5 * 60;
const ANSWER_WAIT_MS = 4000;

export const DIRECT_DECLINED = "You declined in your wallet. Nothing was sent.";
export const DIRECT_CLOCK = "The server did not accept your signature. Check that your device's date and time are right, then try again.";
export const DIRECT_NOT_ARRIVED = "Your chips did not arrive. Please try again.";

const UNSUPPORTED = new Set([4200, -32601]);

export interface DirectTarget {
  owner: Address;
  provider: Eip1193Provider;
  config: TableServiceConfig;
  network: TelcoinNetwork;
}

/** A signed request the server may still carry out, kept so that a reload goes on watching it. It holds no secret. */
export interface SentClaim {
  chainId: number;
  vault: Address;
  key: Address;
  /** Unix seconds. */
  deadline: number;
  /** The signed key's expiry, unix seconds: with the key it tells this signature from an earlier authorization. */
  expiry: number;
}

export type DirectOutcome =
  /** `inLobby` when the chain shows the signed key and expiry: the server may answer with an earlier plain claim. */
  | { kind: "done"; claim: FaucetClaimView; inLobby: boolean }
  /** Sent, or perhaps sent: the key stays and the chain decides. */
  | { kind: "pending"; sent: SentClaim }
  /** This wallet or server cannot do it: claim today's way. */
  | { kind: "today" }
  | { kind: "stopped"; text: string }
  /** The server refused the request before it sent anything. */
  | { kind: "refused"; error: unknown };

const storageKey = (owner: string): string => `tp-direct-claim:${owner.toLowerCase()}`;

export function loadSentClaim(owner: string): SentClaim | null {
  try {
    const kept = JSON.parse(localStorage.getItem(storageKey(owner)) ?? "null") as Partial<SentClaim> | null;
    const valid = kept !== null && Number.isSafeInteger(kept.chainId) && typeof kept.vault === "string" && isAddress(kept.vault) && typeof kept.key === "string" && isAddress(kept.key) && Number.isFinite(kept.deadline);
    return valid ? (kept as SentClaim) : null;
  } catch {
    return null;
  }
}

function forgetSentClaim(owner: string): void {
  localStorage.removeItem(storageKey(owner));
}

async function within<T>(answer: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => void (timer = setTimeout(() => done(null), ANSWER_WAIT_MS)));
  try {
    return await Promise.race([answer.catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function tableConfig(): Promise<TableServiceConfig | null> {
  const answer = await within(apiRequest<TableServiceConfig>("/api/table/config"));
  return answer === null ? null : parseTableConfig(answer.data);
}

/** Reads of the table's chain: the public endpoint, or the wallet on a local fork. */
async function chainOf(provider: Eip1193Provider, config: TableServiceConfig): Promise<ChainContext> {
  const onChain = (await within(walletChainId(provider))) === config.chainId;
  const reader = chooseReader(provider, onChain, config.chainId, await publicHasContracts(config)) ?? provider;
  return { provider, reader, config };
}

/** An account without code, or with an EIP-7702 delegation, signs as an ordinary wallet does. A contract's signature the server refuses. */
async function signsAsWallet(chain: ChainContext, owner: Address): Promise<boolean> {
  const code = await within(chain.reader.request({ method: "eth_getCode", params: [owner, "latest"] }));
  return typeof code === "string" && (code === "0x" || code.toLowerCase().startsWith("0xef0100"));
}

/**
 * The server's offer to pay into the lobby balance, kept only where this page can take it: the vault is the one the table's
 * config names, on a chain the site knows, and a signed-in account signs as an ordinary wallet. Anything else is today's claim.
 */
export async function usableFaucet(view: FaucetDirectView, owner: string | null): Promise<{ view: FaucetDirectView; target: DirectTarget | null }> {
  if (view.direct === undefined) return { view, target: null };
  const { direct, ...today } = view;
  const no = { view: today, target: null };
  if (!Number.isSafeInteger(direct.maxExpirySeconds) || direct.maxExpirySeconds <= EXPIRY_MARGIN_SECONDS) return no;
  const config = await tableConfig();
  const network = config === null ? null : networkForChain(config.chainId);
  if (config === null || network === null || String(direct.vault).toLowerCase() !== config.contracts.playerVault.toLowerCase()) return no;
  if (owner === null) return { view, target: null };
  const { provider } = await resolveWallet();
  if (provider === null || !(await signsAsWallet(await chainOf(provider, config), owner as Address))) return no;
  return { view, target: { owner: owner as Address, provider, config, network } };
}

const keySeconds = (maxExpirySeconds: number): number => Math.min(SESSION_KEY_TTL_SECONDS, maxExpirySeconds - EXPIRY_MARGIN_SECONDS);

/** What the signed key may do: PlayerVault and HandLedger let it buy in, act and leave, and only the owner can withdraw. */
export function signedKeyWords(maxExpirySeconds: number): string {
  const days = Math.ceil(keySeconds(maxExpirySeconds) / (24 * 60 * 60));
  return `It lets this browser play your lobby balance for up to ${days} ${days === 1 ? "day" : "days"}. It cannot withdraw it.`;
}

/** Whether the account holds a seat on the chain. A seat that cannot be read counts as held. */
async function seatedSomewhere(chain: ChainContext, owner: Address): Promise<boolean> {
  const seats = await Promise.all(chain.config.tables.map(({ table }) => within(seatOfOwner(chain, table, owner).then((seat) => ({ seat })))));
  return seats.some((read) => read === null || read.seat !== null);
}

/**
 * The private key to sign for. The browser's own where the chain names it, so that nothing is replaced. Else a new one, unless
 * that would take the key from a player who may be seated with it: then null, and the claim goes today's way. A new key is
 * stored before the signature is asked for, so that no key the chain learns of can be lost.
 */
async function keyToSign({ owner, provider, config }: DirectTarget): Promise<Hex | null> {
  const chain = await chainOf(provider, config);
  const onChain = await within(sessionKeyOf(chain, owner));
  if (onChain === null) return null;
  const vault = config.contracts.playerVault;
  const stored = refreshStoredKey(localStorage, owner, config.chainId, vault, onChain.key);
  if (stored !== null && privateKeyToAccount(stored).address.toLowerCase() === onChain.key.toLowerCase()) return stored;
  const live = onChain.key !== zeroAddress && onChain.expiry > BigInt(Math.floor(Date.now() / 1000));
  if (live && (await seatedSomewhere(chain, owner))) return null;
  return createSessionKey(localStorage, owner, config.chainId, vault);
}

const randomNonce = (): bigint => BigInt(bytesToHex(crypto.getRandomValues(new Uint8Array(32))));

function walletFailure(cause: unknown, networkName: string): DirectOutcome {
  if (isUserRejection(cause) || (cause as { name?: string } | null)?.name === "UserRejectedError") return { kind: "stopped", text: DIRECT_DECLINED };
  if (isRequestPending(cause)) return { kind: "stopped", text: WALLET_PENDING_TEXT };
  if (UNSUPPORTED.has((cause as { code?: number } | null)?.code ?? 0)) return { kind: "today" };
  return { kind: "stopped", text: walletErrorText(cause, `Your wallet could not sign on ${networkName}. Nothing was sent.`) };
}

/** Puts the wallet on the table's chain and asks it for the one signature. The claim itself is sent with `sendDirect`. */
export async function claimDirect(target: DirectTarget, maxExpirySeconds: number, onSigned: () => void): Promise<DirectOutcome> {
  const { owner, provider, config, network } = target;
  const vault = config.contracts.playerVault;
  try {
    await ensureTelcoinNetwork(provider as EIP1193Provider, network);
  } catch (cause) {
    return walletFailure(cause, network.chainName);
  }
  const secret = await keyToSign(target);
  if (secret === null) return { kind: "today" };
  const key = privateKeyToAccount(secret).address;
  const discard = (): void => discardPendingKey(localStorage, owner, config.chainId, vault, key);
  const now = Math.floor(Date.now() / 1000);
  const expiry = BigInt(now + keySeconds(maxExpirySeconds));
  const [nonce, deadline] = [randomNonce(), now + DEADLINE_SECONDS];
  const typed = authorizeSessionKeyTypedData(pokerDomain(config.chainId, vault), { owner, key, expiry, nonce, deadline: BigInt(deadline) });
  let signature: Hex;
  try {
    // A wallet is told the domain's own type too; without it viem leaves the domain out.
    const types = { EIP712Domain: getTypesForEIP712Domain({ domain: typed.domain }), ...typed.types };
    const request = serializeTypedData({ ...typed, types } as unknown as Parameters<typeof serializeTypedData>[0]);
    signature = await withPermittedAccount(provider, owner, async () => (await provider.request({ method: "eth_signTypedData_v4", params: [owner, request] })) as Hex);
  } catch (cause) {
    discard();
    return walletFailure(cause, network.chainName);
  }
  onSigned();
  if (!hasContractSignatureForm(signature)) {
    discard();
    return { kind: "today" };
  }
  const sent: SentClaim = { chainId: config.chainId, vault, key, deadline, expiry: Number(expiry) };
  // Written before the request leaves: a reload while it is open must go on watching.
  localStorage.setItem(storageKey(owner), JSON.stringify(sent));
  try {
    const authorization = { key, expiry: expiry.toString(), nonce: nonce.toString(), deadline: String(deadline), signature };
    const { data } = await apiRequest<FaucetClaimView>("/api/faucet/claim", { method: "POST", body: { authorization } });
    parseWeiString(data.amountWei);
    const inLobby = await finishDirect(target, sent, secret);
    return { kind: "done", claim: data, inLobby };
  } catch (error) {
    // A lost or unreadable answer says nothing about what the server did.
    if (!(error instanceof ApiError) || error.code === "FAUCET_PENDING" || error.code === "NETWORK" || error.code === "INTERNAL") return { kind: "pending", sent };
    // The signature has left this browser and anyone may have used it: the chain is asked before the key is let go.
    const landed = await chainHasKey(owner, sent).catch(() => null);
    if (landed === null) return { kind: "pending", sent };
    if (!landed) discard();
    forgetSentClaim(owner);
    if (error.code === "FAUCET_DIRECT_OFF") return { kind: "today" };
    if (error.code === "FAUCET_AUTHORIZATION_INVALID") return { kind: "stopped", text: DIRECT_CLOCK };
    return { kind: "refused", error };
  }
}

const signedExpiry = (sent: SentClaim, onChain: { expiry: bigint }): boolean => Number(onChain.expiry) === sent.expiry;

/** The server answered with a claim: the candidate is finished as after the wallet's own deposit. True when this signature is on the chain. */
async function finishDirect({ owner, provider, config }: DirectTarget, sent: SentClaim, secret: Hex): Promise<boolean> {
  const onChain = await within(sessionKeyOf(await chainOf(provider, config), owner));
  finishCandidate(localStorage, owner, sent.chainId, sent.vault, secret, "included", onChain?.key ?? null);
  forgetSentClaim(owner);
  return onChain !== null && onChain.key.toLowerCase() === sent.key.toLowerCase() && signedExpiry(sent, onChain);
}

/**
 * Whether the chain's session key is the one this claim signed for ("signed" when its expiry is the signed one too);
 * null when the chain cannot be read. Promotes the key when it is.
 */
export async function chainHasKey(owner: Address, sent: SentClaim): Promise<"signed" | "key" | false | null> {
  const config = await tableConfig();
  if (config === null || config.chainId !== sent.chainId) return null;
  const { provider } = await resolveWallet();
  const reader = provider === null ? null : await chainOf(provider, config);
  const onChain = reader === null ? null : await within(sessionKeyOf(reader, owner));
  if (onChain === null) return null;
  if (onChain.key.toLowerCase() !== sent.key.toLowerCase()) return false;
  promotePendingKey(localStorage, owner, sent.chainId, sent.vault, onChain.key);
  return signedExpiry(sent, onChain) ? "signed" : "key";
}

/** True once no deposit with this claim's signature can be mined any more. */
export const signatureRanOut = (sent: SentClaim, nowMs: number = Date.now()): boolean => nowMs / 1000 > sent.deadline + GIVE_UP_AFTER_SECONDS;

/** Ends the watch. A key the chain never showed is dropped with it. */
export function endSentClaim(owner: Address, sent: SentClaim, dropKey: boolean): void {
  if (dropKey) discardPendingKey(localStorage, owner, sent.chainId, sent.vault, sent.key);
  forgetSentClaim(owner);
}
