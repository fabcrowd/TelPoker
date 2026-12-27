import { displayUnitFor, formatUnitAmount } from "@telcoinpoker/shared";
import { formatEther, getAddress, isAddress, type Abi, type Address } from "viem";
import { createReadClient } from "../client.js";
import { KEY_ENV_NAME, loadTestKey } from "../key.js";
import { ADIRI } from "../network.js";
import { loadAllArtifacts, type ContractName } from "../table/artifacts.js";
import { makeActor, RunLog, send, transportFor, type Actor } from "../table/chain.js";
import { GAS } from "../table/config.js";
import { STAFF_FLAG } from "../table/deploy.js";
import { SPONSOR_REVISION } from "../table/deployFile.js";
import { claimHandFees, sweepRake, type MoneyEnv } from "../table/driverMoney.js";
import { addressOf } from "../table/keys.js";
import type { LaunchConfig } from "./config.js";
import { botSlots, operatorNeedWei } from "./config.js";
import { balanceOf, launchAddresses, transfer, type Print } from "./deploy.js";
import { readerAt } from "./identity.js";
import { botKeyName, LAUNCH_ROLES, loadLaunchKey, loadRecordedKey, type HelperKeyName, type LaunchRole } from "./keys.js";
import type { LaunchTarget } from "./paths.js";
import { deploymentOf, loadRecord, type LaunchRecord } from "./record.js";

const PAUSE_GAS = 100_000n;

interface Launch {
  record: LaunchRecord;
  actor: Actor;
  log: RunLog;
}

/** The recorded launch with the one key a command signs with. */
async function open(target: LaunchTarget, role: LaunchRole): Promise<Launch> {
  const record = loadRecord(target);
  return { record, actor: await makeActor(role, loadRecordedKey(target.keyDir, role, record.roles[role]), target.mode), log: new RunLog() };
}

const readAt = (l: Launch, block: bigint, name: ContractName, fn: string, args: readonly unknown[] = []): Promise<unknown> =>
  l.actor.signer.guard(() => readerAt(l.actor.signer.publicClient, l.record.contracts, block)(name, fn, args));
const readNow = async (l: Launch, name: ContractName, fn: string, args: readonly unknown[] = []): Promise<unknown> =>
  readAt(l, await l.actor.signer.publicClient.getBlockNumber({ cacheTime: 0 }), name, fn, args);

/** Sends plain TEL and checks that exactly that much arrived in the transaction's block. */
async function sendTel(from: Actor, to: Address, wei: bigint, print: Print): Promise<void> {
  const balance = await balanceOf(from);
  if (balance <= wei) throw new Error(`${from.name} ${from.signer.address} holds ${formatEther(balance)} test TEL, not enough to send ${formatEther(wei)}. Nothing was sent.`);
  print(`Sending ${formatEther(wei)} test TEL from ${from.name} ${from.signer.address} to ${to}`);
  const { hash, receipt } = await send(from, new RunLog(), transfer(to, wei));
  const after = await from.signer.publicClient.getBalance({ address: to, blockNumber: receipt.blockNumber });
  if (after < wei) throw new Error(`${to} holds ${after} wei after ${hash}, less than was sent`);
  print(`Done in block ${receipt.blockNumber} (${hash}): ${to} holds ${formatEther(after)} test TEL`);
}

/** Tops the operator up from the project's test wallet: to what a deployment needs, or by a given amount. */
export async function fundOperator(target: LaunchTarget, config: LaunchConfig, amountWei: bigint | undefined, print: Print): Promise<void> {
  // A fork never reads the real test key's file.
  if (target.mode === "fork" && !process.env[KEY_ENV_NAME]?.trim()) throw new Error(`on a fork the funding key comes from ${KEY_ENV_NAME} only`);
  const { operator } = launchAddresses(target.keyDir);
  const funder = await makeActor("the test wallet", loadTestKey(), target.mode);
  const held = await balanceOf(funder, operator);
  const wei = amountWei ?? operatorNeedWei(config) - held;
  if (wei <= 0n) return print(`The operator ${operator} already holds ${formatEther(held)} test TEL, enough for a deployment. Nothing was sent.`);
  await sendTel(funder, operator, wei, print);
}

/** Safe while the server runs: the operator sends, so the relayer's nonce line is not touched. */
export async function fundRelayer(target: LaunchTarget, amountWei: bigint, print: Print): Promise<void> {
  const l = await open(target, "operator");
  await sendTel(l.actor, l.record.roles.relayer, amountWei, print);
}

const helperAddress = (target: LaunchTarget, name: HelperKeyName): Address => addressOf(loadLaunchKey(target.keyDir, name));

async function printHeld(from: Actor, name: string, address: Address, print: Print): Promise<void> {
  print(`${name} ${address} holds ${formatEther(await balanceOf(from, address))} test TEL`);
}

/** From the operator, like the relayer's top-up, so it is safe while the server runs. */
export async function fundFaucet(target: LaunchTarget, amountWei: bigint, print: Print): Promise<void> {
  const faucet = helperAddress(target, "faucet");
  const l = await open(target, "operator");
  await printHeld(l.actor, "faucet", faucet, print);
  await sendTel(l.actor, faucet, amountWei, print);
}

/** The wallet from which the admin dashboard gives chips. */
export async function fundGifts(target: LaunchTarget, amountWei: bigint, print: Print): Promise<void> {
  const gifts = helperAddress(target, "gifts");
  const l = await open(target, "operator");
  await printHeld(l.actor, "gift wallet", gifts, print);
  await sendTel(l.actor, gifts, amountWei, print);
}

/** The same amount to every house bot of the record's tables. Nothing is sent unless the operator can pay them all. */
export async function fundBots(target: LaunchTarget, amountWei: bigint, print: Print): Promise<void> {
  const bots = botSlots(loadRecord(target).tables).map((slot) => ({ ...slot, address: helperAddress(target, botKeyName(slot.bot)) }));
  if (bots.length === 0) throw new Error("no table of this deployment has house bots (npm run launch:add-tables adds the config's tables). Nothing was sent.");
  const l = await open(target, "operator");
  const need = amountWei * BigInt(bots.length);
  const balance = await balanceOf(l.actor);
  if (balance <= need) throw new Error(`the operator ${l.actor.signer.address} holds ${formatEther(balance)} test TEL, not enough to send ${formatEther(amountWei)} to each of ${bots.length} bots. Nothing was sent.`);
  for (const bot of bots) {
    await printHeld(l.actor, `bot-${bot.bot} (table ${bot.tableId})`, bot.address, print);
    await sendTel(l.actor, bot.address, amountWei, print);
  }
}

export const STILL_OPEN_LINE = "Still open while paused, by the contracts' own rules: leaving a seat, forceExit, voidHand and withdraw. An open hand plays to its end; no new hand opens.";

/** Stops or restarts money coming in (deposits and buy-ins). */
export async function setPaused(target: LaunchTarget, paused: boolean, print: Print): Promise<void> {
  const l = await open(target, "operator");
  const word = paused ? "paused" : "open";
  if ((await readNow(l, "PlayerVault", "paused")) === paused) return print(`Money-in is already ${word}. Nothing was sent.`);
  const fn = paused ? "pause" : "unpause";
  print(`Sending PlayerVault.${fn}() from the operator ${l.actor.signer.address}`);
  const { hash, receipt } = await send(l.actor, l.log, { kind: fn, to: l.record.contracts.vault, abi: loadAllArtifacts().PlayerVault.abi as Abi, functionName: fn, args: [], gas: PAUSE_GAS });
  if ((await readAt(l, receipt.blockNumber, "PlayerVault", "paused")) !== paused) throw new Error(`the vault does not read back as ${word} after ${hash}`);
  print(`Done in block ${receipt.blockNumber} (${hash}): money-in is ${word}`);
  if (paused) print(STILL_OPEN_LINE);
}

/**
 * Names the test-TEL claim's key as the vault's sponsor, so that a claim can be paid into the lobby balance. It reads
 * `sponsor()` first and sends nothing when that is the faucet's address already.
 */
export async function setSponsor(target: LaunchTarget, dryRun: boolean, print: Print): Promise<void> {
  const record = loadRecord(target);
  if (record.revision < SPONSOR_REVISION) {
    throw new Error(`the deployment has contract revision ${record.revision}: its PlayerVault has no sponsor(), so no claim can be paid into the lobby balance there (a new deployment is needed, docs/LAUNCH.md section 9a). Nothing was sent.`);
  }
  const faucet = helperAddress(target, "faucet");
  const client = createReadClient(target.mode, transportFor(target.mode));
  const sponsorAt = async (block: bigint): Promise<Address> => (await readerAt(client, record.contracts, block)("PlayerVault", "sponsor")) as Address;
  const before = await sponsorAt(await client.getBlockNumber({ cacheTime: 0 }));
  if (before.toLowerCase() === faucet.toLowerCase()) return print(`The faucet ${faucet} is already the sponsor. Nothing was sent.`);
  const change = `PlayerVault.setSponsor(${faucet}) from the operator ${record.roles.operator}; the sponsor now is ${before}`;
  if (dryRun) return print(`Would send ${change}. Dry run: nothing was sent.`);
  const l = await open(target, "operator");
  print(`Sending ${change}`);
  const { hash, receipt } = await send(l.actor, l.log, { kind: "setSponsor", to: record.contracts.vault, abi: loadAllArtifacts().PlayerVault.abi as Abi, functionName: "setSponsor", args: [faucet], gas: PAUSE_GAS });
  if ((await sponsorAt(receipt.blockNumber)).toLowerCase() !== faucet.toLowerCase()) throw new Error(`the vault does not name the faucet as its sponsor after ${hash}`);
  print(`Done in block ${receipt.blockNumber} (${hash}): the faucet ${faucet} is the sponsor`);
}

/** The flag bits of ComplianceRegistry. */
export const FLAG_BITS = { sanctioned: 1, "blocked-region": 2, staff: STAFF_FLAG } as const;

/** Pure: "sanctioned,staff" to its bits; "none" clears every flag. */
export function parseFlagNames(text: string): number {
  if (text === "none") return 0;
  return text.split(",").reduce((bits, name) => {
    const bit = Object.hasOwn(FLAG_BITS, name) ? FLAG_BITS[name as keyof typeof FLAG_BITS] : undefined;
    if (bit === undefined) throw new Error(`unknown flag "${name}"; use none, or a comma-separated list of ${Object.keys(FLAG_BITS).join(", ")}`);
    return bits | bit;
  }, 0);
}

export const flagNames = (bits: number): string => Object.entries(FLAG_BITS).filter(([, bit]) => (bits & bit) !== 0).map(([name]) => name).join(",") || "none";

/** Pure: a launch role stays staff, so that it can never deposit or sit. */
export function flagRefusal(roles: Readonly<Record<LaunchRole, Address>>, who: Address, bits: number): string | null {
  const role = LAUNCH_ROLES.find((r) => roles[r].toLowerCase() === who.toLowerCase());
  return role !== undefined && (bits & STAFF_FLAG) === 0 ? `${who} is the launch's ${role} and must stay flagged as staff` : null;
}

/** Replaces the compliance flags of an address. Any flag stops its deposits and buy-ins, never its way out. */
export async function setFlags(target: LaunchTarget, address: string, bits: number, print: Print): Promise<void> {
  if (!isAddress(address)) throw new Error(`${address} is not an address`);
  const who = getAddress(address);
  const refusal = flagRefusal(loadRecord(target).roles, who, bits);
  if (refusal !== null) throw new Error(refusal);
  const l = await open(target, "compliance");
  const before = Number(await readNow(l, "ComplianceRegistry", "flagsOf", [who]));
  if (before === bits) return print(`${who} already has the flags ${flagNames(bits)}. Nothing was sent.`);
  print(`Sending ComplianceRegistry.setFlags(${who}, ${flagNames(bits)}) from the compliance signer ${l.actor.signer.address}; the flags now are ${flagNames(before)}`);
  const { hash, receipt } = await send(l.actor, l.log, { kind: "setFlags", to: l.record.contracts.registry, abi: loadAllArtifacts().ComplianceRegistry.abi as Abi, functionName: "setFlags", args: [who, bits], gas: GAS.setFlags });
  const after = Number(await readAt(l, receipt.blockNumber, "ComplianceRegistry", "flagsOf", [who]));
  if (after !== bits) throw new Error(`the flags read back as ${flagNames(after)} after ${hash}`);
  print(`Done in block ${receipt.blockNumber} (${hash}): ${who} has the flags ${flagNames(after)}. Leaving a seat and withdrawing stay open to it.`);
}

export const SWEEP_HELP = [
  "The running server does this itself: it sweeps the rake and claims the hand fees after every 10 hands that earned any, and once more when it stops cleanly.",
  "Use launch:sweep only when the server is stopped and will stay stopped, because both calls need the relayer key and two senders on one key break the server's nonce line, which halts its tables.",
];

/** Pure: why the sweep must not send now, or null. */
export function sweepRefusal(state: { serverStopped: boolean; mined: number; pending: number; openHands: readonly OpenHand[] }): string | null {
  if (!state.serverStopped) return "say that the server is stopped with --server-stopped. Nothing was sent.";
  if (state.pending > state.mined) return `the relayer has ${state.pending - state.mined} transaction(s) waiting for a block, so a server may still be running. Nothing was sent.`;
  const [open] = state.openHands;
  return open === undefined ? null : openHandRefusal(open);
}

/** A table with an open hand, and why the server's settings may not name it: replaced by another table, or closed. */
export interface OpenHand {
  table: number;
  hand: bigint;
  replacedBy?: number;
  closed?: boolean;
}

/** The server ends a hand only at a table its settings name, so the message says how to name it again. */
function openHandRefusal({ table, hand, replacedBy, closed }: OpenHand): string {
  const has = `table ${table} has hand ${hand} open`;
  const after = "which ends or voids the hand and sweeps by itself";
  if (replacedBy !== undefined) {
    return `${has}, and the settings after the replacement do not name it: in infra/.env on the host, add ${table} to TABLE_IDS and take ${replacedBy} out of TABLE_IDS, TABLE_NUMBERS and HOUSE_BOTS (the settings from before the change), then start the server, ${after}; stop it and run this again. Nothing was sent.`;
  }
  if (closed === true) {
    return `${has}, and TABLE_IDS does not name table ${table}: take "closed" off it in infra/launch/adiri.json, run launch:env, put the settings on the host and start the server, ${after}; stop it and run this again. Nothing was sent.`;
  }
  return `${has}: start the server, which ends or voids it and sweeps by itself. Nothing was sent.`;
}

/** Pure: what the treasury can send: all it holds less the transfer's own gas, 0 when that does not cover the gas. */
export function recycleAmount(balanceWei: bigint, maxFeePerGas: bigint): bigint {
  const fee = GAS.transfer * maxFeePerGas;
  return balanceWei > fee ? balanceWei - fee : 0n;
}

/**
 * Pure: why the rake must not go to the faucet key's address, or null. `sponsor` is the deployment's own record of the
 * faucet account: the zero address when none is set, null when the vault of this revision has none.
 */
export function recycleRefusal(faucet: Address, sponsor: Address | null): string | null {
  if (sponsor === null || /^0x0{40}$/i.test(sponsor) || sponsor.toLowerCase() === faucet.toLowerCase()) return null;
  return `the vault's sponsor is ${sponsor}, but the faucet key's address is ${faucet}: one of them is wrong (npm run launch:status). Nothing was sent.`;
}

/** What `recycleRake` asks of the chain. A test gives its own. */
export interface RecycleChain {
  balance(address: Address, blockNumber?: bigint): Promise<bigint>;
  /** Null when the vault of this revision has no sponsor. */
  sponsor(): Promise<Address | null>;
  maxFeePerGas(): Promise<bigint>;
  /** Signed with the treasury key. */
  send(to: Address, wei: bigint): Promise<{ hash: string; blockNumber: bigint }>;
}

async function recycleChain(target: LaunchTarget): Promise<RecycleChain> {
  const l = await open(target, "treasury");
  const { publicClient } = l.actor.signer;
  return {
    balance: (address, blockNumber) => l.actor.signer.guard(() => publicClient.getBalance({ address, ...(blockNumber === undefined ? {} : { blockNumber }) })),
    sponsor: async () => (l.record.revision >= SPONSOR_REVISION ? ((await readNow(l, "PlayerVault", "sponsor")) as Address) : null),
    maxFeePerGas: async () => {
      await l.actor.rig.refreshFees();
      return l.actor.rig.feeFields().maxFeePerGas;
    },
    send: async (to, wei) => {
      const { hash, receipt } = await send(l.actor, l.log, transfer(to, wei));
      return { hash, blockNumber: receipt.blockNumber };
    },
  };
}

/**
 * Sends the treasury's TEL to the faucet account, which pays the new players' claims. The treasury key signs and no other,
 * so the relayer's and the faucet's nonce lines are untouched and the server may run. There is no address argument.
 */
export async function recycleRake(target: LaunchTarget, dryRun: boolean, print: Print, connect = recycleChain): Promise<void> {
  const address = loadRecord(target).roles.treasury;
  const chain = await connect(target);
  const faucet = helperAddress(target, "faucet");
  const refusal = recycleRefusal(faucet, await chain.sponsor());
  if (refusal !== null) throw new Error(refusal);
  const unit = displayUnitFor(ADIRI.chainId);
  const shown = (wei: bigint): string => `${formatEther(wei)} test TEL (${formatUnitAmount(wei, unit)} chips)`;
  const balances = async (blockNumber?: bigint): Promise<bigint> => {
    const [treasury, held] = await Promise.all([chain.balance(address, blockNumber), chain.balance(faucet, blockNumber)]);
    print(`treasury ${address} holds ${shown(treasury)}`);
    print(`faucet ${faucet} holds ${shown(held)}`);
    return treasury;
  };
  const held = await balances();
  const wei = recycleAmount(held, await chain.maxFeePerGas());
  if (wei === 0n) return print("The treasury's balance does not cover the gas of a transfer. Nothing was sent.");
  if (dryRun) return print(`Would send ${shown(wei)} from the treasury to the faucet. Dry run: nothing was sent.`);
  print(`Sending ${shown(wei)} from the treasury to the faucet`);
  const { hash, blockNumber } = await chain.send(faucet, wei);
  print(`Done in block ${blockNumber} (${hash})`);
  await balances(blockNumber);
}

/** With the server stopped: rake to the treasury, hand fees to the relayer, for every table. */
export async function sweep(target: LaunchTarget, serverStopped: boolean, print: Print, closed: ReadonlySet<number> = new Set()): Promise<void> {
  for (const line of SWEEP_HELP) print(line);
  const l = await open(target, "relayer");
  const { publicClient, address, guard } = l.actor.signer;
  const pending = await guard(() => publicClient.getTransactionCount({ address, blockTag: "pending" }));
  const mined = await guard(() => publicClient.getTransactionCount({ address, blockTag: "latest" }));
  const openHands: OpenHand[] = [];
  for (const { id } of l.record.tables) {
    const hand = (await readNow(l, "HandLedger", "openHandOf", [id])) as bigint;
    const replacedBy = l.record.tables.find((t) => t.config.replaces === id)?.id;
    if (hand !== 0n) openHands.push({ table: id, hand, closed: closed.has(id), ...(replacedBy === undefined ? {} : { replacedBy }) });
  }
  const refusal = sweepRefusal({ serverStopped, mined, pending, openHands });
  if (refusal !== null) throw new Error(refusal);
  for (const { id } of l.record.tables) {
    const rake = (await readNow(l, "HandLedger", "unsweptRake", [id])) as bigint;
    const fees = (await readNow(l, "HandLedger", "unclaimedHandFees", [id])) as bigint;
    if (rake === 0n && fees === 0n) {
      print(`Table ${id}: no rake to sweep and no hand fees to claim`);
      continue;
    }
    print(`Table ${id}: sending ${formatEther(rake)} TEL of rake to the treasury ${l.record.roles.treasury} and ${formatEther(fees)} TEL of hand fees to the relayer ${address}`);
    const env: MoneyEnv = { deployment: deploymentOf(l.record, id), relayer: l.actor, players: [], log: l.log, client: publicClient, chainId: ADIRI.chainId, print };
    const sentBefore = l.log.txs.length;
    await sweepRake(env);
    await claimHandFees(env);
    const block = BigInt(l.log.txs.at(-1)?.record.blockNumber ?? 0);
    const left = ((await readAt(l, block, "HandLedger", "unsweptRake", [id])) as bigint) + ((await readAt(l, block, "HandLedger", "unclaimedHandFees", [id])) as bigint);
    if (left !== 0n) throw new Error(`table ${id} still holds ${left} wei of rake and hand fees after the sweep`);
    print(`Table ${id}: done in block ${block} (${l.log.txs.slice(sentBefore).map((t) => t.record.hash).join(", ")}); nothing is left to sweep or claim`);
  }
  print("Next: npm run launch:recycle-rake sends what the treasury holds to the faucet account, which pays new players' claims.");
}
