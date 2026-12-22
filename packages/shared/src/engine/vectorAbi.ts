// ABI of the VHand tuple in contracts/test/vectors/hands.json (field order is the Solidity struct order).
import { decodeAbiParameters, encodeAbiParameters, type Hex } from "viem";

export interface VStep {
  readonly kind: number;
  readonly pos: number;
  readonly action: number;
  readonly amount: bigint;
  readonly data: Hex;
  readonly ok: boolean;
  readonly phase: number;
  readonly toAct: number;
  readonly betToMatch: bigint;
  readonly stacks: readonly bigint[];
  readonly committed: readonly bigint[];
  readonly foldedMask: number;
}

export interface VHand {
  readonly name: string;
  readonly handId: bigint;
  readonly smallBlind: bigint;
  readonly bigBlind: bigint;
  readonly rakeBps: number;
  readonly rakeCap: bigint;
  readonly seatNumbers: readonly number[];
  readonly startStacks: readonly bigint[];
  readonly prevButtonSeat: number;
  readonly buttonPos: number;
  readonly serverSeed: Hex;
  readonly playerSeeds: readonly Hex[];
  readonly steps: readonly VStep[];
  readonly finalStacks: readonly bigint[];
  readonly rake: bigint;
  readonly uncalled: bigint;
}

export const VSTEP_KIND = { Blind: 0, Deal: 1, Act: 2, Timeout: 3 } as const;
export const NO_ACTOR = 255;
export const NO_PREV_BUTTON = 255;

export const VHAND_PARAMETER = {
  type: "tuple",
  name: "hand",
  components: [
    { name: "name", type: "string" },
    { name: "handId", type: "uint64" },
    { name: "smallBlind", type: "uint128" },
    { name: "bigBlind", type: "uint128" },
    { name: "rakeBps", type: "uint16" },
    { name: "rakeCap", type: "uint128" },
    { name: "seatNumbers", type: "uint8[]" },
    { name: "startStacks", type: "uint128[]" },
    { name: "prevButtonSeat", type: "uint8" },
    { name: "buttonPos", type: "uint8" },
    { name: "serverSeed", type: "bytes32" },
    { name: "playerSeeds", type: "bytes32[]" },
    {
      name: "steps",
      type: "tuple[]",
      components: [
        { name: "kind", type: "uint8" },
        { name: "pos", type: "uint8" },
        { name: "action", type: "uint8" },
        { name: "amount", type: "uint128" },
        { name: "data", type: "bytes" },
        { name: "ok", type: "bool" },
        { name: "phase", type: "uint8" },
        { name: "toAct", type: "uint8" },
        { name: "betToMatch", type: "uint128" },
        { name: "stacks", type: "uint128[]" },
        { name: "committed", type: "uint128[]" },
        { name: "foldedMask", type: "uint16" },
      ],
    },
    { name: "finalStacks", type: "uint128[]" },
    { name: "rake", type: "uint128" },
    { name: "uncalled", type: "uint128" },
  ],
} as const;

export function encodeVHand(hand: VHand): Hex {
  return encodeAbiParameters([VHAND_PARAMETER], [hand]);
}

export function decodeVHand(encoded: Hex): VHand {
  return decodeAbiParameters([VHAND_PARAMETER], encoded)[0];
}
