// Writes contracts/test/vectors/hands.json: full hands replayed against HandLedger (stable: seeded PRNG).
// Run from adiri/: npm run gen-hand-vectors
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ActionKind,
  Phase,
  legalActions,
  type ActionValue,
  type HandState,
} from "@telcoinpoker/shared";
import { buildCoveredScenarios, buildFeeScenarios, buildScenarios } from "./handVectorScenarios.js";
import { recordHand, renderHandsFile, seedFor, type Driver, type HandSpec, type Move, type RecordedHand } from "./handVectorRecorder.js";


const OUT_FILE = resolve(dirname(fileURLToPath(import.meta.url)), "../../contracts/test/vectors/hands.json");
const RANDOM_HANDS = 200;
const MAX_TABLE_SEATS = 9;
const BAD_CHANCE = 0.1;
const SOFT_ACTION_LIMIT = 60;

// mulberry32
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = makeRng(0x4a2d11);
const int = (n: number): number => Math.floor(rng() * n);
const pick = <T>(items: readonly T[]): T => items[int(items.length)] as T;

function randomSeats(count: number): number[] {
  const all = Array.from({ length: MAX_TABLE_SEATS }, (_, i) => i);
  for (let i = all.length - 1; i > 0; i--) {
    const j = int(i + 1);
    [all[i], all[j]] = [all[j] as number, all[i] as number];
  }
  return all.slice(0, count).sort((a, b) => a - b);
}

function randomStack(bb: bigint, sb: bigint): bigint {
  const roll = rng();
  if (roll < 0.1) return BigInt(1 + int(Number(sb) * 2));
  if (roll < 0.25) return bb + BigInt(int(Number(bb) * 3));
  if (roll < 0.65) return bb * BigInt(10 + int(40)) + BigInt(int(Number(bb)));
  return bb * BigInt(50 + int(150)) + BigInt(int(Number(bb)));
}

function badMove(state: HandState): Move | undefined {
  if (state.phase === Phase.Betting && state.toAct !== null) {
    const legal = legalActions(state);
    if (legal === null) return undefined;
    const pos = state.toAct;
    const options: Move[] = [
      { kind: "bad", move: { kind: "act", pos: (pos + 1) % state.seatNumbers.length, action: ActionKind.Fold, amount: 0n } },
      { kind: "bad", move: { kind: "deal", street: Math.min(state.street + 1, 3) } },
    ];
    if (!legal.check) options.push({ kind: "bad", move: { kind: "act", pos, action: ActionKind.Check, amount: 0n } });
    if (legal.raiseTo !== null) {
      options.push({ kind: "bad", move: { kind: "act", pos, action: ActionKind.RaiseTo, amount: legal.raiseTo.max + 1n } });
      options.push({ kind: "bad", move: { kind: "act", pos, action: ActionKind.RaiseTo, amount: state.betToMatch } });
      if (legal.raiseTo.min > state.betToMatch + 1n) {
        options.push({ kind: "bad", move: { kind: "act", pos, action: ActionKind.RaiseTo, amount: legal.raiseTo.min - 1n } });
      }
    }
    return pick(options);
  }
  if (state.phase === Phase.AwaitDeal && state.street < 3) {
    return { kind: "bad", move: { kind: "deal", street: state.street + 1 } };
  }
  return undefined;
}

function realMove(state: HandState, actions: number): Move {
  const legal = legalActions(state);
  if (legal === null || state.toAct === null) throw new Error("no actor");
  const pos = state.toAct;
  const act = (action: ActionValue, amount = 0n): Move => ({ kind: "act", pos, action, amount });
  const passive = actions > SOFT_ACTION_LIMIT;
  const roll = rng();
  if (!passive && roll < 0.04) return { kind: "timeout" };
  if (!passive && legal.raiseTo !== null && roll < (legal.check ? 0.3 : 0.2)) {
    const { min, max } = legal.raiseTo;
    const spread = Number(max - min);
    const shape = rng();
    if (shape < 0.25) return act(ActionKind.RaiseTo, max);
    if (shape < 0.5) return act(ActionKind.RaiseTo, min);
    return act(ActionKind.RaiseTo, min + BigInt(int(spread + 1)));
  }
  if (legal.check) return act(ActionKind.Check);
  if (!passive && roll > 0.75) return act(ActionKind.Fold);
  return act(ActionKind.Call);
}

function randomDriver(): Driver {
  let actions = 0;
  return (state) => {
    if (rng() < BAD_CHANCE) {
      const bad = badMove(state);
      if (bad !== undefined) return bad;
    }
    if (state.phase !== Phase.Betting) return undefined;
    actions += 1;
    return realMove(state, actions);
  };
}

function randomHand(index: number, handId: bigint): RecordedHand {
  const n = 2 + (index % 8);
  const bb = BigInt(2 + int(100)) * 10n ** 12n;
  const sb = rng() < 0.7 ? bb / 2n : bb / 3n + 1n;
  const startStacks = Array.from({ length: n }, () => randomStack(bb, sb));
  const spec: HandSpec = {
    name: `random ${index}`,
    handId,
    config: {
      smallBlind: sb,
      bigBlind: bb,
      rakeBps: pick([0, 100, 250, 500, 1000]),
      rakeCap: bb * BigInt(int(8)),
    },
    seatNumbers: randomSeats(n),
    startStacks,
    prevButtonSeat: rng() < 0.2 ? null : int(MAX_TABLE_SEATS),
    serverSeed: seedFor(`server-${handId}`),
    playerSeeds: Array.from({ length: n }, (_, k) => seedFor(`player-${handId}-${k}`)),
  };
  return recordHand(spec, randomDriver());
}

function main(): void {
  const scenarios = buildScenarios(1n);
  const hands: RecordedHand[] = [...scenarios];
  for (let i = 0; i < RANDOM_HANDS; i++) hands.push(randomHand(i, BigInt(scenarios.length + 1 + i)));
  // Fee hands come last with ids after the random hands, so every earlier hand keeps its seeds and bytes.
  const feeHands = buildFeeScenarios(BigInt(hands.length + 1));
  hands.push(...feeHands);
  // Appended after the fee hands for the same reason: no earlier hand's id or seeds move.
  const coveredHands = buildCoveredScenarios(BigInt(hands.length + 1));
  hands.push(...coveredHands);

  mkdirSync(dirname(OUT_FILE), { recursive: true });
  writeFileSync(OUT_FILE, renderHandsFile(hands));

  const steps = hands.flatMap((h) => h.steps);
  const rejected = steps.filter((s) => !s.ok).length;
  process.stdout.write(
    `hand vectors: ${hands.length} (${scenarios.length} scenarios, ${RANDOM_HANDS} random, ${feeHands.length} with a hand fee, ${coveredHands.length} with a covered blind)\n` +
      `steps: ${steps.length}, ok=false: ${rejected}\n`,
  );
}

main();
