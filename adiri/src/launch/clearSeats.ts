// launch:clear-seats. The rescue's own decisions (nextStep) with no run keys, so that every seat is an outside one: it is only
// freed. runRescue itself is not used, because it funds keys, sweeps their wallets, sweeps rake and claims fees.
import { formatEther, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { createReadClient } from "../client.js";
import { capFees } from "../funded.js";
import { ADIRI } from "../network.js";
import { loadAllArtifacts } from "../table/artifacts.js";
import { outsideSeats } from "../table/browser/playClose.js";
import type { ChainReader } from "../table/browser/chainView.js";
import { forkTestClient, makeActor, RunLog, send, transportFor, type Actor, type Call } from "../table/chain.js";
import { advanceChainTime, type RpcRequester } from "../table/chainTime.js";
import { GAS } from "../table/config.js";
import { addressOf } from "../table/keys.js";
import { nextStep, secondsToWait, type RescueState, type RescueStep } from "../table/rescue.js";
import { GAS_VOID, readState } from "../table/rescueRun.js";
import type { ClearSeatsOptions } from "./clearSeatsPlan.js";
import { loadRecordedKey } from "./keys.js";
import { deploymentOf, loadRecord } from "./record.js";

const MAX_REFUSALS = 6;
/** A real-chain wait sleeps at most this long at a time, so the state is read again. */
const MAX_SLEEP_SECONDS = 30;
/** A node may count a transaction only some time after its receipt: the count is read this many more times, this far apart. */
const COUNT_REREADS = 5;
const COUNT_PAUSE_MS = 1_000;

/** Sends one call and waits for its receipt; `accepted` is called when the node took the transaction, so that its nonce is used. */
export type Submit = (call: Call, accepted: () => void) => Promise<void>;

export interface ClearSeatsDeps {
  client?: PublicClient;
  /** Builds the relayer's signer and returns how it sends one call; a dry run never asks for it. */
  connect?: (key: Hex) => Promise<Submit>;
  wait?: (seconds: number) => Promise<void>;
  /** Wall-clock pause before the nonce count is read again; unlike `wait` it never moves a fork's clock. */
  pause?: (ms: number) => Promise<void>;
}

interface Survey {
  reader: ChainReader;
  state: RescueState;
  seats: Awaited<ReturnType<typeof outsideSeats>>;
}

async function survey(reader: ChainReader, options: ClearSeatsOptions): Promise<Survey> {
  const [state, seats] = await Promise.all([readState(reader, [], options.target.mode), outsideSeats(reader, [])]);
  // Rake and hand fees are launch:sweep's: without them nextStep ends once the seats are free and no hand is open.
  return { reader, state: { ...state, unswept: 0n, unclaimedFees: 0n }, seats };
}

const moveOf = (phase: number): "timeout" | "voidHand" => (phase === 4 ? "timeout" : "voidHand");

const ENDING = [
  "  Ending it: in Betting each seat to act in turn checks where a check is legal and otherwise folds, as a live table's timeout does.",
  "  The hand is then voided: every chip committed to the hand, and the hand fee if it was charged, returns to its seat. Nobody wins the pot.",
];

const seatLines = (seats: Survey["seats"]): string[] =>
  seats.length === 0 ? ["  every seat is empty"] : seats.map((s) => `  seat ${s.seat} ${s.owner}: stack ${formatEther(s.stack)} test TEL${s.leaving ? " (marked leaving)" : ""}`);

function planLines({ reader, state, seats }: Survey): string[] {
  const hand = state.hand;
  const head = hand === null ? "no hand open" : `hand ${hand.id} open in phase ${hand.phase}; ${moveOf(hand.phase)} is permitted in about ${secondsToWait(state)} s`;
  return [`Table ${reader.deployment.table}: ${head}`, ...(hand === null ? [] : ENDING), ...seatLines(seats)];
}

/** What is left to send, at the gas limits. A Betting hand may need several timeouts, which this counts as one void. */
const gasLeft = (all: readonly Survey[]): bigint => all.reduce((sum, s) => sum + BigInt(s.seats.length) * GAS.requestLeave + (s.state.hand === null ? 0n : GAS_VOID), 0n);

/** Null when the relayer can pay `gas`; otherwise what is missing for everything that is left. */
async function shortfall(client: PublicClient, relayer: Address, gas: bigint, all: readonly Survey[], targetArgs: string): Promise<string | null> {
  const [block, tip, balance] = await Promise.all([client.getBlock(), client.estimateMaxPriorityFeePerGas(), client.getBalance({ address: relayer })]);
  const { maxFeePerGas } = capFees(block.baseFeePerGas ?? null, tip);
  if (balance >= gas * maxFeePerGas) return null;
  const left = gasLeft(all);
  const need = (left > gas ? left : gas) * maxFeePerGas;
  const missing = formatEther(need - balance);
  const command = `npm run launch:fund-relayer -- --amount ${missing}${targetArgs === "" ? "" : ` ${targetArgs}`}`;
  return `the relayer ${relayer} holds ${formatEther(balance)} test TEL and clearing what is left needs about ${formatEther(need)}: ${missing} test TEL is missing. Send it with: ${command} (that pays the relayer of the current record; an earlier deployment's relayer is paid by sending the TEL to its address).`;
}

export function callOf(reader: ChainReader, step: RescueStep, handId: bigint): Call {
  const abi = loadAllArtifacts().HandLedger.abi as Abi;
  const to = reader.deployment.ledger;
  switch (step.kind) {
    case "removeSeat":
      return { kind: step.kind, to, abi, functionName: "removeSeat", args: [reader.deployment.table, step.seat], gas: GAS.requestLeave };
    case "timeout":
      return { kind: step.kind, to, abi, functionName: "timeout", args: [handId], gas: GAS.timeout };
    case "void":
      return { kind: step.kind, to, abi, functionName: "voidHand", args: [handId], gas: GAS_VOID };
    default:
      // The other steps move lobby balances, rake or fees, which this command never does.
      throw new Error(`launch:clear-seats does not send a ${step.kind} step`);
  }
}

/** The relayer's nonce counts are not what this run's own sends explain: the run ends at once. */
class NonceMismatch extends Error {}

/** After a failed send or receipt the rig refuses every later send, so trying again in this run is useless. */
class RelayerUnusable extends Error {}

export function senderOf(actor: Actor): Submit {
  const log = new RunLog();
  return async (call, accepted) => {
    const before = actor.rig.gasLimitCommitted;
    try {
      await send(actor, log, call);
    } catch (error) {
      if (actor.rig.poisoned === undefined) throw error;
      throw new RelayerUnusable(`a transaction of the relayer could not be sent or confirmed, so this run sends nothing more: ${actor.rig.poisoned}. Run the command again to continue.`);
    } finally {
      if (actor.rig.gasLimitCommitted > before) accepted();
    }
  };
}

const connectRelayer = async (options: ClearSeatsOptions, key: Hex): Promise<Submit> => senderOf(await makeActor("relayer", key, options.target.mode));

const firstLine = (e: unknown): string => (e instanceof Error ? (e.message.split("\n")[0] ?? "error") : String(e)).slice(0, 200);

/**
 * With the server stopped: ends the open hands by the contract's timeouts and frees every seat of the record's tables.
 * False when a seat or a hand is left.
 */
export async function clearSeats(options: ClearSeatsOptions, targetArgs: string, print: (line: string) => void, deps: ClearSeatsDeps = {}): Promise<boolean> {
  const { target } = options;
  const client = deps.client ?? createReadClient(target.mode, transportFor(target.mode));
  const record = loadRecord(target);
  const key = loadRecordedKey(target.keyDir, "relayer", record.roles.relayer);
  const relayer = addressOf(key);
  const chainId = await client.getChainId();
  if (chainId !== ADIRI.chainId) throw new Error(`the RPC reports chain ${chainId}, the Adiri preset is ${ADIRI.chainId}. Nothing was sent.`);

  const readers: ChainReader[] = record.tables.map((t) => ({ client, deployment: deploymentOf(record, t.id) }));
  const first = await Promise.all(readers.map((r) => survey(r, options)));
  const known = new Set(first.map((s) => s.state.hand?.id));
  // Only the relayer can open a hand, and this command opens none: a new one is another sender's.
  const look = async (reader: ChainReader): Promise<Survey> => {
    const seen = await survey(reader, options);
    const id = seen.state.hand?.id;
    if (id !== undefined && !known.has(id)) throw new Error(`hand ${id} was opened at table ${reader.deployment.table} after this run began: only the relayer can open one, so a server is probably running. Nothing more is sent.`);
    return seen;
  };
  const surveyAll = (): Promise<Survey[]> => Promise.all(readers.map(look));
  print(`Ledger ${record.contracts.ledger}, vault ${record.contracts.vault}, relayer ${relayer}`);
  for (const s of first) for (const line of planLines(s)) print(line);
  if (options.dryRun) {
    const short = await shortfall(client, relayer, gasLeft(first), first, targetArgs);
    if (short !== null) print(short);
    print("Dry run: nothing was sent.");
    return true;
  }
  if (first.every((s) => s.seats.length === 0 && s.state.hand === null)) {
    print("Every seat is empty and no hand is open. Nothing was sent.");
    return true;
  }

  const counts = (): Promise<[number, number]> => Promise.all([client.getTransactionCount({ address: relayer }), client.getTransactionCount({ address: relayer, blockTag: "pending" })]);
  const [mined, pending] = await counts();
  if (pending !== mined) throw new Error(`${pending - mined} transaction(s) of the relayer wait for a block, so a server may still be running. Nothing was sent.`);
  const submit = await (deps.connect ?? ((k: Hex) => connectRelayer(options, k)))(key);
  let own = 0;
  const pause = deps.pause ?? ((ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)));
  // Another sender can only raise the counts above this run's own; a count below them is a node that has not caught up.
  const assertOwnKey = async (): Promise<void> => {
    const expected = mined + own;
    for (let rereads = 0; ; rereads++) {
      const [now, waiting] = await counts();
      if (now === expected && waiting === expected) return;
      const queued = Math.max(0, waiting - now);
      if (now > expected || waiting > expected) throw new NonceMismatch(`another sender uses the relayer key (${now} of its transactions are mined and ${queued} wait; this run accounts for ${expected} and 0), so a server is probably running. Nothing more is sent.`);
      if (rereads === COUNT_REREADS) throw new NonceMismatch(`the node has not yet counted this run's own transactions (${now} are mined and ${queued} wait by its count; this run accounts for ${expected}), after ${COUNT_REREADS} more readings. Nothing more is sent. Run the command again to continue.`);
      await pause(COUNT_PAUSE_MS);
    }
  };
  // No block is mined to pass the time. Real: sleep wall-clock seconds. Fork: move the chain's clock and mine one block.
  const wait = deps.wait ?? (async (seconds: number): Promise<void> => {
    if (target.mode === "fork") await advanceChainTime(forkTestClient() as unknown as RpcRequester, seconds);
    else await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  });

  const maxWait = options.maxWaitMinutes * 60;
  let waited = 0;
  let complete = true;
  for (const reader of readers) {
    let refusals = 0;
    let lastWait = "";
    let stopped: string | null = null;
    let current = await look(reader);
    for (let step = nextStep(current.state); step.kind !== "done" && stopped === null; step = nextStep(current.state)) {
      if (step.kind === "wait") {
        if (waited + step.seconds > maxWait) {
          stopped = `the wait would pass --max-wait-minutes ${options.maxWaitMinutes} (${step.why})`;
          break;
        }
        if (step.why !== lastWait) print(`waiting: ${step.why}`);
        lastWait = step.why;
        // The fork's clock moves at once, so it takes the whole wait in one step.
        const seconds = target.mode === "fork" ? step.seconds : Math.min(step.seconds, MAX_SLEEP_SECONDS);
        await wait(seconds);
        waited += seconds;
      } else {
        const call = callOf(reader, step, current.state.hand?.id ?? 0n);
        const short = await shortfall(client, relayer, call.gas, await surveyAll(), targetArgs);
        if (short !== null) throw new Error(short);
        print(step.kind === "removeSeat" ? `seat ${step.seat} of ${step.owner} at table ${reader.deployment.table}: removeSeat (its stack goes to the owner's lobby balance)` : `table ${reader.deployment.table}, hand ${String(call.args[0])}: ${call.functionName}`);
        try {
          // A time-gated call is not simulated: an eth_call is stamped with the latest block, which on Adiri is older than
          // the block the call itself makes.
          if (step.kind === "removeSeat") await client.simulateContract({ account: relayer, address: call.to, abi: call.abi, functionName: call.functionName, args: call.args });
          await assertOwnKey();
          await submit(call, () => void (own += 1));
          refusals = 0;
        } catch (error) {
          if (error instanceof NonceMismatch || error instanceof RelayerUnusable) throw error;
          refusals += 1;
          print(`refused (${call.functionName}): ${firstLine(error)}`);
          if (refusals >= MAX_REFUSALS) stopped = `${MAX_REFUSALS} refusals in a row`;
          await wait(2);
        }
      }
      current = await look(reader);
    }
    const table = reader.deployment.table;
    if (current.state.hand === null && current.seats.length === 0) print(`Table ${table}: every seat is empty`);
    else {
      complete = false;
      const hand = current.state.hand === null ? "no hand open" : `hand ${current.state.hand.id} open in phase ${current.state.hand.phase}`;
      print([`Table ${table}: NOT cleared: ${hand}${stopped === null ? "" : `; ${stopped}`}`, ...seatLines(current.seats)].join("\n"));
    }
  }
  if (!complete) print("Not everything is cleared; run the command again to continue.");
  return complete;
}
