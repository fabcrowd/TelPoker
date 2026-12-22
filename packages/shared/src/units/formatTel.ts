export const TEL_DECIMALS = 18;

const ONE_TEL = 10n ** BigInt(TEL_DECIMALS);

/** Formats wei as TEL with thousands separators, truncating toward zero. Never uses floats. */
export function formatTel(wei: bigint, fractionDigits = 2): string {
  if (!Number.isInteger(fractionDigits) || fractionDigits < 0 || fractionDigits > TEL_DECIMALS) {
    throw new RangeError(`fractionDigits must be an integer from 0 to ${TEL_DECIMALS}`);
  }
  const negative = wei < 0n;
  const abs = negative ? -wei : wei;
  const whole = (abs / ONE_TEL).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (abs % ONE_TEL).toString().padStart(TEL_DECIMALS, "0").slice(0, fractionDigits);
  const body = fractionDigits > 0 ? `${whole}.${fraction}` : whole;
  const isZero = abs / 10n ** BigInt(TEL_DECIMALS - fractionDigits) === 0n;
  return negative && !isZero ? `-${body}` : body;
}

/** The API carries wei as decimal strings: optional leading minus, then digits only. */
export function parseWeiString(s: string): bigint {
  if (!/^-?\d+$/.test(s)) throw new Error(`Invalid wei string: ${JSON.stringify(s)}`);
  return BigInt(s);
}
