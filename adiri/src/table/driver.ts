import { actionTypedData, seedTypedData, type HandConfig, type SeatSnapshot } from "@telcoinpoker/shared";
import { bytesToHex, encodeAbiParameters, keccak256, parseEventLogs, toHex, type Abi, type Address, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { randomBytes } from "node:crypto";
import { loadAllArtifacts } from "./artifacts.js";
import type { Mode } from "../mode.js";
import { forkTestClient, sendBatch, send, type Call } from "./chain.js";
import { lastProgressOf, waitForDeadline, type RpcRequester } from "./chainTime.js";
import { takeSnapshot } from "./auditFetch.js";
import type { BalanceSnapshot } from "./auditTypes.js";
import { GAS } from "./config.js";
import { chainDeadline, domainOf, requestLeave, type MoneyEnv, type PlayerCtx } from "./driverMoney.js";
import { scriptHand, type HandScript, type Step, type StrategyName } from "./handScript.js";

const ledgerAbi: Abi = loadAllArtifacts().HandLedger.abi;

export interface DriverEnv extends MoneyEnv {
  /** Picks how a contract timeout is waited for: wall-clock seconds on the real chain, a moved clock on the fork. */
  mode: Mode;
  rng: () => number;
  nextHandId: bigint;
  prevButtonSeat: number | null;
  snapshots: BalanceSnapshot[];
  played: PlayedHand[];
}

export interface PlayedHand {
  handId: bigint;
  strategy: StrategyName;
  voided: boolean;
  transactions: number;
  script: HandScript;
}

export interface ActProbe {
  handId: bigint;
  seq: number;
  /** Session accounts of every snapshot position, in position order. */
  sessions: PrivateKeyAccount[];
  toActPos: number;
}

export interface HandOptions {
  /** Post a flop card that is not the deck's, so settle voids the hand (a deliberate breakage). */
  corruptFlop?: boolean;
  /** Called just before the first action, while the hand is open and waiting on a seat. */
  beforeFirstAct?: (probe: ActProbe) => Promise<void>;
}

const MAX_SEED_TRIES = 1_000;
const CARDS_IN_DECK = 52;

const randomWord = (): Hex => bytesToHex(randomBytes(32));

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function handConfig(env: DriverEnv): HandConfig {
  const { smallBlind, bigBlind, rakeBps, rakeCap, handFee } = env.deployment.config;
  return { smallBlind, bigBlind, rakeBps, rakeCap, handFee };
}

/** The seats openHand will snapshot: seated, not leaving, with more chips than the hand fee (a seat that cannot pay it sits out). Read just before opening, so seeds can be chosen first. */
async function predictSeats(env: DriverEnv): Promise<{ seats: SeatSnapshot[]; owners: Address[] }> {
  const seats: SeatSnapshot[] = [];
  const owners: Address[] = [];
  for (let seat = 0; seat < env.deployment.config.maxSeats; seat++) {
    const [owner, stack, leaving] = (await env.client.readContract({ address: env.deployment.ledger, abi: ledgerAbi, functionName: "seatOf", args: [env.deployment.table, seat] })) as readonly [Address, bigint, boolean];
    if (owner !== "0x0000000000000000000000000000000000000000" && !leaving && stack > env.deployment.config.handFee) {
      seats.push({ seat, stack });
      owners.push(owner);
    }
  }
  return { seats, owners };
}

function accepts(strategy: StrategyName, script: HandScript): boolean {
  if (strategy === "sidepot") return script.pots.layers >= 2 && script.pots.differsFromSinglePot;
  if (strategy === "showdown") return script.boardCount === 5;
  return true;
}

/** Seeds are the driver's to choose. The side-pot hand searches for seeds where the short stack holds the best cards. */
function pickScript(env: DriverEnv, strategy: StrategyName, handId: bigint, seats: SeatSnapshot[]): { script: HandScript; serverSeed: Hex; playerSeeds: Hex[] } {
  const tries = strategy === "sidepot" ? MAX_SEED_TRIES : 1;
  for (let attempt = 0; attempt < tries; attempt++) {
    const serverSeed = randomWord();
    const playerSeeds = seats.map(randomWord);
    const script = scriptHand({ config: handConfig(env), handId, seats, prevButtonSeat: env.prevButtonSeat, serverSeed, playerSeeds, strategy, rng: env.rng });
    if (accepts(strategy, script)) return { script, serverSeed, playerSeeds };
  }
  throw new Error(`no seeds gave a ${strategy} hand in ${tries} tries; the stacks may not allow it`);
}

const isOperatorOnly = (s: Step): boolean => s.t === "start" || s.t === "blind" || s.t === "commit" || s.t === "deal" || s.t === "settle";

export async function playHand(env: DriverEnv, strategy: StrategyName, options: HandOptions = {}): Promise<PlayedHand> {
  const { deployment, relayer, log } = env;
  const handId = env.nextHandId++;
  const { seats, owners } = await predictSeats(env);
  const { script, serverSeed, playerSeeds } = pickScript(env, strategy, handId, seats);
  const first = log.txs.length;
  const target = (functionName: string, args: readonly unknown[], gas: bigint, kind: string): Call => ({ kind, hand: handId, to: deployment.ledger, abi: ledgerAbi, functionName, args, gas });

  const opened = await send(relayer, log, target("openHand", [deployment.table, handId, keccak256(serverSeed)], GAS.openHand, "openHand"));
  const event = parseEventLogs({ abi: ledgerAbi, logs: opened.receipt.logs, eventName: "HandOpened" })[0]?.args as { seats: readonly number[]; stacks: readonly bigint[]; keys: readonly Address[]; owners: readonly Address[]; buttonSeat: number } | undefined;
  if (event === undefined) throw new Error(`hand ${handId}: openHand emitted no HandOpened`);
  const sameSnapshot = event.seats.length === seats.length && event.seats.every((s, i) => s === seats[i]?.seat && event.stacks[i] === seats[i]?.stack);
  if (!sameSnapshot) throw new Error(`hand ${handId}: the snapshot on chain differs from the one the seeds were chosen for`);
  env.prevButtonSeat = event.buttonSeat;

  const sessionAt = (pos: number): PrivateKeyAccount => {
    const found = env.players.find((p) => p.session.address.toLowerCase() === (event.keys[pos] as Address).toLowerCase());
    if (found === undefined) throw new Error(`hand ${handId}: no session key for position ${pos}`);
    return found.session;
  };
  const ownerAt = (seat: number): PlayerCtx => {
    const found = env.players.find((p) => p.wallet.signer.address.toLowerCase() === (owners[seats.findIndex((s) => s.seat === seat)] as Address).toLowerCase());
    if (found === undefined) throw new Error(`hand ${handId}: no player for seat ${seat}`);
    return found;
  };
  const deadline = await chainDeadline(env.client);
  const domain = domainOf(env);
  let probed = false;

  const toCall = async (step: Step): Promise<Call> => {
    switch (step.t) {
      case "start": {
        const sigs = await Promise.all(seats.map((s, i) => sessionAt(i).signTypedData(seedTypedData(domain, { table: deployment.table, handId, seat: s.seat, playerSeed: playerSeeds[i] as Hex }))));
        return target("startHand", [handId, playerSeeds, sigs], GAS.startHand, "startHand");
      }
      case "blind":
        return target("postBlind", [handId, step.seat], GAS.postBlind, "postBlind");
      case "commit":
        return target("dealStreet", [handId, 0, encodeAbiParameters([{ type: "bytes32[]" }], [step.commitments])], GAS.dealStreet, "dealStreet");
      case "deal": {
        const cards = step.street === 1 && options.corruptFlop === true ? [((step.cards[0] as number) + 1) % CARDS_IN_DECK, ...step.cards.slice(1)] : step.cards;
        return target("dealStreet", [handId, step.street, toHex(Uint8Array.from(cards))], GAS.dealStreet, "dealStreet");
      }
      case "settle":
        return target("settle", [handId, serverSeed], GAS.settle, "settle");
      default:
        throw new Error(`step ${step.t} is not an operator step`);
    }
  };

  let i = 0;
  while (i < script.steps.length) {
    const step = script.steps[i] as Step;
    if (isOperatorOnly(step)) {
      let j = i;
      while (j < script.steps.length && isOperatorOnly(script.steps[j] as Step)) j++;
      await sendBatch(relayer, log, await Promise.all(script.steps.slice(i, j).map(toCall)));
      i = j;
      continue;
    }
    if (step.t === "leave") {
      await requestLeave(env, ownerAt(step.seat), handId);
    } else if (step.t === "timeout") {
      if (step.wait === "actTimeout") {
        // The wait is the contract's own clock: `lastProgress + actTimeout` seconds (handMeta), read from the chain, not from the last receipt.
        await waitForDeadline({
          mode: env.mode, client: env.client, rpc: forkTestClient() as unknown as RpcRequester,
          lastProgress: await lastProgressOf(env.client, deployment, handId), timeoutSeconds: deployment.config.actTimeout,
        });
      }
      await send(relayer, log, target("timeout", [handId], GAS.timeout, "timeout"));
    } else if (step.t === "act") {
      if (!probed && options.beforeFirstAct !== undefined) {
        probed = true;
        await options.beforeFirstAct({ handId, seq: step.seq, sessions: seats.map((_, p) => sessionAt(p)), toActPos: step.pos });
      }
      const signature = await sessionAt(step.pos).signTypedData(actionTypedData(domain, { table: deployment.table, handId, seq: step.seq, action: step.action, amount: step.amount, deadline }));
      const done = await send(relayer, log, target("act", [handId, step.seq, step.action, step.amount, deadline, signature], GAS.act, "act"));
      if (parseEventLogs({ abi: ledgerAbi, logs: done.receipt.logs, eventName: "Acted" }).length !== 1) throw new Error(`hand ${handId}: act seq ${step.seq} was not applied`);
    }
    i += 1;
  }

  const voided = options.corruptFlop === true;
  env.snapshots.push(await takeSnapshot(env.client, deployment, env.players.map((p) => p.wallet.signer.address), `after hand ${handId}`));
  const played: PlayedHand = { handId, strategy, voided, transactions: log.txs.length - first, script };
  env.played.push(played);
  return played;
}
