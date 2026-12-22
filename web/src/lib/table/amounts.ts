import { formatTel, parseWeiString, TEL_DECIMALS } from "@telcoinpoker/shared";
import type { TableSettings } from "./settings";

const ONE_TEL = 10n ** BigInt(TEL_DECIMALS);

/**
 * A table amount: exact, never rounded, so rows add up (a 0.00285 payout and 0.00015 rake sum to the 0.003 pot).
 * Thousands separators, at least two decimals, trailing zeros beyond that dropped. Wei strings come from the table state.
 */
export function telText(wei: string | bigint): string {
  const exact = formatTel(typeof wei === "bigint" ? wei : parseWeiString(wei), TEL_DECIMALS);
  const [whole = "0", fraction = ""] = exact.split(".");
  return `${whole}.${fraction.replace(/0+$/, "").padEnd(2, "0")}`;
}

/** The cashier balances keep four decimals (the browser run compares them with the chain at that precision); the exact value is in the title. */
export const balanceText = (wei: bigint): string => formatTel(wei, 4);

/** The exact decimal text of an amount with trailing zeros dropped, for an input the player can edit ("0.003"). */
export function toDecimal(wei: bigint): string {
  const whole = (wei / ONE_TEL).toString();
  const fraction = (wei % ONE_TEL).toString().padStart(TEL_DECIMALS, "0").replace(/0+$/, "");
  return fraction === "" ? whole : `${whole}.${fraction}`;
}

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
  const tel = telText(wei);
  const bb = typeof bigBlind === "bigint" ? bigBlind : parseWeiString(bigBlind);
  const text = units === "bb" && bb > 0n ? bbText(typeof wei === "bigint" ? wei : parseWeiString(wei), bb) : tel;
  return { text, title: `${tel} TEL` };
}

/** A wallet address as 0x7a3...91c. The page never shows a full address. */
export const shortAddress = (address: string): string => `${address.slice(0, 5)}...${address.slice(-3)}`;
