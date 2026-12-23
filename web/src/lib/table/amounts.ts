import { exactUnitText, formatTel, formatUnitAmount, parseWeiString, TEL_DECIMALS } from "@telcoinpoker/shared";
import { displayUnit, showsChips } from "../unit";
import type { TableSettings } from "./settings";

const ONE_TEL = 10n ** BigInt(TEL_DECIMALS);
const asWei = (wei: string | bigint): bigint => (typeof wei === "bigint" ? wei : parseWeiString(wei));

/**
 * A table amount: exact, never rounded, so rows add up (a 0.00285 payout and 0.00015 rake sum to the 0.003 pot).
 * Thousands separators, at least two decimals, trailing zeros beyond that dropped. Wei strings come from the table state.
 */
export function telText(wei: string | bigint): string {
  const exact = formatTel(asWei(wei), TEL_DECIMALS);
  const [whole = "0", fraction = ""] = exact.split(".");
  return `${whole}.${fraction.replace(/0+$/, "").padEnd(2, "0")}`;
}

/** A table amount in the display unit, without its name: TEL as `telText` writes it, or chips. */
export const unitText = (wei: string | bigint): string => (showsChips() ? formatUnitAmount(asWei(wei), displayUnit()) : telText(wei));

/** `unitText` with every decimal the amount needs: for a limit, a minimum or maximum, and a tooltip that gives the exact figure. */
export const exactText = (wei: string | bigint): string => (showsChips() ? formatUnitAmount(asWei(wei), displayUnit(), { exact: true }) : telText(wei));

const named = (text: string, wei: string | bigint): string => {
  const unit = displayUnit();
  return `${text} ${asWei(wei) === unit.weiPerUnit ? unit.name : unit.namePlural}`;
};

/** An amount with the name of its unit: "0.005 TEL", "50,000 chips", "1 chip". */
export const amountLabel = (wei: string | bigint): string => named(unitText(wei), wei);
export const exactLabel = (wei: string | bigint): string => named(exactText(wei), wei);

/** What the player's wallet will call this amount, or null when the page already shows TEL. */
export const walletNote = (wei: string | bigint): string | null => (showsChips() ? `${telText(wei)} TEL in your wallet` : null);

/** For where the wallet is about to be asked, or has been: the amount, and the wallet's figure beside chips. */
export function withWalletNote(wei: string | bigint): string {
  const note = walletNote(wei);
  return note === null ? exactLabel(wei) : `${exactLabel(wei)} (${note})`;
}

/** The rate, stated where a player moves money; null when there is nothing to convert. */
export const rateText = (): string | null => (showsChips() ? `${amountLabel(ONE_TEL)} = 1 test TEL` : null);

/** The cashier balances keep four TEL decimals (the browser run compares them with the chain at that precision); the exact value is in the title. */
export const balanceText = (wei: bigint): string => (showsChips() ? formatUnitAmount(wei, displayUnit()) : formatTel(wei, 4));

/** The exact decimal text of an amount with trailing zeros dropped, for an input the player can edit ("0.003"). */
export const toDecimal = (wei: bigint): string => exactUnitText(wei, displayUnit());

/**
 * An amount in big blinds: "12.5 BB", "0.5 BB", "100 BB". Rounded to the nearest tenth in bigint, an exact half down toward zero
 * (1.05 is "1 BB"). `bigBlindWei` must be above zero.
 */
export function bbText(wei: bigint, bigBlindWei: bigint): string {
  const scaled = wei * 10n;
  const tenths = scaled / bigBlindWei + ((scaled % bigBlindWei) * 2n > bigBlindWei ? 1n : 0n);
  const whole = (tenths / 10n).toLocaleString("en-US");
  const tenth = tenths % 10n;
  return `${whole}${tenth === 0n ? "" : `.${tenth}`} BB`;
}

export interface AmountContext {
  units: TableSettings["units"];
  /** The table's big blind (`state.rules.bigBlind`). */
  bigBlind: string | bigint;
}

/**
 * A table amount in the units the player chose, with the exact TEL value for the `title`. Display only: the cashier, the receipt and
 * every signed or on-chain amount always show TEL.
 */
export function amountText(wei: string | bigint, { units, bigBlind }: AmountContext): { text: string; title: string } {
  const shown = unitText(wei);
  const bb = typeof bigBlind === "bigint" ? bigBlind : parseWeiString(bigBlind);
  const text = units === "bb" && bb > 0n ? bbText(asWei(wei), bb) : shown;
  return { text, title: exactLabel(wei) };
}

/** A wallet address as 0x7a3...91c. The page never shows a full address. */
export const shortAddress = (address: string): string => `${address.slice(0, 5)}...${address.slice(-3)}`;
