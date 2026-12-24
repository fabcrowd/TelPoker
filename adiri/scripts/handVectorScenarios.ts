// The named betting scenarios of PLAN 3.12, as full hands for the Solidity replay.
import { ActionKind, type HandConfig } from "@telcoinpoker/shared";
import { recordHand, scriptDriver, seedFor, type BadMove, type HandSpec, type Move, type RecordedHand } from "./handVectorRecorder.js";

const U = 10n ** 15n;
const CONFIG: HandConfig = { smallBlind: 5n * U, bigBlind: 10n * U, rakeBps: 500, rakeCap: 100n * U };

const F = (pos: number): Move => ({ kind: "act", pos, action: ActionKind.Fold, amount: 0n });
const X = (pos: number): Move => ({ kind: "act", pos, action: ActionKind.Check, amount: 0n });
const C = (pos: number): Move => ({ kind: "act", pos, action: ActionKind.Call, amount: 0n });
const R = (pos: number, to: bigint): Move => ({ kind: "act", pos, action: ActionKind.RaiseTo, amount: to * U });
const T: Move = { kind: "timeout" };
const bad = (move: BadMove): Move => ({ kind: "bad", move });
const badAct = (pos: number, action: 0 | 1 | 2 | 3, amount = 0n): Move =>
  bad({ kind: "act", pos, action, amount: amount * U });
const badDeal = (street: number): Move => bad({ kind: "deal", street });

interface Scenario {
  readonly name: string;
  readonly stacks: readonly bigint[];
  readonly seatNumbers?: readonly number[];
  readonly prev?: number | null;
  readonly config?: HandConfig;
  readonly script: readonly Move[];
}

const SCENARIOS: readonly Scenario[] = [
  {
    name: "heads-up blinds and order, check down",
    stacks: [100n, 100n],
    seatNumbers: [3, 7],
    script: [badDeal(1), C(0), badAct(0, 1), X(1), badDeal(3), X(1), X(0), X(1), X(0), X(1), X(0)],
  },
  { name: "three-handed order", stacks: [100n, 100n, 100n], script: [C(0), C(1), X(2), X(1), X(2), X(0), X(1), X(2), X(0), X(1), X(2), X(0)] },
  {
    name: "big blind option check",
    stacks: [100n, 100n, 100n],
    script: [badAct(1, 2), C(0), C(1), badAct(2, 2), X(2), F(1), F(2)],
  },
  {
    name: "big blind option raise",
    stacks: [100n, 100n, 100n],
    script: [C(0), C(1), badAct(2, 3, 15n), R(2, 30n), C(0), C(1), X(1), X(2), X(0), X(1), X(2), X(0), X(1), X(2), X(0)],
  },
  { name: "short small blind all in", stacks: [100n, 3n, 100n], script: [C(0), X(2), X(2), X(0), X(2), X(0), X(2), X(0)] },
  { name: "short big blind all in", stacks: [100n, 100n, 6n], script: [badAct(0, 3, 19n), C(0), C(1), X(1), X(0), X(1), X(0), X(1), X(0)] },
  { name: "both blinds all in heads-up", stacks: [5n, 10n], script: [] },
  {
    name: "short all-in raise does not reopen for a seat that acted",
    stacks: [45n, 100n, 100n, 100n],
    script: [R(3, 30n), R(0, 45n), badAct(1, 3, 64n), C(1), C(2), badAct(3, 3, 60n), C(3), X(1), X(2), X(3), X(1), X(2), X(3), X(1), X(2), X(3)],
  },
  {
    name: "two short all-ins in a row do not reopen",
    stacks: [55n, 100n, 100n, 100n, 42n],
    script: [R(3, 30n), R(4, 42n), R(0, 55n), C(1), C(2), badAct(3, 3, 80n), C(3), X(1), X(2), X(3), X(1), X(2), X(3), X(1), X(2), X(3)],
  },
  {
    name: "full raise reopens raising",
    stacks: [100n, 100n, 100n, 100n],
    script: [R(3, 30n), R(0, 50n), F(1), F(2), R(3, 70n), C(0), X(3), X(0), X(3), X(0), X(3), X(0)],
  },
  { name: "call all in for less", stacks: [100n, 30n], script: [R(0, 60n), C(1)] },
  { name: "one seat can bet and has matched", stacks: [30n, 100n, 100n], script: [R(0, 30n), F(1), C(2)] },
  { name: "fold to one seat preflop, no rake", stacks: [100n, 100n], script: [F(0)] },
  { name: "fold to one seat after the flop, rake", stacks: [100n, 100n], script: [C(0), X(1), R(1, 10n), F(0)] },
  { name: "all-in run-out pays rake", stacks: [100n, 100n, 100n], script: [R(0, 100n), C(1), C(2)] },
  { name: "timeout folds when a call is owed", stacks: [100n, 100n, 100n], script: [T, C(1), T, T, T, T, T, T, T] },
  { name: "timeout checks when a check is free", stacks: [100n, 100n], script: [C(0), T, T, T, T, T, T, T] },
  { name: "action out of turn", stacks: [100n, 100n, 100n], script: [badAct(1, 0), badAct(2, 2), F(0), badAct(2, 1), C(1), X(2), X(1), X(2), X(1), X(2), X(1), X(2)] },
  { name: "button: no previous button", stacks: [100n, 100n, 100n], seatNumbers: [2, 5, 8], prev: null, script: [F(0), F(1)] },
  { name: "button: previous seat gone", stacks: [100n, 100n, 100n], seatNumbers: [1, 3, 7], prev: 4, script: [F(2), F(0)] },
  { name: "button: wrap to the lowest seat", stacks: [100n, 100n, 100n], seatNumbers: [1, 3, 7], prev: 7, script: [F(0), F(1)] },
  { name: "button: next seat above", stacks: [100n, 100n, 100n], seatNumbers: [1, 3, 7], prev: 3, script: [F(2), F(0)] },
  { name: "nine seats", stacks: new Array<bigint>(9).fill(100n), seatNumbers: [0, 1, 2, 3, 4, 5, 6, 7, 8], prev: 8, script: [F(3), F(4), F(5), F(6), F(7), F(8), F(0), F(1)] },
];

// Per-hand fee cases (at most the big blind). Seat 2 of the not-dealt case holds exactly the fee.
const FEE_UNITS = 2n;
const FEE_CONFIG: HandConfig = { ...CONFIG, handFee: FEE_UNITS * U };
const FEE_SCENARIOS: readonly Scenario[] = [
  { name: "fee: normal hand", stacks: [100n, 100n, 100n], config: FEE_CONFIG, script: [C(0), C(1), X(2), X(1), X(2), X(0), X(1), X(2), X(0), X(1), X(2), X(0)] },
  { name: "fee: side pot", stacks: [100n, 30n, 100n], config: FEE_CONFIG, script: [R(0, 98n), C(1), C(2)] },
  {
    name: "fee: seat holding exactly the fee is not dealt in",
    stacks: [100n, 100n, FEE_UNITS],
    config: FEE_CONFIG,
    script: [C(0), X(1), R(1, 10n), F(0)],
  },
  {
    name: "fee: rake at the cap",
    stacks: [100n, 100n, 100n],
    config: { ...FEE_CONFIG, rakeCap: 5n * U },
    script: [R(0, 98n), C(1), C(2)],
  },
];

// A short big blind that the one seat able to bet already covers: nobody is asked (scripts hold the only actions).
const COVERED_SCENARIOS: readonly Scenario[] = [
  { name: "covered blind: big blind all in below the small blind", stacks: [100n, 3n], script: [] },
  { name: "covered blind: big blind all in for the small blind", stacks: [100n, 5n], script: [] },
  { name: "covered blind: third seat folds", stacks: [100n, 100n, 3n], script: [F(0)] },
  { name: "covered blind: third seat all in below the small blind", stacks: [4n, 100n, 3n], script: [C(0)] },
];

function build(list: readonly Scenario[], firstHandId: bigint): RecordedHand[] {
  return list.map((sc, i) => {
    const handId = firstHandId + BigInt(i);
    const n = sc.stacks.length;
    const spec: HandSpec = {
      name: sc.name,
      handId,
      config: sc.config ?? CONFIG,
      seatNumbers: sc.seatNumbers ?? Array.from({ length: n }, (_, k) => k),
      startStacks: sc.stacks.map((s) => s * U),
      prevButtonSeat: sc.prev ?? null,
      serverSeed: seedFor(`server-${handId}`),
      playerSeeds: Array.from({ length: n }, (_, k) => seedFor(`player-${handId}-${k}`)),
    };
    const { driver, finish } = scriptDriver(sc.name, sc.script);
    const hand = recordHand(spec, driver);
    finish();
    return hand;
  });
}

export function buildScenarios(firstHandId: bigint): RecordedHand[] {
  return build(SCENARIOS, firstHandId);
}

export function buildFeeScenarios(firstHandId: bigint): RecordedHand[] {
  return build(FEE_SCENARIOS, firstHandId);
}

export function buildCoveredScenarios(firstHandId: bigint): RecordedHand[] {
  return build(COVERED_SCENARIOS, firstHandId);
}
