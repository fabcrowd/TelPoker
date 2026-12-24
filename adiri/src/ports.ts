/**
 * `TP_PORT_OFFSET` moves every local port of a proof run by the same amount, so that two checkouts on one machine can run
 * their fork and browser proofs at the same time: with 10 the fork is on 8557, the server on 4210 and the web app on 3210.
 * Unset, every run keeps its usual ports. The container rehearsal publishes fixed ports and refuses an offset.
 */
export function portOffset(env: Record<string, string | undefined> = process.env): number {
  const raw = env.TP_PORT_OFFSET;
  if (raw === undefined || raw === "") return 0;
  if (!/^[0-9]{1,3}$/.test(raw)) throw new Error("TP_PORT_OFFSET must be a whole number from 0 to 999");
  return Number(raw);
}
