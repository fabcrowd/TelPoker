// Step 11, fork run only: the chain-only audit of everything the run did, over all the run's tables.
import type { Address, Hex } from "viem";
import { ADIRI } from "../../../network.js";
import { auditHead, fetchAuditInput, takeSnapshot } from "../../auditFetch.js";
import { auditTables, type TableReading, type TablesReport } from "../../auditTables.js";
import type { AuditConfig, AuditInput } from "../../auditTypes.js";
import { loadAllArtifacts } from "../../artifacts.js";
import { addressOf } from "../../keys.js";
import { seatsByOwner } from "../chainView.js";
import { scannedCounts } from "../finish.js";
import type { ForkChain } from "./forkStack.js";

export interface ForkAudit {
  report: TablesReport;
  input: AuditInput;
}

export interface ForkAuditArgs {
  chain: ForkChain;
  newcomer: Address;
  faucet: Address;
  claimHashes: readonly Hex[];
  /** Further players of the run besides the newcomer. */
  others: readonly Address[];
  /** Distinct hand numbers the pages showed, over all tables. */
  handsSeen: number;
}

async function readings(chain: ForkChain, players: readonly Address[], head: bigint): Promise<TableReading[]> {
  const client = chain.operator.signer.publicClient;
  const abi = loadAllArtifacts().HandLedger.abi;
  return Promise.all(chain.deployments.map(async (d, i) => {
    const onChain = (await client.readContract({ address: d.ledger, abi, functionName: "tableConfig", args: [d.table] })) as AuditConfig;
    const { smallBlind, bigBlind, rakeBps, rakeCap, maxBuyIn, maxSeats, handFee, actTimeout, seedTimeout, settleTimeout } = onChain;
    return {
      table: d.table,
      config: { smallBlind, bigBlind, rakeBps, rakeCap, maxBuyIn, maxSeats, handFee, actTimeout, seedTimeout, settleTimeout },
      handFee: chain.config.tables[i]?.handFeeWei ?? 0n,
      snapshot: await takeSnapshot(client, d, players, "final", head),
    };
  }));
}

export async function auditFork(args: ForkAuditArgs): Promise<ForkAudit> {
  const { chain } = args;
  const client = chain.operator.signer.publicClient;
  const first = chain.deployments[0];
  if (first === undefined) throw new Error("the run has no table");
  const bots = chain.roles.bots.map(addressOf);
  const players = [args.newcomer, ...args.others, ...bots];
  const head = await auditHead(client, first.relayer, chain.log.txs.map((t) => BigInt(t.record.blockNumber)));
  const tables = await readings(chain, players, head);
  const stacks = await Promise.all(chain.deployments.map((d) => seatsByOwner({ client, deployment: d }, players, head)));
  const zero = players.map(() => 0n);
  const balances = {
    // Read before anything was sent: the run's keys are new.
    walletBefore: zero,
    walletAfter: await Promise.all(players.map((a) => client.getBalance({ address: a, blockNumber: head }))),
    lobbyAfter: tables[0]?.snapshot.lobby ?? zero,
    stackAfter: players.map((_, i) => stacks.reduce((sum, s) => sum + (s[i] as bigint), 0n)),
    treasuryBefore: 0n,
    treasuryAfter: await client.getBalance({ address: chain.treasury, blockNumber: head }),
  };
  const fetched = await fetchAuditInput({
    client, deployment: first, players, runHashes: [...chain.log.hashes(), ...args.claimHashes], snapshots: [], balances,
    expected: { hands: 0, txCounts: {}, voidedHands: [], handFee: 0n }, expectedChainId: ADIRI.chainId, scanFrom: chain.startBlock, toBlock: head,
  });
  // The bot process and the faucet send transactions the runner did not log itself.
  const txCounts = scannedCounts({
    logged: chain.log.countsByKind(), known: chain.log.hashes(), txs: fetched.txs, logs: fetched.logs, addresses: fetched.addresses, outsiders: [...bots, args.faucet],
  });
  const input: AuditInput = { ...fetched, expected: { hands: args.handsSeen, txCounts, voidedHands: [], handFee: 0n, claimWei: chain.claimWei } };
  return { report: auditTables(input, tables), input };
}
