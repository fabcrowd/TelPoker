import { authorizeSessionKeyTypedData, pokerDomain } from "@telcoinpoker/shared";
import type { Abi, Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ADIRI } from "../network.js";
import { loadAllArtifacts } from "../table/artifacts.js";
import { lobbyOf, type ChainReader } from "../table/browser/chainView.js";
import { settleKeyDecision } from "../table/browser/onboard.js";
import type { Player } from "../table/browser/player.js";

/** How long the signed request may stay open and the key stays good, in seconds. */
const DEADLINE_SECONDS = 15 * 60;
const KEY_SECONDS = 24 * 60 * 60;

interface FaucetAnswer {
  data?: { amountWei?: string; direct?: { vault?: string; toWalletWei?: string } };
}

/**
 * A fresh visitor claims by one signature, as the page does it, and must end with chips in the lobby balance, the signed
 * session key on chain, the wallet part in the wallet and no transaction of its own. The key is put where the table page
 * looks for it, so that the visitor then plays with it. `api` is empty when the web app forwards the API itself.
 */
export async function claimBySignature(p: Player, keys: { wallet: Hex; session: Hex }, reader: ChainReader, api: string): Promise<string[]> {
  const { client, deployment } = reader;
  const { vault } = deployment;
  const account = privateKeyToAccount(keys.wallet);
  const key = privateKeyToAccount(keys.session).address;
  const call = (path: string, body?: unknown): Promise<{ status: number; text: string }> =>
    p.page.evaluate(
      async ({ url, send }) => {
        const response = await fetch(url, send === null ? { credentials: "include" } : { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: send });
        return { status: response.status, text: await response.text() };
      },
      { url: `${api}${path}`, send: body === undefined ? null : JSON.stringify(body) },
    );

  const offered = await call("/api/faucet");
  const { amountWei, direct } = (JSON.parse(offered.text) as FaucetAnswer).data ?? {};
  if (amountWei === undefined || direct?.toWalletWei === undefined || direct.vault?.toLowerCase() !== vault.toLowerCase()) {
    throw new Error(`the faucet offers no direct claim for the vault ${vault}: ${offered.status} ${offered.text}`);
  }
  const [claimWei, toWallet] = [BigInt(amountWei), BigInt(direct.toWalletWei)];
  await p.page.evaluate(([name, value]) => localStorage.setItem(name as string, value as string), [`tp-session-key:${ADIRI.chainId}:${vault.toLowerCase()}:${account.address.toLowerCase()}`, keys.session]);
  const now = Math.floor(Date.now() / 1000);
  const [expiry, deadline] = [BigInt(now + KEY_SECONDS), BigInt(now + DEADLINE_SECONDS)];
  const nonce = BigInt(now);
  const signature = await account.signTypedData(authorizeSessionKeyTypedData(pokerDomain(ADIRI.chainId, vault), { owner: account.address, key, expiry, nonce, deadline }));
  const claimed = await call("/api/faucet/claim", { authorization: { key, expiry: String(expiry), nonce: String(nonce), deadline: String(deadline), signature } });
  if (claimed.status !== 200) throw new Error(`the direct claim answered ${claimed.status} ${claimed.text}`);

  const [lobby, wallet, sent, onChain] = await Promise.all([
    lobbyOf(reader, account.address),
    client.getBalance({ address: account.address }),
    client.getTransactionCount({ address: account.address }),
    client.readContract({ address: vault, abi: loadAllArtifacts().PlayerVault.abi as Abi, functionName: "sessionKeyOf", args: [account.address] }) as Promise<readonly [Address, bigint]>,
  ]);
  const problems: string[] = [];
  if (lobby !== claimWei - toWallet) problems.push(`the direct claim: the lobby balance is ${lobby} wei, expected ${claimWei - toWallet}`);
  if (wallet !== toWallet) problems.push(`the direct claim: the wallet holds ${wallet} wei, expected ${toWallet}`);
  if (onChain[0].toLowerCase() !== key.toLowerCase()) problems.push(`the direct claim: the chain's session key is ${onChain[0]}, expected ${key}`);
  if (sent !== 0) problems.push(`the direct claim: the wallet has sent ${sent} transaction(s), expected none`);
  await p.page.reload();
  await settleKeyDecision(p);
  return problems;
}
