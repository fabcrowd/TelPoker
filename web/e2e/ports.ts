/**
 * The local ports of the Playwright suite. `TP_PORT_OFFSET` moves them, as it moves the ports of the proof runs: a short copy
 * of adiri/src/ports.ts, which web cannot import. Unset, the suite keeps its usual ports.
 */
function portOffset(env: Record<string, string | undefined> = process.env): number {
  const raw = env.TP_PORT_OFFSET;
  if (raw === undefined || raw === "") return 0;
  if (!/^[0-9]{1,3}$/.test(raw)) throw new Error("TP_PORT_OFFSET must be a whole number from 0 to 999");
  return Number(raw);
}

const offset = portOffset();

export const WEB_PORT = 3100 + offset;
export const SERVER_PORT = 4100 + offset;
export const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
export const API_ORIGIN = `http://127.0.0.1:${SERVER_PORT}`;
