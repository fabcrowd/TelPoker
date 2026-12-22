import { privateKeyToAccount } from "viem/accounts";
import type { Address } from "viem";
import { loadTestKey } from "../key.js";
import type { Mode } from "../mode.js";
import { ADIRI } from "../network.js";
import { auditRun } from "./audit.js";
import { fetchAuditInput, takeSnapshot } from "./auditFetch.js";
import type { AuditBalances, AuditReport } from "./auditTypes.js";
import { makeActor, RunLog, type Actor } from "./chain.js";
import * as cfg from "./config.js";
import { deploySlice, type Deployment } from "./deploy.js";
import { mulberry32, playHand, type DriverEnv, type HandOptions, type PlayedHand } from "./driver.js";
import { buyIn, claimHandFees, deposit, ensureSeated, isSeated, requestLeave, sweepRake, withdrawAll, type PlayerCtx } from "./driverMoney.js";
import { writeDeploymentFile } from "./deployFile.js";
import { fundWallets, planFunding, preflight, waitForTestWallet, type FundingPlan } from "./fund.js";
import type { StrategyName } from "./handScript.js";
import { addressOf, generateRunKeys, type RunKeys } from "./keys.js";

export interface RunContext {
  mode: Mode;
  keys: RunKeys;
  operator: Actor;
  plan: FundingPlan;
  deployment: Deployment;
  env: DriverEnv;
  log: RunLog;
  startedAt: string;
  /** Hand fees the relayer claimed at the close (wei); 0 until `finishRun` has run. */
  feesClaimedWei: bigint;
  rngSeed: number;
  before: { wallets: bigint[]; treasury: bigint };
  treasuryAddress: Address;
}

/** What a failed setup still hands back, so the caller can sweep the generated keys and record the hashes. */
export interface PartialRun {
  keys?: RunKeys;
  log?: RunLog;
}

/** The named mix: each kind of hand the audit requires, then random hands. */
export const NAMED_MIX: readonly StrategyName[] = ["sidepot", "foldPreflop", "showdown", "timeoutFold", "leave"];

export function fullMix(): StrategyName[] {
  return [...NAMED_MIX, ...Array.from({ length: cfg.RANDOM_HANDS }, (): StrategyName => "random")];
}

/** What every run needs before anyone sits: keys, funded wallets and the deployed slice. */
export interface PreparedChain {
  keys: RunKeys;
  operator: Actor;
  relayer: Actor;
  wallets: Actor[];
  plan: FundingPlan;
  deployment: Deployment;
  log: RunLog;
  before: { wallets: bigint[]; treasury: bigint };
  treasuryAddress: Address;
  /** Block before the first transfer of the run: a block scan from here finds every transaction of the run. */
  startBlock: bigint;
}

/** Generates keys, runs the preflight, funds the wallets and deploys the slice. Nothing is sent when the preflight fails. */
export async function prepareChain(mode: Mode, playerCount: number, print: (line: string) => void, partial: PartialRun = {}, options: { waitForFundsMs?: number } = {}): Promise<PreparedChain> {
  const log = new RunLog();
  partial.log = log;
  const operator = await makeActor("operator", loadTestKey(), mode);
  const plan = planFunding(playerCount);
  if (mode === "real" && options.waitForFundsMs !== undefined) await waitForTestWallet(operator, plan, options.waitForFundsMs, print);
  await preflight(operator, mode, plan, print);

  const keys = generateRunKeys(playerCount);
  partial.keys = keys;
  print(`Run ${keys.runId}: keys stored outside the repo, never printed.`);
  const relayer = await makeActor("relayer", keys.relayer, mode);
  const wallets = await Promise.all(keys.players.map((p, i) => makeActor(`player${i}`, p.wallet, mode)));
  const treasuryAddress = addressOf(keys.treasury);
  const client = operator.signer.publicClient;
  const before = {
    wallets: await Promise.all(wallets.map((w) => client.getBalance({ address: w.signer.address }))),
    treasury: await client.getBalance({ address: treasuryAddress }),
  };
  const startBlock = await client.getBlockNumber();
  await fundWallets(operator, log, plan, relayer.signer.address, wallets.map((w) => w.signer.address));

  const deployment = await deploySlice(operator, log, relayer.signer.address, treasuryAddress, {
    smallBlind: cfg.SMALL_BLIND_WEI, bigBlind: cfg.BIG_BLIND_WEI, minBuyIn: cfg.MIN_BUY_IN_WEI, maxBuyIn: cfg.MAX_BUY_IN_WEI,
    maxSeats: cfg.MAX_SEATS, rakeBps: cfg.RAKE_BPS, rakeCap: cfg.RAKE_CAP_WEI,
    actTimeout: cfg.ACT_TIMEOUT_SECONDS[mode], seedTimeout: cfg.SEED_TIMEOUT_SECONDS[mode], settleTimeout: cfg.SETTLE_TIMEOUT_SECONDS[mode],
    handFee: cfg.HAND_FEE_WEI,
  });
  writeDeploymentFile(keys.runId, deployment);
  return { keys, operator, relayer, wallets, plan, deployment, log, before, treasuryAddress, startBlock };
}

/** Generates keys, runs the preflight, funds the wallets, deploys the slice, and seats every player. */
export async function setupRun(mode: Mode, playerCount: number, print: (line: string) => void, partial: PartialRun = {}): Promise<RunContext> {
  const { keys, operator, relayer, wallets, plan, deployment, log, before, treasuryAddress } = await prepareChain(mode, playerCount, print, partial);
  const client = operator.signer.publicClient;
  const players: PlayerCtx[] = wallets.map((wallet, index) => ({ index, wallet, session: privateKeyToAccount((keys.players[index] as RunKeys["players"][number]).session), nextNonce: 0n }));
  const rngSeed = Math.floor(Math.random() * 2 ** 31);
  const env: DriverEnv = {
    deployment, relayer, players, log, client, chainId: ADIRI.chainId, print, mode,
    rng: mulberry32(rngSeed), nextHandId: 1n, prevButtonSeat: null, snapshots: [], played: [],
  };
  await Promise.all(players.map((p) => deposit(env, p, cfg.PLAYER_DEPOSIT_WEI, true)));
  for (const p of players) await buyIn(env, p, p.index, cfg.INITIAL_BUY_INS_WEI[p.index] as bigint);
  env.snapshots.push(await takeSnapshot(client, deployment, players.map((p) => p.wallet.signer.address), "after buy-ins"));
  return { mode, keys, operator, plan, deployment, env, log, startedAt: new Date().toISOString(), feesClaimedWei: 0n, rngSeed, before, treasuryAddress };
}

export async function playMix(ctx: RunContext, mix: readonly StrategyName[], options: HandOptions = {}): Promise<PlayedHand[]> {
  const played: PlayedHand[] = [];
  for (const strategy of mix) {
    for (const p of ctx.env.players) await ensureSeated(ctx.env, p);
    const hand = await playHand(ctx.env, strategy, options);
    ctx.env.print(`hand ${hand.handId} ${strategy}: ${hand.transactions} transactions${hand.voided ? " (voided on purpose)" : ""}`);
    played.push(hand);
  }
  return played;
}

/** Everyone leaves and withdraws, the rake is swept, and the last balances are read. Returns the audit's balance inputs. */
export async function finishRun(ctx: RunContext): Promise<AuditBalances> {
  const { env } = ctx;
  for (const p of env.players) if (await isSeated(env, p)) await requestLeave(env, p);
  for (const p of env.players) await withdrawAll(env, p);
  await sweepRake(env);
  ctx.feesClaimedWei = await claimHandFees(env);
  const addresses = env.players.map((p) => p.wallet.signer.address);
  const last = await takeSnapshot(env.client, ctx.deployment, addresses, "final");
  env.snapshots.push(last);
  return {
    walletBefore: ctx.before.wallets,
    walletAfter: await Promise.all(addresses.map((a) => env.client.getBalance({ address: a, blockNumber: last.block }))),
    lobbyAfter: last.lobby,
    stackAfter: env.players.map((p) => last.seatStacks[p.index] as bigint),
    treasuryBefore: ctx.before.treasury,
    treasuryAfter: await env.client.getBalance({ address: ctx.treasuryAddress, blockNumber: last.block }),
  };
}

/** Fetches everything from the chain and audits it. `voidedHands` are the hands the caller expects to end voided. */
export async function auditContext(ctx: RunContext, balances: AuditBalances, voidedHands: readonly bigint[] = []): Promise<{ report: AuditReport; input: Awaited<ReturnType<typeof fetchAuditInput>> }> {
  const { env } = ctx;
  const input = await fetchAuditInput({
    client: env.client,
    deployment: ctx.deployment,
    players: env.players.map((p) => p.wallet.signer.address),
    runHashes: ctx.log.hashes(),
    snapshots: env.snapshots,
    balances,
    expected: { hands: env.played.length, txCounts: ctx.log.countsByKind(), voidedHands, handFee: cfg.HAND_FEE_WEI },
    expectedChainId: ADIRI.chainId,
  });
  return { report: auditRun(input), input };
}
