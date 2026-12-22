// Sounds and chip flights scale with the table's big blind, so they mean the same at every stake.
const MILLI = 1000n;
const BIG_POT_BB = 100n;
const MEDIUM_POT_BB = 10n;

/** An amount in big blinds, to three decimals: for sound and motion only, never for a shown or sent amount. */
export const inBigBlinds = (amount: bigint, bigBlind: bigint): number => (bigBlind > 0n ? Number((amount * MILLI) / bigBlind) / Number(MILLI) : 0);

export const isBigPot = (pot: bigint, bigBlind: bigint): boolean => bigBlind > 0n && pot >= BIG_POT_BB * bigBlind;

/** How many chips fly to a winner: four to six, more for a bigger share. */
export const payoutChips = (amount: bigint, bigBlind: bigint): number => (isBigPot(amount, bigBlind) ? 6 : amount >= MEDIUM_POT_BB * bigBlind ? 5 : 4);
