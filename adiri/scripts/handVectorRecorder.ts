// Plays a hand through the shared engine and records every step as a VStep for the Solidity replay.
import { concatHex, encodeAbiParameters, keccak256, toHex, type Hex } from "viem";
import {
  ActionKind,
  NO_ACTOR,
  NO_PREV_BUTTON,
  Phase,
  VSTEP_KIND,
  applyAction,
  applyDeal,
  applyTimeout,
  deal,
  deriveDeck,
  encodeVHand,
  foldedToMask,
  holeCommitment,
  legalActions,
  openHand,
  postBlind,
  rank7,
  settle,
  type ActionValue,
  type HandConfig,
  type HandState,
  type VHand,
  type VStep,
} from "@telcoinpoker/shared";

export interface HandSpec {
  readonly name: string;
  readonly handId: bigint;
  readonly config: HandConfig;
  readonly seatNumbers: readonly number[];
  readonly startStacks: readonly bigint[];
  readonly prevButtonSeat: number | null;
  readonly serverSeed: Hex;
  readonly playerSeeds: readonly Hex[];
}

export type BadMove =
  | { readonly kind: "act"; readonly pos: number; readonly action: ActionValue; readonly amount: bigint }
  | { readonly kind: "deal"; readonly street: number };

export type Move =
  | { readonly kind: "act"; readonly pos: number; readonly action: ActionValue; readonly amount: bigint }
  | { readonly kind: "timeout" }
  | { readonly kind: "bad"; readonly move: BadMove };

export type Driver = (state: HandState) => Move | undefined;

export function seedFor(label: string): Hex {
  return keccak256(toHex(label));
}

function dealData(spec: HandSpec, street: number): Hex {
  const deck = deriveDeck(spec.serverSeed, spec.playerSeeds);
  const { holes, board } = deal(deck, spec.seatNumbers.length);
  if (street === 0) {
    const commitments = holes.map(([a, b], i) =>
      holeCommitment(spec.serverSeed, spec.handId, spec.seatNumbers[i] as number, a, b),
    );
    return encodeAbiParameters([{ type: "bytes32[]" }], [commitments]);
  }
  const cards = street === 1 ? board.slice(0, 3) : [board[street + 1] as number];
  return concatHex(cards.map((c) => toHex(c, { size: 1 })));
}

function snapshot(
  state: HandState,
  head: Pick<VStep, "kind" | "pos" | "action" | "amount" | "data" | "ok">,
): VStep {
  return {
    ...head,
    phase: state.phase,
    toAct: state.phase === Phase.Betting && state.toAct !== null ? state.toAct : NO_ACTOR,
    betToMatch: state.betToMatch,
    stacks: [...state.stacks],
    committed: [...state.committed],
    foldedMask: foldedToMask(state.folded),
  };
}

function mustThrow(fn: () => unknown, what: string): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(`${what} was expected to be illegal`);
}

function badStep(spec: HandSpec, state: HandState, move: BadMove): VStep {
  if (move.kind === "act") {
    mustThrow(() => applyAction(state, move), `bad act ${JSON.stringify(move, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
    return snapshot(state, {
      kind: VSTEP_KIND.Act,
      pos: move.pos,
      action: move.action,
      amount: move.amount,
      data: "0x",
      ok: false,
    });
  }
  mustThrow(() => applyDeal(state, move.street), `bad deal ${move.street}`);
  return snapshot(state, {
    kind: VSTEP_KIND.Deal,
    pos: 0,
    action: move.street,
    amount: 0n,
    data: dealData(spec, move.street),
    ok: false,
  });
}

function scoresOf(spec: HandSpec): number[] {
  const deck = deriveDeck(spec.serverSeed, spec.playerSeeds);
  const { holes, board } = deal(deck, spec.seatNumbers.length);
  return holes.map((h) => rank7([...h, ...board]));
}

/** A recorded hand plus the table's per-hand fee in wei (0n when the hand has none). */
export type RecordedHand = VHand & { readonly handFee: bigint };

/**
 * The replay seats exactly the dealt-in seats, so a seat the engine did not deal in (stack at or below the fee)
 * is dropped here together with its player seed. The contract skips such a seat on its own (Fees.t.sol).
 */
function dealtInSpec(spec: HandSpec, state: HandState): HandSpec {
  const kept = spec.seatNumbers.map((seat, i) => ({ seat, i })).filter(({ seat }) => state.seatNumbers.includes(seat));
  return {
    ...spec,
    seatNumbers: state.seatNumbers,
    startStacks: state.startStacks,
    playerSeeds: kept.map(({ i }) => spec.playerSeeds[i] as Hex),
  };
}

export function recordHand(fullSpec: HandSpec, driver: Driver): RecordedHand {
  const seats = fullSpec.seatNumbers.map((seat, i) => ({ seat, stack: fullSpec.startStacks[i] as bigint }));
  let state = openHand(fullSpec.config, seats, fullSpec.prevButtonSeat);
  const spec = dealtInSpec(fullSpec, state);
  const buttonPos = state.buttonPos;
  const steps: VStep[] = [];

  while (state.phase !== Phase.AwaitSettle) {
    const move = driver(state);
    if (move?.kind === "bad") {
      steps.push(badStep(spec, state, move.move));
    } else if (state.phase === Phase.Blinds) {
      const { state: next, posted } = postBlind(state);
      state = next;
      steps.push(
        snapshot(state, {
          kind: VSTEP_KIND.Blind,
          pos: posted.pos,
          action: posted.kind === "small" ? 0 : 1,
          amount: posted.amount,
          data: "0x",
          ok: true,
        }),
      );
    } else if (state.phase === Phase.AwaitDeal) {
      const street = state.street;
      state = applyDeal(state, street);
      steps.push(
        snapshot(state, { kind: VSTEP_KIND.Deal, pos: 0, action: street, amount: 0n, data: dealData(spec, street), ok: true }),
      );
    } else if (move?.kind === "act") {
      state = applyAction(state, move);
      steps.push(
        snapshot(state, { kind: VSTEP_KIND.Act, pos: move.pos, action: move.action, amount: move.amount, data: "0x", ok: true }),
      );
    } else if (move?.kind === "timeout") {
      const pos = state.toAct as number;
      const action = legalActions(state)?.check ? ActionKind.Check : ActionKind.Fold;
      state = applyTimeout(state);
      steps.push(snapshot(state, { kind: VSTEP_KIND.Timeout, pos, action, amount: 0n, data: "0x", ok: true }));
    } else {
      throw new Error(`${spec.name}: the driver gave no move in phase ${state.phase}`);
    }
  }

  const result = settle(state, scoresOf(spec));
  return {
    name: spec.name,
    handId: spec.handId,
    smallBlind: spec.config.smallBlind,
    bigBlind: spec.config.bigBlind,
    rakeBps: spec.config.rakeBps,
    rakeCap: spec.config.rakeCap,
    seatNumbers: spec.seatNumbers,
    startStacks: spec.startStacks,
    prevButtonSeat: spec.prevButtonSeat ?? NO_PREV_BUTTON,
    buttonPos,
    serverSeed: spec.serverSeed,
    playerSeeds: spec.playerSeeds,
    steps,
    finalStacks: [...result.state.stacks],
    rake: result.rake,
    uncalled: result.uncalled,
    handFee: result.handFee,
  };
}

/** The text of hands.json: `handFees[i]` is the table hand fee in wei of `hands[i]`. */
export function renderHandsFile(hands: readonly RecordedHand[]): string {
  const lines = hands.map((h) => `  "${encodeVHand(h)}"`).join(",\n");
  const fees = hands.map((h) => `${h.handFee}`).join(", ");
  return `{\n "version": 1,\n "hands": [\n${lines}\n ],\n "handFees": [${fees}]\n}\n`;
}

/** Feeds scripted moves: a bad move at any time, a real move only when the hand awaits an actor. */
export function scriptDriver(name: string, script: readonly Move[]): { driver: Driver; finish: () => void } {
  let index = 0;
  return {
    driver: (state) => {
      const next = script[index];
      if (next === undefined) return undefined;
      if (next.kind === "bad" || state.phase === Phase.Betting) {
        index += 1;
        return next;
      }
      return undefined;
    },
    finish: () => {
      if (index !== script.length) throw new Error(`${name}: ${script.length - index} scripted moves unused`);
    },
  };
}
