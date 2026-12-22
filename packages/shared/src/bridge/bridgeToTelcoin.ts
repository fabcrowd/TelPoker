import type { Address, Hash, Hex, PublicClient, WalletClient } from "viem";
import type { SourceChain, TelcoinConfig } from "../config.js";
import { erc20Abi, telcoinBridgeAbi, tokenMigrationAbi } from "./abi.js";
import { addressToBytes32, toBridgeable } from "./amounts.js";

/** Legacy TEL has 2 decimals, TEL3 has 18: migrated TEL3 = legacy * 1e16. */
export const LEGACY_TO_TEL3 = 10n ** 16n;

export type BridgeStep = "approveLegacy" | "migrate" | "approveWrapper" | "quote" | "send";
export type StepStatus = "pending" | "confirmed";

export interface BridgeState {
  legacyBalance: bigint;
  legacyAllowance: bigint;
  tel3Balance: bigint;
  tel3Allowance: bigint;
}

export interface BridgeRequest {
  source: SourceChain;
  amountWei: bigint | "max";
  recipient: Address;
  upgradeLegacy: boolean;
}

export interface BridgePlan {
  steps: BridgeStep[];
  sendAmount: bigint;
  dust: bigint;
}

export class BridgeError extends Error {
  constructor(
    readonly code: "ZERO_BALANCE" | "INSUFFICIENT_BALANCE" | "AMOUNT_TOO_SMALL" | "CONFIG" | "TX_REVERTED" | "MIGRATION_UNAVAILABLE",
    message: string,
  ) {
    super(message);
    this.name = "BridgeError";
  }
}

export interface ArrivalContext {
  guid?: Hex;
  layerZeroScanUrl?: string;
}

export class ArrivalTimeoutError extends Error {
  readonly guid?: Hex;
  readonly layerZeroScanUrl?: string;

  constructor(
    readonly timeoutMs: number,
    context: ArrivalContext = {},
  ) {
    const track = [context.guid ? `guid ${context.guid}` : "", context.layerZeroScanUrl ? `track at ${context.layerZeroScanUrl}` : ""]
      .filter(Boolean)
      .join(", ");
    super(
      `TEL did not arrive on Telcoin Network within ${timeoutMs} ms; funds may still be in flight${track ? ` (${track})` : ""}`,
    );
    this.name = "ArrivalTimeoutError";
    this.guid = context.guid;
    this.layerZeroScanUrl = context.layerZeroScanUrl;
  }
}

export function planBridge(state: BridgeState, request: BridgeRequest): BridgePlan {
  const upgrade = request.upgradeLegacy && state.legacyBalance > 0n;
  const migrated = upgrade ? state.legacyBalance * LEGACY_TO_TEL3 : 0n;
  const available = state.tel3Balance + migrated;

  if (available === 0n) throw new BridgeError("ZERO_BALANCE", "No TEL available to bridge on this chain");
  const amount = request.amountWei === "max" ? available : request.amountWei;
  if (amount > available) {
    throw new BridgeError("INSUFFICIENT_BALANCE", `Requested ${amount} wei but only ${available} wei is available`);
  }
  const { sendAmount, dust } = toBridgeable(amount);
  if (sendAmount === 0n) {
    throw new BridgeError("AMOUNT_TOO_SMALL", "Amount is below the bridge minimum of 1e12 wei (0.000001 TEL)");
  }

  const steps: BridgeStep[] = [];
  if (upgrade) {
    if (state.legacyAllowance < state.legacyBalance) steps.push("approveLegacy");
    steps.push("migrate");
  }
  if (state.tel3Allowance < sendAmount) steps.push("approveWrapper");
  steps.push("quote", "send");
  return { steps, sendAmount, dust };
}

export interface BridgeDeps {
  publicClient: PublicClient;
  walletClient: WalletClient;
  config: TelcoinConfig;
}

export interface BridgeResult {
  sendTxHash: Hash;
  guid: Hex;
  amountSentLD: bigint;
  layerZeroScanUrl: string;
}

export type OnStep = (step: BridgeStep, status: StepStatus, txHash?: Hash) => void;

// viem's generic contract typing does not narrow well through a shared helper, so calls go through this loose view.
interface LooseClients {
  read(args: { address: Address; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] }): Promise<unknown>;
  simulate(args: Record<string, unknown>): Promise<{ request: Record<string, unknown>; result: unknown }>;
  write(request: Record<string, unknown>): Promise<Hash>;
  wait(hash: Hash): Promise<{ status: string }>;
}

function loose(publicClient: PublicClient, walletClient: WalletClient): LooseClients {
  const pc = publicClient as unknown as {
    readContract: LooseClients["read"];
    simulateContract: LooseClients["simulate"];
    waitForTransactionReceipt(a: { hash: Hash }): Promise<{ status: string }>;
  };
  const wc = walletClient as unknown as { writeContract: LooseClients["write"] };
  return {
    read: (a) => pc.readContract(a),
    simulate: (a) => pc.simulateContract(a),
    write: (r) => wc.writeContract(r),
    wait: (hash) => pc.waitForTransactionReceipt({ hash }),
  };
}

export async function bridgeToTelcoin(deps: BridgeDeps, request: BridgeRequest, onStep?: OnStep): Promise<BridgeResult> {
  const { publicClient, walletClient, config } = deps;
  const source = config.sources[request.source];
  if (!source) throw new BridgeError("CONFIG", `Source chain ${request.source} is not configured`);
  if (request.upgradeLegacy && (!source.legacyTel || !source.tokenMigration)) {
    throw new BridgeError("CONFIG", `Legacy upgrade needs legacyTel and tokenMigration configured for ${request.source}`);
  }
  const owner = walletClient.account?.address;
  if (!owner) throw new BridgeError("CONFIG", "Wallet client has no connected account");

  await walletClient.switchChain({ id: source.chainId });
  const c = loose(publicClient, walletClient);

  const readUint = async (address: Address, functionName: "balanceOf" | "allowance", args: readonly unknown[]) =>
    (await c.read({ address, abi: erc20Abi, functionName, args })) as bigint;

  const hasLegacy = Boolean(source.legacyTel && source.tokenMigration);
  const [legacyBalance, legacyAllowance, tel3Balance, tel3Allowance] = await Promise.all([
    hasLegacy ? readUint(source.legacyTel!, "balanceOf", [owner]) : 0n,
    hasLegacy ? readUint(source.legacyTel!, "allowance", [owner, source.tokenMigration!]) : 0n,
    readUint(source.tel3, "balanceOf", [owner]),
    readUint(source.tel3, "allowance", [owner, source.mintBurnWrapper]),
  ]);

  const plan = planBridge({ legacyBalance, legacyAllowance, tel3Balance, tel3Allowance }, request);

  if (plan.steps.includes("migrate")) {
    const migration = source.tokenMigration!;
    const readMigration = (functionName: "migrationClosed" | "migrationExpiry" | "paused") =>
      c.read({ address: migration, abi: tokenMigrationAbi, functionName });
    const [closed, expiry, paused, block] = await Promise.all([
      readMigration("migrationClosed"),
      readMigration("migrationExpiry"),
      readMigration("paused"),
      publicClient.getBlock(),
    ]);
    if (closed || paused || block.timestamp >= (expiry as bigint)) {
      throw new BridgeError(
        "MIGRATION_UNAVAILABLE",
        "The 1:1 legacy TEL upgrade is not open on this chain (closed, expired or paused). You can still bridge TEL3 you already hold with upgradeLegacy=false.",
      );
    }
  }

  const runTx = async (step: BridgeStep, call: Record<string, unknown>) => {
    onStep?.(step, "pending");
    const { request: simulated, result } = await c.simulate({ ...call, account: walletClient.account });
    // Wallets can be switched mid-flow; re-assert the source chain right before signing.
    await walletClient.switchChain({ id: source.chainId });
    const hash = await c.write(simulated);
    const receipt = await c.wait(hash);
    if (receipt.status !== "success") throw new BridgeError("TX_REVERTED", `Transaction for step ${step} reverted (${hash})`);
    onStep?.(step, "confirmed", hash);
    return { hash, result };
  };

  const sendParam = {
    dstEid: config.telcoinNetworkEid,
    to: addressToBytes32(request.recipient),
    amountLD: plan.sendAmount,
    minAmountLD: plan.sendAmount,
    extraOptions: "0x" as Hex,
    composeMsg: "0x" as Hex,
    oftCmd: "0x" as Hex,
  };

  let nativeFee = 0n;
  let result: BridgeResult | undefined;
  for (const step of plan.steps) {
    switch (step) {
      case "approveLegacy":
        await runTx(step, { address: source.legacyTel, abi: erc20Abi, functionName: "approve", args: [source.tokenMigration, legacyBalance] });
        break;
      case "migrate":
        await runTx(step, { address: source.tokenMigration, abi: tokenMigrationAbi, functionName: "migrate", args: [] });
        break;
      case "approveWrapper":
        // TelcoinV3.burn() spends allowance of the MintBurnWrapper, not the bridge.
        await runTx(step, { address: source.tel3, abi: erc20Abi, functionName: "approve", args: [source.mintBurnWrapper, plan.sendAmount] });
        break;
      case "quote": {
        onStep?.(step, "pending");
        const fee = (await c.read({ address: source.telcoinBridge, abi: telcoinBridgeAbi, functionName: "quoteSend", args: [sendParam, false] })) as {
          nativeFee: bigint;
        };
        nativeFee = fee.nativeFee;
        onStep?.(step, "confirmed");
        break;
      }
      case "send": {
        const { hash, result: sim } = await runTx(step, {
          address: source.telcoinBridge,
          abi: telcoinBridgeAbi,
          functionName: "send",
          args: [sendParam, { nativeFee, lzTokenFee: 0n }, owner],
          value: nativeFee,
        });
        const [msgReceipt, oftReceipt] = sim as readonly [{ guid: Hex }, { amountSentLD: bigint }];
        result = {
          sendTxHash: hash,
          guid: msgReceipt.guid,
          amountSentLD: oftReceipt.amountSentLD,
          layerZeroScanUrl: `https://layerzeroscan.com/tx/${hash}`,
        };
        break;
      }
    }
  }
  if (!result) throw new BridgeError("TX_REVERTED", "Plan finished without a send step");
  return result;
}

export interface ArrivalOptions {
  timeoutMs: number;
  pollMs: number;
  /** Included in ArrivalTimeoutError so the caller can point the user at the in-flight message. */
  context?: ArrivalContext;
}

/**
 * Polls the native TEL balance on Telcoin Network until it rises by at least expectedAmount. Returns elapsed ms.
 * It detects a net native-balance rise only: other incoming transfers can satisfy it early, and outgoing gas
 * spent from the same account can delay it.
 */
export async function waitForArrival(
  telcoinPublicClient: Pick<PublicClient, "getBalance">,
  recipient: Address,
  balanceBefore: bigint,
  expectedAmount: bigint,
  { timeoutMs, pollMs, context }: ArrivalOptions,
): Promise<number> {
  const start = Date.now();
  for (;;) {
    const balance = await telcoinPublicClient.getBalance({ address: recipient });
    if (balance - balanceBefore >= expectedAmount) return Date.now() - start;
    if (Date.now() - start + pollMs > timeoutMs) throw new ArrivalTimeoutError(timeoutMs, context);
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
