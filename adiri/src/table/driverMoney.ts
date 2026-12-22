import { encodeBuyInArgs, encodeLeaveArgs, pokerDomain, relayedCallTypedData, type PokerDomain } from "@telcoinpoker/shared";
import { getAbiItem, toFunctionSelector, type Abi, type Hex, type PublicClient } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { loadAllArtifacts } from "./artifacts.js";
import { send, type Actor, type RunLog } from "./chain.js";
import { GAS, MAX_BUY_IN_WEI, MIN_BUY_IN_WEI, PLAYER_DEPOSIT_WEI, REBUY_WEI, SESSION_WINDOW_SECONDS } from "./config.js";
import type { Deployment } from "./deploy.js";

/** Wallet TEL a player keeps for its own fees; deposits never touch it. */
const FEE_KEEP_WEI = 2_000_000_000_000_000n;

export interface PlayerCtx {
  index: number;
  wallet: Actor;
  /** The session key: signs seeds, actions and relayed calls, holds no TEL. */
  session: PrivateKeyAccount;
  /** Next unordered nonce for relayed calls. */
  nextNonce: bigint;
}

export interface MoneyEnv {
  deployment: Deployment;
  relayer: Actor;
  players: PlayerCtx[];
  log: RunLog;
  client: PublicClient;
  chainId: number;
  print: (line: string) => void;
}

const artifacts = loadAllArtifacts();
const ledgerAbi: Abi = artifacts.HandLedger.abi;
const vaultAbi: Abi = artifacts.PlayerVault.abi;

const selectorOf = (name: string): Hex => toFunctionSelector(getAbiItem({ abi: ledgerAbi, name }) as Parameters<typeof toFunctionSelector>[0]);

export function domainOf(env: MoneyEnv): PokerDomain {
  return pokerDomain(env.chainId, env.deployment.ledger);
}

/** Block time, not wall time: deadlines and session expiry are compared with block.timestamp. */
export async function chainDeadline(client: PublicClient): Promise<bigint> {
  return (await client.getBlock()).timestamp + SESSION_WINDOW_SECONDS;
}

export async function lobbyOf(env: MoneyEnv, player: PlayerCtx): Promise<bigint> {
  return (await env.client.readContract({ address: env.deployment.vault, abi: vaultAbi, functionName: "lobbyBalance", args: [player.wallet.signer.address] })) as bigint;
}

export async function isSeated(env: MoneyEnv, player: PlayerCtx): Promise<boolean> {
  const [seated] = (await env.client.readContract({ address: env.deployment.ledger, abi: ledgerAbi, functionName: "seatOfOwner", args: [env.deployment.table, player.wallet.signer.address] })) as readonly [boolean, number];
  return seated;
}

/** The first deposit also authorizes the session key; later ones are plain deposits. */
export async function deposit(env: MoneyEnv, player: PlayerCtx, amount: bigint, first: boolean): Promise<void> {
  const expiry = await chainDeadline(env.client);
  await send(player.wallet, env.log, {
    kind: first ? "depositAndAuthorize" : "deposit",
    to: env.deployment.vault,
    abi: vaultAbi,
    functionName: first ? "depositAndAuthorize" : "deposit",
    args: first ? [player.session.address, expiry] : [],
    gas: GAS.deposit,
    value: amount,
  });
}

/** A buy-in is a relayed call: the relayer sends it, the player's session key signs it. */
export async function buyIn(env: MoneyEnv, player: PlayerCtx, seat: number, amount: bigint): Promise<void> {
  const deadline = await chainDeadline(env.client);
  const nonce = player.nextNonce++;
  const owner = player.wallet.signer.address;
  const signature = await player.session.signTypedData(
    relayedCallTypedData(domainOf(env), { player: owner, call: selectorOf("buyIn"), args: encodeBuyInArgs(env.deployment.table, seat, amount), nonce, deadline }),
  );
  await send(env.relayer, env.log, {
    kind: "buyIn",
    to: env.deployment.ledger,
    abi: ledgerAbi,
    functionName: "buyIn",
    args: [owner, env.deployment.table, seat, amount, nonce, deadline, signature],
    gas: GAS.buyIn,
  });
}

export async function requestLeave(env: MoneyEnv, player: PlayerCtx, hand?: bigint): Promise<void> {
  const deadline = await chainDeadline(env.client);
  const nonce = player.nextNonce++;
  const owner = player.wallet.signer.address;
  const signature = await player.session.signTypedData(
    relayedCallTypedData(domainOf(env), { player: owner, call: selectorOf("requestLeave"), args: encodeLeaveArgs(env.deployment.table), nonce, deadline }),
  );
  await send(env.relayer, env.log, {
    kind: "requestLeave",
    ...(hand !== undefined ? { hand } : {}),
    to: env.deployment.ledger,
    abi: ledgerAbi,
    functionName: "requestLeave",
    args: [owner, env.deployment.table, nonce, deadline, signature],
    gas: GAS.requestLeave,
  });
}

/** Withdraws the whole lobby balance to the player's wallet; nothing is sent when it is empty. */
export async function withdrawAll(env: MoneyEnv, player: PlayerCtx): Promise<void> {
  const balance = await lobbyOf(env, player);
  if (balance === 0n) return;
  await send(player.wallet, env.log, { kind: "withdraw", to: env.deployment.vault, abi: vaultAbi, functionName: "withdraw", args: [balance], gas: GAS.withdraw });
}

export async function sweepRake(env: MoneyEnv): Promise<boolean> {
  const unswept = (await env.client.readContract({ address: env.deployment.ledger, abi: ledgerAbi, functionName: "unsweptRake", args: [env.deployment.table] })) as bigint;
  if (unswept === 0n) return false;
  await send(env.relayer, env.log, { kind: "sweepRake", to: env.deployment.ledger, abi: ledgerAbi, functionName: "sweepRake", args: [env.deployment.table], gas: GAS.sweepRake });
  return true;
}

/** Pure: a claim with nothing to claim changes no state (the contract refuses it), so it is never sent. */
export function claimDecision(unclaimedWei: bigint): "claim" | "skip" {
  return unclaimedWei > 0n ? "claim" : "skip";
}

/** The relayer claims the table's settled hand fees; returns the amount claimed (0 and nothing sent when there are none). */
export async function claimHandFees(env: MoneyEnv): Promise<bigint> {
  const unclaimed = (await env.client.readContract({ address: env.deployment.ledger, abi: ledgerAbi, functionName: "unclaimedHandFees", args: [env.deployment.table] })) as bigint;
  if (claimDecision(unclaimed) === "skip") return 0n;
  await send(env.relayer, env.log, { kind: "claimHandFees", to: env.deployment.ledger, abi: ledgerAbi, functionName: "claimHandFees", args: [env.deployment.table], gas: GAS.claimHandFees });
  return unclaimed;
}

/** Sits a player down at its own seat number, topping up the lobby from its wallet when the lobby is too low. */
export async function ensureSeated(env: MoneyEnv, player: PlayerCtx): Promise<boolean> {
  if (await isSeated(env, player)) return true;
  let lobby = await lobbyOf(env, player);
  if (lobby < MIN_BUY_IN_WEI) {
    const wallet = await env.client.getBalance({ address: player.wallet.signer.address });
    const room = wallet > FEE_KEEP_WEI ? wallet - FEE_KEEP_WEI : 0n;
    const amount = room < PLAYER_DEPOSIT_WEI ? room : PLAYER_DEPOSIT_WEI;
    if (lobby + amount < MIN_BUY_IN_WEI) return false;
    await deposit(env, player, amount, false);
    lobby += amount;
  }
  const amount = lobby < REBUY_WEI ? lobby : REBUY_WEI;
  await buyIn(env, player, player.index, amount > MAX_BUY_IN_WEI ? MAX_BUY_IN_WEI : amount);
  return true;
}
