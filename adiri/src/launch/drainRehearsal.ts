// The fork rehearsal's proofs of launch:drain and of a move to a new deployment. Fork only: it signs with the run's own keys.
import { copyFileSync, cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { keccak256, type Abi, type Address, type PublicClient } from "viem";
import { seedTypedData } from "@telcoinpoker/shared";
import { ADIRI } from "../network.js";
import { loadAllArtifacts } from "../table/artifacts.js";
import { lobbyOf, seatedAt, stackAt, type ChainReader } from "../table/browser/chainView.js";
import { makeActor, RunLog, send, type Actor } from "../table/chain.js";
import { GAS } from "../table/config.js";
import type { Deployment } from "../table/deploy.js";
import { buyIn, deposit, domainOf, type MoneyEnv, type PlayerCtx } from "../table/driverMoney.js";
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
  await sitWith(deploymentOf(record, slot.tableId), client, relayer, wallet, 0, config.minBuyInWei, print);
  print(`bot-${slot.bot} deposited ${2n * config.minBuyInWei} wei and sat down at table ${slot.tableId} with ${config.minBuyInWei} wei`);
}

/** Deposits twice the buy-in and buys in once, so that the owner has both a stack and a lobby balance. */
async function sitWith(deployment: Deployment, client: PublicClient, relayer: Actor, wallet: Actor, seat: number, buyInWei: bigint, print: (line: string) => void): Promise<PlayerCtx> {
  const player: PlayerCtx = { index: seat, wallet, session: privateKeyToAccount(generatePrivateKey()), nextNonce: BigInt(Date.now()) };
  const env: MoneyEnv = { deployment, relayer, players: [player], log: new RunLog(), client, chainId: ADIRI.chainId, print };
  await deposit(env, player, 2n * buyInWei, true);
  await buyIn(env, player, seat, buyInWei);
  return player;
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
  /** A second ordinary player. It and the holder stay seated at a table of the first deployment, with a hand open. */
  other: Actor;
  /** The first deployment's relayer, for seating them; `keysAfter` is where `redeploy` moves its key folder. */
  relayer: Actor;
  keysAfter: string;
  /** Runs `launch:clear-seats --server-stopped` on this fork; throws unless it exits 0. */
  clear: (flags: readonly string[]) => Promise<string>;
}

const SEATED_TABLE = 1;

/** The server is stopped. Money left in the first vault, or in a seat, can still be taken out after the second deployment is running. */
export async function proveMove({ target, client, print, expect, holder, holderWei, redeploy, serve, other, relayer, keysAfter, clear }: MoveProof): Promise<void> {
  const first = loadRecord(target);
  const vault = { address: first.contracts.vault, abi: loadAllArtifacts().PlayerVault.abi as Abi };
  const ledger = { address: first.contracts.ledger, abi: loadAllArtifacts().HandLedger.abi as Abi };
  const owner = holder.signer.address;
  const lobbyOfOwner = async (of: Address): Promise<bigint> => (await client.readContract({ ...vault, functionName: "lobbyBalance", args: [of] })) as bigint;
  const lobby = (): Promise<bigint> => lobbyOfOwner(owner);
  const log = new RunLog();
  await send(holder, log, { kind: "deposit", to: vault.address, abi: vault.abi, functionName: "deposit", args: [], gas: GAS.deposit, value: holderWei });

  // Two ordinary players sit down, and a hand is opened and left open: what a server that stopped mid-hand leaves behind.
  const players = [holder, other];
  const buyInWei = first.tables.find((t) => t.id === SEATED_TABLE)!.config.minBuyInWei;
  const deployment = deploymentOf(first, SEATED_TABLE);
  const sessions: PlayerCtx["session"][] = [];
  for (const [seat, player] of players.entries()) sessions.push((await sitWith(deployment, client, relayer, player, seat, buyInWei, print)).session);
  const reader: ChainReader = { client, deployment };
  const stacksNow = (): Promise<bigint[]> =>
    Promise.all(players.map(async (p) => {
      const seat = await seatedAt(reader, p.signer.address);
      return seat.seated ? await stackAt(reader, seat.seat) : 0n;
    }));
  const beforeHand = await stacksNow();
  const handId = 1_000_000n;
  const onLedger = (functionName: string, args: readonly unknown[], gas: bigint) => send(relayer, log, { kind: functionName, to: ledger.address, abi: ledger.abi, functionName, args, gas });
  await onLedger("openHand", [SEATED_TABLE, handId, keccak256(generatePrivateKey())], GAS.openHand);
  // The hand is taken as far as its blinds, so that a void has a hand fee and committed chips to give back.
  const domain = domainOf({ deployment, relayer, players: [], log, client, chainId: ADIRI.chainId, print });
  const playerSeeds = players.map(() => generatePrivateKey());
  const sigs = await Promise.all(sessions.map((session, seat) => session.signTypedData(seedTypedData(domain, { table: SEATED_TABLE, handId, seat, playerSeed: playerSeeds[seat]! }))));
  await onLedger("startHand", [handId, playerSeeds, sigs], GAS.startHand);
  // Heads-up on a new table: the button is seat 0, which posts the small blind.
  for (const seat of [0, 1]) await onLedger("postBlind", [handId, seat], GAS.postBlind);

  await redeploy();
  const second = loadRecord(target);
  expect(second.contracts.vault !== first.contracts.vault && second.contracts.ledger !== first.contracts.ledger && second.roles.relayer !== first.roles.relayer, "the second deployment has new contracts and a new relayer");
  await serve();

  const depositors = [...new Set(((await client.getContractEvents({ ...vault, eventName: "Deposited", fromBlock: first.deploymentBlock })) as unknown as { args: { owner: Address } }[]).map((l) => l.args.owner))];
  const look = async (): Promise<{ lobbies: bigint[]; stacks: bigint[]; wallets: bigint[]; hand: bigint; nonce: number; heldWei: bigint }> => ({
    lobbies: await Promise.all(depositors.map(lobbyOfOwner)),
    stacks: await stacksNow(),
    wallets: await Promise.all(players.map((p) => client.getBalance({ address: p.signer.address }))),
    hand: (await client.readContract({ ...ledger, functionName: "openHandOf", args: [SEATED_TABLE] })) as bigint,
    nonce: await client.getTransactionCount({ address: relayer.signer.address }),
    // Freeing a seat moves its stack from the ledger to the vault, so the two are counted together.
    heldWei: (await client.getBalance({ address: vault.address })) + (await client.getBalance({ address: ledger.address })),
  });
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a, (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v)) === JSON.stringify(b, (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v));
  const seated = await look();
  expect(
    seated.hand === handId && beforeHand.every((s) => s === buyInWei) && seated.stacks.every((s, i) => s < beforeHand[i]!),
    `before clear-seats two players sat with ${buyInWei} wei each at the first deployment's table ${SEATED_TABLE}, and hand ${handId} is open with its blinds posted (stacks now ${seated.stacks.join(" and ")} wei)`,
  );

  const old = ["--record", target.recordFile.replace(/\.json$/, `.${first.deploymentBlock}.json`), "--dir", keysAfter];
  const dry = await clear([...old, "--dry-run"]);
  expect(dry.includes(`hand ${handId} open in phase 3; voidHand is permitted in about`) && dry.includes("Nobody wins the pot.") && players.every((p) => dry.includes(p.signer.address)) && same(await look(), seated), "clear-seats --dry-run names the open hand, what ending it does and both seats, and sends nothing");
  await clear(old);
  const cleared = await look();
  expect(cleared.hand === 0n && cleared.stacks.every((s) => s === 0n) && !(await seatedAt(reader, owner)).seated && !(await seatedAt(reader, other.signer.address)).seated, "clear-seats voided the open hand and both seats are empty");
  const gains = depositors.map((d, i) => ({ d, gain: cleared.lobbies[i]! - seated.lobbies[i]! }));
  expect(players.every((p, i) => gains.find((g) => g.d === p.signer.address)?.gain === beforeHand[i]), "each seated player's lobby balance in the first vault grew by exactly its stack before the hand, to the wei, the blind and hand fee returned");
  expect(gains.every((g) => g.gain === 0n || players.some((p) => p.signer.address === g.d)), `no other lobby balance of the first vault changed (${depositors.length} depositors read)`);
  expect(same([cleared.wallets, cleared.heldWei], [seated.wallets, seated.heldWei]), "clear-seats sent no TEL to a player, and the first vault and ledger together hold what they held");

  const second_ = other.signer.address;
  const othersHeld = await lobbyOfOwner(second_);
  await send(other, log, { kind: "withdraw", to: vault.address, abi: vault.abi, functionName: "withdraw", args: [othersHeld], gas: GAS.withdraw });
  expect(othersHeld === 2n * buyInWei && (await lobbyOfOwner(second_)) === 0n, `the second player's own withdrawal from the first vault paid ${othersHeld} wei`);
  const held = await lobby();
  const walletBefore = await client.getBalance({ address: owner });
  const { receipt } = await send(holder, log, { kind: "withdraw", to: vault.address, abi: vault.abi, functionName: "withdraw", args: [held], gas: GAS.withdraw });
  const gained = (await client.getBalance({ address: owner })) - walletBefore + receipt.gasUsed * receipt.effectiveGasPrice;
  expect(held === holderWei + 2n * buyInWei && gained === held && (await lobby()) === 0n, `after the move the first vault still paid its ${held} wei lobby balance, the cleared stack in it, to the owner`);
  print(`Move: first vault ${first.contracts.vault} (paused), second vault ${second.contracts.vault}`);
}
