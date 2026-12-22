import { createTestClient, encodeFunctionData, http, type Abi, type Address, type Hex, type PublicClient, type Transport } from "viem";
import { limitedTransport } from "../client.js";
import { FORK_RPC_URL, type Mode } from "../mode.js";
import { adiriChain } from "../network.js";
import { Rig, type Confirmed } from "../rig.js";
import type { TxRecord } from "../results.js";
import { createSigner, type Signer } from "../signer.js";

/** A signing key with its own nonce line. createSigner reads eth_chainId first and refuses any chain but the preset's. */
export interface Actor {
  name: string;
  signer: Signer;
  rig: Rig;
}

/** The fork is local, so it needs no public-RPC rate limit; the real chain always goes through the limiter. */
export function transportFor(mode: Mode): Transport | undefined {
  return mode === "fork" ? http(FORK_RPC_URL, { retryCount: 0, timeout: 60_000 }) : undefined;
}

export async function makeActor(name: string, key: Hex, mode: Mode): Promise<Actor> {
  const transport = transportFor(mode);
  const signer = await createSigner({ mode, key, ...(transport !== undefined ? { transport } : {}) });
  const rig = new Rig(signer);
  await rig.resync();
  await rig.refreshFees();
  return { name, signer, rig };
}

export function forkTestClient(): ReturnType<typeof createTestClient> {
  return createTestClient({ chain: adiriChain, mode: "anvil", transport: limitedTransport(FORK_RPC_URL) });
}

export interface LoggedTx {
  kind: string;
  /** Hand id for hand transactions. */
  hand: bigint | undefined;
  from: Address;
  gasUsed: bigint;
  record: TxRecord;
}

/** Every transaction of the run, in the order it was confirmed. The audit receives the counts of this log. */
export class RunLog {
  readonly txs: LoggedTx[] = [];

  add(kind: string, actor: Actor, confirmed: Confirmed, hand?: bigint): void {
    this.txs.push({ kind, hand, from: actor.signer.address, gasUsed: confirmed.receipt.gasUsed, record: confirmed.record });
  }

  countsByKind(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const tx of this.txs) counts[tx.kind] = (counts[tx.kind] ?? 0) + 1;
    return counts;
  }

  hashes(): Hex[] {
    return this.txs.map((t) => t.record.hash as Hex);
  }
}

export interface Call {
  kind: string;
  hand?: bigint;
  to: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  gas: bigint;
  value?: bigint;
}

/** An empty function name is a plain TEL transfer. */
function toRequest(call: Call): { to: Address; data?: Hex; gas: bigint; value?: bigint } {
  const data = call.functionName === "" ? undefined : encodeFunctionData({ abi: call.abi, functionName: call.functionName, args: call.args });
  return { to: call.to, ...(data !== undefined ? { data } : {}), gas: call.gas, ...(call.value !== undefined ? { value: call.value } : {}) };
}

function requireOk(call: Call, confirmed: Confirmed): void {
  if (confirmed.receipt.status !== "success") {
    throw new Error(`${call.kind} (${call.functionName}) reverted: ${confirmed.hash}`);
  }
}

/** Sends one call and waits for its receipt (the confirmed-play rule). Throws if it reverted. */
export async function send(actor: Actor, log: RunLog, call: Call): Promise<Confirmed> {
  await actor.rig.refreshFees();
  const confirmed = await actor.rig.confirm(await actor.rig.send(toRequest(call)));
  log.add(call.kind, actor, confirmed, call.hand);
  requireOk(call, confirmed);
  return confirmed;
}

/** Operator-only runs: several calls back to back from one key, confirmed in order. The nonce line fixes their order. */
export async function sendBatch(actor: Actor, log: RunLog, calls: readonly Call[]): Promise<Confirmed[]> {
  const confirmed = await actor.rig.pipeline(calls.map(toRequest));
  confirmed.forEach((c, i) => {
    const call = calls[i] as Call;
    log.add(call.kind, actor, c, call.hand);
  });
  confirmed.forEach((c, i) => requireOk(calls[i] as Call, c));
  return confirmed;
}
