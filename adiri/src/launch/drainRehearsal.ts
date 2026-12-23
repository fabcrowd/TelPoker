// The fork rehearsal's proofs of launch:drain and of a move to a new deployment. Fork only: it signs with the run's own keys.
import { copyFileSync, cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Abi, Address, PublicClient } from "viem";
import { ADIRI } from "../network.js";
import { loadAllArtifacts } from "../table/artifacts.js";
import { lobbyOf, seatedAt, stackAt, type ChainReader } from "../table/browser/chainView.js";
import { makeActor, RunLog, send, type Actor } from "../table/chain.js";
import { GAS } from "../table/config.js";
import { buyIn, deposit, type MoneyEnv, type PlayerCtx } from "../table/driverMoney.js";
import { addressOf } from "../table/keys.js";
import { botSlots } from "./config.js";
import { DEFAULT_DRAIN_GROUPS, drainKeys } from "./drainPlan.js";
import { botKeyName, loadLaunchKey } from "./keys.js";
import type { LaunchTarget } from "./paths.js";
import { deploymentOf, loadRecord, type LaunchRecord } from "./record.js";

type Expect = (ok: boolean, what: string) => void;

interface Holding {
  name: string;
  address: Address;
  wallet: bigint;
  lobby: bigint;
  /** Stacks in seats, and how many seats. */
  stack: bigint;
  seats: number;
  nonce: number;
}

const readersOf = (client: PublicClient, record: LaunchRecord): ChainReader[] => record.tables.map((t) => ({ client, deployment: deploymentOf(record, t.id) }));

async function holdings(target: LaunchTarget, client: PublicClient, record: LaunchRecord): Promise<Holding[]> {
  const readers = readersOf(client, record);
  const all: Holding[] = [];
  for (const name of drainKeys(DEFAULT_DRAIN_GROUPS, record.tables)) {
    const address = addressOf(loadLaunchKey(target.keyDir, name));
    let stack = 0n;
    let seats = 0;
    for (const reader of readers) {
      const seat = await seatedAt(reader, address);
      if (!seat.seated) continue;
      seats += 1;
      stack += await stackAt(reader, seat.seat);
    }
    all.push({ name, address, wallet: await client.getBalance({ address }), lobby: await lobbyOf(readers[0] as ChainReader, address), stack, seats, nonce: await client.getTransactionCount({ address }) });
  }
  return all;
}

/** The first house bot deposits and sits at its table, as a stopped bot process leaves it. The server must be stopped: the relayer sends. */
async function seatOneBot(target: LaunchTarget, client: PublicClient, record: LaunchRecord, print: (line: string) => void): Promise<void> {
  const slot = botSlots(record.tables)[0];
  const config = record.tables.find((t) => t.id === slot?.tableId)?.config;
  if (slot === undefined || config === undefined) throw new Error("the launch config has no house bot to seat");
  const wallet = await makeActor("the bot", loadLaunchKey(target.keyDir, botKeyName(slot.bot)), "fork");
  const relayer = await makeActor("relayer", loadLaunchKey(target.keyDir, "relayer"), "fork");
  const player: PlayerCtx = { index: 0, wallet, session: privateKeyToAccount(generatePrivateKey()), nextNonce: BigInt(Date.now()) };
  const env: MoneyEnv = { deployment: deploymentOf(record, slot.tableId), relayer, players: [player], log: new RunLog(), client, chainId: ADIRI.chainId, print };
  await deposit(env, player, 2n * config.minBuyInWei, true);
  await buyIn(env, player, 0, config.minBuyInWei);
  print(`bot-${slot.bot} deposited ${2n * config.minBuyInWei} wei and sat down at table ${slot.tableId} with ${config.minBuyInWei} wei`);
}

export interface DrainProof {
  target: LaunchTarget;
  client: PublicClient;
  print: (line: string) => void;
  expect: Expect;
  /** A fresh address that sends nothing, so that its balance is what it received. */
  returnTo: Address;
  /** Another deployment's keys, and a folder to set up with them and this record. */
  otherKeys: string;
  wrongDir: string;
  /** Runs `launch:drain` with --return-to, on this fork unless another folder is named; throws on another exit code. */
  drain: (flags: readonly string[], code: 0 | 1, over?: { to?: Address; fork?: string }) => Promise<string>;
}

const text = (all: readonly Holding[]): string => JSON.stringify(all, (_key, v: unknown) => (typeof v === "bigint" ? String(v) : v));

const STOPPED = ["--server-stopped", "--bots-stopped", "--admin-stopped"];

export async function proveDrain({ target, client, print, expect, returnTo, drain, otherKeys, wrongDir }: DrainProof): Promise<void> {
  const record = loadRecord(target);
  await seatOneBot(target, client, record, print);
  const before = await holdings(target, client, record);
  expect(before.some((h) => h.seats === 1 && h.lobby > 0n && h.stack > 0n), "a bot has a seat and a lobby balance before the drain");
  expect(before.every((h) => h.wallet > 0n), `every drained key holds TEL before the drain (${before.map((h) => h.name).join(", ")})`);

  /** One refused run: its exit code, its message, and every drained key as it was. */
  const refused = async (what: string, says: RegExp, flags: readonly string[], over?: { to?: Address; fork?: string }): Promise<void> => {
    const output = await drain(flags, 1, over);
    expect(says.test(output) && text(await holdings(target, client, record)) === text(before), `drain refuses ${what} and sends nothing: ${says.exec(output)?.[0] ?? "THE MESSAGE IS MISSING"}`);
  };
  await refused("a run without --bots-stopped", /say that the bots are stopped with --bots-stopped\. Nothing was sent\./, ["--server-stopped", "--admin-stopped"]);
  await refused("a contract as --return-to", /--return-to 0x[0-9a-fA-F]{40} is a contract of this deployment\. Nothing was sent\./, STOPPED, { to: record.contracts.vault });
  mkdirSync(wrongDir, { recursive: true });
  cpSync(otherKeys, join(wrongDir, "keys"), { recursive: true });
  copyFileSync(target.recordFile, join(wrongDir, "deployment.adiri.json"));
  await refused("another deployment's key folder", /the relayer key in .* belongs to 0x[0-9a-fA-F]{40}, but the deployment's relayer is 0x[0-9a-fA-F]{40}/, STOPPED, { fork: wrongDir });
  const startBlock = await client.getBlockNumber({ cacheTime: 0 });
  await drain([...STOPPED, "--dry-run"], 0);
  // The fork mines on a timer, so a new block says nothing: each key's nonce and balances do.
  expect(text(await holdings(target, client, record)) === text(before), "drain --dry-run sent nothing from any key and moved nothing");

  await drain(STOPPED, 0);
  const after = await holdings(target, client, record);
  // Every transaction the drained keys sent, for the gas they paid.
  const mine = new Set(before.map((h) => h.address.toLowerCase()));
  let fees = 0n;
  const last = new Map<string, { to: string; maxFee: bigint; price: bigint }>();
  for (let n = startBlock + 1n; n <= (await client.getBlockNumber({ cacheTime: 0 })); n++) {
    const { transactions } = await client.getBlock({ blockNumber: n, includeTransactions: true });
    for (const tx of transactions) {
      const from = tx.from.toLowerCase();
      if (!mine.has(from)) continue;
      const receipt = await client.getTransactionReceipt({ hash: tx.hash });
      fees += receipt.gasUsed * receipt.effectiveGasPrice;
      last.set(from, { to: (tx.to ?? "").toLowerCase(), maxFee: tx.maxFeePerGas ?? 0n, price: receipt.effectiveGasPrice });
    }
  }
  for (const h of after) {
    const sent = last.get(h.address.toLowerCase());
    // The transfer offers the whole balance less 21000 gas at the highest price it would pay; what it paid under that stays.
    const dust = sent === undefined ? -1n : GAS.transfer * (sent.maxFee - sent.price);
    expect(sent?.to === returnTo.toLowerCase() && h.wallet === dust, `${h.name}: the wallet keeps ${h.wallet} wei, exactly 21000 x (offered ${sent?.maxFee} - paid ${sent?.price}) wei per gas`);
    expect(h.lobby === 0n && h.seats === 0, `${h.name}: lobby balance 0 and no seat`);
  }
  const held = before.reduce((sum, h) => sum + h.wallet + h.lobby + h.stack, 0n);
  const left = after.reduce((sum, h) => sum + h.wallet, 0n);
  const received = await client.getBalance({ address: returnTo });
  expect(received === held - fees - left, `the return address received ${received} wei = ${held} held - ${fees} gas - ${left} left behind`);
}

export interface MoveProof {
  target: LaunchTarget;
  client: PublicClient;
  print: (line: string) => void;
  expect: Expect;
  /** A wallet without a seat that leaves TEL in the first vault and takes it out after the move. */
  holder: Actor;
  holderWei: bigint;
  /** Pauses the first deployment, makes new keys and deploys over the record with --again; returns the new keys for the leak check. */
  redeploy: () => Promise<void>;
  /** Starts a server on the new deployment, checks it and stops it. */
  serve: () => Promise<void>;
}

/** The server is stopped. Money left in the first vault can still be taken out after the second deployment is running. */
export async function proveMove({ target, client, print, expect, holder, holderWei, redeploy, serve }: MoveProof): Promise<void> {
  const first = loadRecord(target);
  const vault = { address: first.contracts.vault, abi: loadAllArtifacts().PlayerVault.abi as Abi };
  const owner = holder.signer.address;
  const lobby = async (): Promise<bigint> => (await client.readContract({ ...vault, functionName: "lobbyBalance", args: [owner] })) as bigint;
  const log = new RunLog();
  await send(holder, log, { kind: "deposit", to: vault.address, abi: vault.abi, functionName: "deposit", args: [], gas: GAS.deposit, value: holderWei });
  await redeploy();
  const second = loadRecord(target);
  expect(second.contracts.vault !== first.contracts.vault && second.contracts.ledger !== first.contracts.ledger && second.roles.relayer !== first.roles.relayer, "the second deployment has new contracts and a new relayer");
  await serve();
  const held = await lobby();
  const walletBefore = await client.getBalance({ address: owner });
  const { receipt } = await send(holder, log, { kind: "withdraw", to: vault.address, abi: vault.abi, functionName: "withdraw", args: [held], gas: GAS.withdraw });
  const gained = (await client.getBalance({ address: owner })) - walletBefore + receipt.gasUsed * receipt.effectiveGasPrice;
  expect(held === holderWei && gained === holderWei && (await lobby()) === 0n, `after the move the first vault still paid its ${holderWei} wei lobby balance to the owner`);
  print(`Move: first vault ${first.contracts.vault} (paused), second vault ${second.contracts.vault}`);
}
