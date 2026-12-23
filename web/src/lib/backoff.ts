const RECONNECT_BASE_MS = 1000;
const RECONNECT_CAP_MS = 15_000;

/** The wait before the next try after `failures` failed attempts in a row (1 or more): it doubles up to a cap. */
export function reconnectDelayMs(failures: number): number {
  return Math.min(RECONNECT_CAP_MS, RECONNECT_BASE_MS * 2 ** (failures - 1));
}
