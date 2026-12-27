import type { Page } from "@playwright/test";
import { decodeFunctionData, hexToString, isHex, numberToHex, type Abi, type Address, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { ADIRI } from "../../network.js";
import type { Confirmed } from "../../rig.js";
import { loadAllArtifacts } from "../artifacts.js";
import type { Actor, RunLog } from "../chain.js";
import type { WalletChains } from "./newcomer/walletChain.js";

const READ_METHODS = new Set(["eth_getBalance", "eth_blockNumber", "eth_call", "eth_getLogs", "eth_getTransactionReceipt", "eth_getBlockByNumber", "eth_getTransactionByHash", "eth_getTransactionCount", "eth_getCode"]);
const GAS_MARGIN_NUM = 3n;
const GAS_MARGIN_DEN = 2n;
const USER_REJECTED = 4001;
const UNRECOGNIZED_CHAIN = 4902;

type Answer = { ok: true; result: unknown } | { ok: false; code: number; message: string };

/** The EIP-1193 provider the pages see. It only forwards to Node: no key, no RPC URL, no address lives in the page. */
const PAGE_SHIM = `
(() => {
  const call = window.__tpRequest;
  window.ethereum = {
    isTestWallet: true,
    async request(args) {
      const answer = await call(args.method, args.params === undefined ? [] : args.params);
      if (answer.ok) return answer.result;
      const error = new Error(answer.message);
      error.code = answer.code;
      throw error;
    },
    on() {},
    removeListener() {},
  };
})();
`;

/** One player's wallet: serves the provider methods the table page calls, signing and sending in Node. */
export class PlayerWallet {
  /** Wallet transactions sent for the page, by function name, in send order. */
  readonly sent: { kind: string; hash: Hex }[] = [];
  readonly failures: string[] = [];
  private readonly pending: Promise<void>[] = [];
  private readonly abi: Abi;
  /** Read methods this wallet serves beyond READ_METHODS. earlierSeat.ts adds `eth_getCode`: real wallets serve it, and the page has no other way to check an earlier ledger on a fork. */
  readonly extraReads = new Set<string>();

  constructor(
    readonly actor: Actor,
    private readonly account: PrivateKeyAccount,
    private readonly log: RunLog,
    /** A wallet that starts on another chain and does not know Adiri. Absent: it is on Adiri, as in every other run. */
    private readonly chains?: WalletChains,
  ) {
    const artifacts = loadAllArtifacts();
    this.abi = [...artifacts.PlayerVault.abi, ...artifacts.HandLedger.abi] as Abi;
  }

  get address(): Address {
    return this.account.address;
  }

  async install(page: Page): Promise<void> {
    await page.exposeFunction("__tpRequest", (method: string, params: unknown[]) => this.answer(method, params));
    await page.addInitScript({ content: PAGE_SHIM });
  }

  /** Resolves when every receipt of the transactions sent so far has been read and logged. */
  async settled(): Promise<void> {
    await Promise.all(this.pending);
  }

  private async answer(method: string, params: unknown[]): Promise<Answer> {
    try {
      return { ok: true, result: await this.serve(method, params) };
    } catch (error) {
      const code = typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : -32000;
      const message = error instanceof Error ? error.message.split("\n")[0] ?? "error" : "error";
      return { ok: false, code, message };
    }
  }

  private async serve(method: string, params: unknown[]): Promise<unknown> {
    const client = this.actor.signer.publicClient;
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return [this.account.address];
      case "eth_chainId":
        if (this.chains !== undefined) return numberToHex(this.chains.chainId);
        return numberToHex(await this.actor.signer.guard(() => client.getChainId()));
      case "personal_sign": {
        const raw = String(params[0]);
        return this.account.signMessage({ message: isHex(raw) ? hexToString(raw) : raw });
      }
      case "eth_signTypedData_v4": {
        // The domain's own type is left to viem, which derives it from the domain.
        const { domain, types: { EIP712Domain: _, ...types }, primaryType, message } = JSON.parse(String(params[1]));
        return this.account.signTypedData({ domain, types, primaryType, message });
      }
      case "wallet_switchEthereumChain":
      case "wallet_addEthereumChain": {
        if (this.chains !== undefined) return this.chains.handle(method, params[0]);
        const id = (params[0] as { chainId?: string } | undefined)?.chainId;
        if (id !== numberToHex(ADIRI.chainId)) throw Object.assign(new Error("this wallet only serves the Adiri chain"), { code: UNRECOGNIZED_CHAIN });
        return null;
      }
      case "eth_sendTransaction":
        return this.send(params[0] as { to: Address; data?: Hex; value?: Hex; gas?: Hex });
      default:
        if (!READ_METHODS.has(method) && !this.extraReads.has(method)) throw Object.assign(new Error(`this wallet does not serve ${method}`), { code: USER_REJECTED });
        return this.actor.signer.guard(() => client.request({ method, params } as never));
    }
  }

  /**
   * The gas is estimated first, so a call the chain would refuse is never sent. A `gas` field from the page is the limit as it
   * is, with no estimate: the page sets it for time-gated calls, which an estimate at the last block's old time would refuse.
   */
  private async send(tx: { to: Address; data?: Hex; value?: Hex; gas?: Hex }): Promise<Hex> {
    const { actor } = this;
    const value = tx.value === undefined ? undefined : BigInt(tx.value);
    const data = tx.data ?? "0x";
    const estimated = async (): Promise<bigint> => {
      const estimate = await actor.signer.guard(() => actor.signer.publicClient.estimateGas({ account: this.account.address, to: tx.to, data, ...(value !== undefined ? { value } : {}) }));
      return (estimate * GAS_MARGIN_NUM) / GAS_MARGIN_DEN;
    };
    const gas = tx.gas === undefined ? await estimated() : BigInt(tx.gas);
    await actor.rig.refreshFees();
    const sent = await actor.rig.send({ to: tx.to, data, gas, ...(value !== undefined ? { value } : {}) });
    const kind = decodeFunctionData({ abi: this.abi, data }).functionName;
    this.sent.push({ kind, hash: sent.hash });
    this.pending.push(
      actor.rig
        .confirm(sent)
        .then((confirmed: Confirmed) => {
          this.log.add(kind, actor, confirmed);
        })
        .catch((error: unknown) => {
          this.failures.push(`${kind} ${sent.hash}: ${error instanceof Error ? error.message.split("\n")[0] : "no receipt"}`);
        }),
    );
    return sent.hash;
  }
}
