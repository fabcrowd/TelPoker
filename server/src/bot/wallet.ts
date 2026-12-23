// The bot's own wallet and the calls a visitor makes from theirs: deposit into the vault and authorize a session key.
import { NATIVE_CURRENCY, playerVaultAbi, type TelcoinNetwork } from "@telcoinpoker/shared";
import { createPublicClient, createWalletClient, defineChain, http, type Address, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";

const HTTP_TIMEOUT_MS = 30_000;
/** Real Adiri blocks can be minutes apart. */
const RECEIPT_TIMEOUT_MS = 10 * 60_000;
/** Gas kept in the wallet: far more than the deposit and key calls of many days. */
const RESERVE_GAS = 2_000_000n;

export interface BotWallet {
  balance(): Promise<bigint>;
  lobbyBalance(): Promise<bigint>;
  sessionKey(): Promise<{ key: Address; expiry: bigint }>;
  gasReserve(): Promise<bigint>;
  deposit(value: bigint): Promise<void>;
  authorize(key: Address, expiry: bigint): Promise<void>;
  depositAndAuthorize(key: Address, expiry: bigint, value: bigint): Promise<void>;
}

export function createBotWallet(input: { network: TelcoinNetwork; rpcUrl: string; account: PrivateKeyAccount; playerVault: Address }): BotWallet {
  const { network, rpcUrl, account, playerVault } = input;
  const chain = defineChain({ id: network.chainId, name: network.chainName, nativeCurrency: NATIVE_CURRENCY, rpcUrls: { default: { http: [rpcUrl] } } });
  const transport = http(rpcUrl, { timeout: HTTP_TIMEOUT_MS });
  const reader = createPublicClient({ chain, transport });
  const signer = createWalletClient({ account, chain, transport });
  const vault = { address: playerVault, abi: playerVaultAbi } as const;

  const landed = async (sent: Promise<Hex>): Promise<void> => {
    const receipt = await reader.waitForTransactionReceipt({ hash: await sent, timeout: RECEIPT_TIMEOUT_MS });
    if (receipt.status !== "success") throw new Error("a wallet transaction reverted");
  };

  return {
    balance: () => reader.getBalance({ address: account.address }),
    lobbyBalance: () => reader.readContract({ ...vault, functionName: "lobbyBalance", args: [account.address] }),
    sessionKey: async () => {
      const [key, expiry] = await reader.readContract({ ...vault, functionName: "sessionKeyOf", args: [account.address] });
      return { key, expiry: BigInt(expiry) };
    },
    gasReserve: async () => (await reader.estimateFeesPerGas()).maxFeePerGas * RESERVE_GAS,
    deposit: (value) => landed(signer.writeContract({ ...vault, functionName: "deposit", value })),
    authorize: (key, expiry) => landed(signer.writeContract({ ...vault, functionName: "authorizeSessionKey", args: [key, expiry] })),
    depositAndAuthorize: (key, expiry, value) => landed(signer.writeContract({ ...vault, functionName: "depositAndAuthorize", args: [key, expiry], value })),
  };
}
