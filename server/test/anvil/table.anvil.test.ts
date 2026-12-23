// Full table service against a real chain: a local anvil with the three contracts deployed from the forge artifacts.
// Skipped unless ANVIL=1. Run: ANVIL=1 npm run test:anvil -w @telcoinpoker/server
import { handLedgerAbi, playerVaultAbi } from "@telcoinpoker/shared";
import { parseEther, type Address, type Hash } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config";
import { createDb, migrate } from "../../src/db";
import { buildApp } from "../../src/http/app";
import { playersRepo } from "../../src/repos/players";
import { startTableService } from "../../src/table/service";
import { highS, until } from "../table/harness";
import { CHAIN_ID, deploy, newRoles, startAnvil, type Anvil } from "./chain";
import { WsClient } from "./wsClient";

const RUN = process.env.ANVIL === "1";
const ORIGIN = "http://localhost:3000";
const TABLE = 1;
const DEPOSIT = parseEther("5");
const BUY_IN = parseEther("2");
const MIN_HANDS = 6;
const LONG = 8 * 60_000;
const quiet = { warn: () => undefined, error: () => undefined };

const cleanup: { anvil?: Anvil; app?: Awaited<ReturnType<typeof buildApp>>; clients: WsClient[] } = { clients: [] };
afterAll(async () => {
  for (const c of cleanup.clients) c.close();
  await cleanup.app?.close();
  cleanup.anvil?.stop();
});

describe.skipIf(!RUN)("table service on a local anvil", () => {
  it(
    "plays real hands over WebSockets, with a leave mid-hand, and the chain adds up",
    async () => {
      const anvil = (cleanup.anvil = await startAnvil());
      const { publicClient } = anvil;
      const roles = await newRoles(anvil);
      const deployed = await deploy(anvil, roles);

      // Three players: fresh funded keys. Bob is listed as a house bot, which labels his seat and changes nothing else.
      const names = ["alice", "bob", "carol"];
      const owners: PrivateKeyAccount[] = names.map(() => privateKeyToAccount(generatePrivateKey()));
      const db = createDb("pglite:memory");
      await migrate(db);
      const config = loadConfig({
        DATABASE_URL: "pglite:memory",
        WEB_ORIGIN: ORIGIN,
        TELCOIN_NETWORK: "adiri",
        TABLE_RPC_URL: anvil.url,
        TABLE_IDS: String(TABLE),
        HOUSE_BOTS: `${TABLE}:${owners[1]?.address}`,
        HAND_LEDGER_ADDRESS: deployed.handLedger,
        PLAYER_VAULT_ADDRESS: deployed.playerVault,
        COMPLIANCE_REGISTRY_ADDRESS: deployed.complianceRegistry,
        RELAYER_PRIVATE_KEY: roles.relayerKey,
        TABLE_SEED_WAIT_SECONDS: "20",
        TABLE_HAND_GAP_SECONDS: "0.2",
        TABLE_IDLE_POLL_SECONDS: "0.3",
        TABLE_POLL_SECONDS: "0.25",
      });
      const service = await startTableService(config, db, quiet);
      if (service === null) throw new Error("the table service is off");
      const app = (cleanup.app = await buildApp({ config, db, tables: service.routes, health: service.health }));
      await app.listen({ host: "127.0.0.1", port: 0 });
      const address = app.server.address();
      if (address === null || typeof address === "string") throw new Error("no port");
      const wsUrl = `ws://127.0.0.1:${address.port}/ws`;

      const relayer = privateKeyToAccount(roles.relayerKey).address;
      const ready = async () => (await app.inject({ method: "GET", url: "/readyz" })).json() as Record<string, unknown>;
      await expect.poll(async () => (await ready()).relayerBalanceWei).toMatch(/^[1-9][0-9]*$/);
      expect(await ready()).toMatchObject({ ok: true, database: true, tables: [{ table: TABLE, state: "running" }], relayerAddress: relayer, relayerLow: false });

      // Each gets funds, a lobby deposit with a session key and a claimed username.
      const sessions: PrivateKeyAccount[] = names.map(() => privateKeyToAccount(generatePrivateKey()));
      const players = playersRepo(db);
      const fees: bigint[] = [];
      const wait = async (hash: Hash): Promise<void> => {
        const r = await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 200 });
        expect(r.status).toBe("success");
        fees.push(r.gasUsed * r.effectiveGasPrice);
      };
      const before: bigint[] = [];
      for (const [i, owner] of owners.entries()) {
        await anvil.fund(owner.address, parseEther("10"));
        before.push(await publicClient.getBalance({ address: owner.address }));
        await players.createProfile(owner.address, names[i] as string, "US");
        const expiry = BigInt(Math.floor(Date.now() / 1000) + 86_400);
        await wait(
          await anvil.wallet(owner).writeContract({
            address: deployed.playerVault, abi: playerVaultAbi, functionName: "depositAndAuthorize",
            args: [sessions[i]?.address as Address, expiry], value: DEPOSIT, account: owner, chain: anvil.chain,
          }),
        );
      }

      const clients = names.map(
        (name, i) => new WsClient(name, owners[i] as PrivateKeyAccount, sessions[i] as PrivateKeyAccount, wsUrl, ORIGIN, CHAIN_ID, deployed.handLedger),
      );
      cleanup.clients.push(...clients);
      for (const c of clients) c.open();
      await until(() => clients.every((c) => c.authed), "every client to prove its session key", 30_000);
      for (const [i, c] of clients.entries()) await c.buyIn(i, BUY_IN);
      await until(() => (clients[0]?.state?.seats.length ?? 0) === 3, "three seats on the chain", 60_000);
      const [alice, bob, carol] = clients as [WsClient, WsClient, WsClient];
      expect(alice.state?.houseBots).toBe(1);
      expect(alice.state?.seats.map((s) => s.bot)).toEqual([false, true, false]);
      // From here on Carol sends each seed signed in the high-s form first, which the contract would refuse in startHand.
      carol.rewriteSeedSignature = highS;

      // Bob leaves while a hand is being played.
      await until(() => (alice.state?.handsPlayed ?? 0) >= 2 && alice.state?.hand?.stage === "betting", "a hand in progress", LONG);
      await bob.leave();
      await until(() => (alice.state?.handsPlayed ?? 0) >= MIN_HANDS && (alice.state?.seats.length ?? 9) === 2, `${MIN_HANDS} hands and bob gone`, LONG);

      // Everyone else leaves too, then withdraws.
      await alice.leave();
      await carol.leave();
      const read = <T>(functionName: "seatOfOwner" | "openHandOf" | "unsweptRake" | "unclaimedHandFees", args: readonly unknown[]): Promise<T> =>
        publicClient.readContract({ address: deployed.handLedger, abi: handLedgerAbi, functionName, args } as never) as Promise<T>;
      await until(() => alice.state?.seats.length === 0 && alice.state?.hand === null, "an empty table", LONG);
      expect(await read<bigint>("openHandOf", [TABLE])).toBe(0n);

      // Chain facts, read straight from the contracts.
      const ledgerBalance = await publicClient.getBalance({ address: deployed.handLedger });
      const unswept = await read<bigint>("unsweptRake", [TABLE]);
      const unclaimed = await read<bigint>("unclaimedHandFees", [TABLE]);
      expect(unclaimed).toBeGreaterThan(0n); // every settled hand left the table its hand fee
      expect(ledgerBalance).toBe(unswept + unclaimed);
      const lobbies = await Promise.all(
        owners.map((o) => publicClient.readContract({ address: deployed.playerVault, abi: playerVaultAbi, functionName: "lobbyBalance", args: [o.address] })),
      );
      expect(await publicClient.getBalance({ address: deployed.playerVault })).toBe(lobbies.reduce((s, x) => s + x, 0n));

      const from = 0n;
      const opened = await publicClient.getContractEvents({ address: deployed.handLedger, abi: handLedgerAbi, eventName: "HandOpened", fromBlock: from });
      const settled = await publicClient.getContractEvents({ address: deployed.handLedger, abi: handLedgerAbi, eventName: "HandSettled", fromBlock: from });
      const voided = await publicClient.getContractEvents({ address: deployed.handLedger, abi: handLedgerAbi, eventName: "HandVoided", fromBlock: from });
      const done = new Set([...settled, ...voided].map((e) => e.args.handId));
      expect(opened.length).toBeGreaterThanOrEqual(MIN_HANDS);
      expect(opened.every((e) => done.has(e.args.handId))).toBe(true);
      expect(settled.length).toBeGreaterThanOrEqual(MIN_HANDS);

      // Sweep rake and claim the hand fees once (stop), withdraw, and balance the wallets.
      await service.stop();
      expect(await publicClient.getBalance({ address: deployed.handLedger })).toBe(0n);
      const swept = await publicClient.getBalance({ address: roles.treasury.address });
      expect(swept).toBe(unswept);
      const claims = await publicClient.getContractEvents({ address: deployed.handLedger, abi: handLedgerAbi, eventName: "HandFeesClaimed", fromBlock: 0n });
      const claimed = claims.reduce((s, e) => s + (e.args.amount ?? 0n), 0n);
      expect(claimed).toBeGreaterThanOrEqual(unclaimed); // stop claimed what was left; an earlier sweep may have claimed more
      expect(await read<bigint>("unclaimedHandFees", [TABLE])).toBe(0n);
      for (const [i, owner] of owners.entries()) {
        const balance = lobbies[i] as bigint;
        if (balance > 0n) {
          await wait(
            await anvil.wallet(owner).writeContract({ address: deployed.playerVault, abi: playerVaultAbi, functionName: "withdraw", args: [balance], account: owner, chain: anvil.chain }),
          );
        }
      }
      expect(await publicClient.getBalance({ address: deployed.playerVault })).toBe(0n);
      let walletDelta = 0n;
      for (const [i, owner] of owners.entries()) walletDelta += (await publicClient.getBalance({ address: owner.address })) - (before[i] as bigint);
      const totalFees = fees.reduce((s, f) => s + f, 0n);
      expect(totalFees).toBeGreaterThan(0n);
      // Wallets lose their own gas, the rake and the hand fees; the relayer (not one of the three players) holds the fees.
      expect(walletDelta + totalFees + swept + claimed).toBe(0n);
      const refusedSeed = "AUTH_FAILED: The seed is not signed by your session key.";
      expect(carol.errors.filter((e) => e === refusedSeed).length).toBeGreaterThanOrEqual(2);
      for (const c of clients) expect(c.errors.filter((e) => !e.startsWith("STALE") && !(c === carol && e === refusedSeed))).toEqual([]);
    },
    LONG + 120_000,
  );
});
