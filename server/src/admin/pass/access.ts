// Whether a wallet gets in: its session cookie, checked against the chain again from time to time, and the question at
// sign-in, which strangers can ask too.
import type { PassReader } from "./chain";
import type { AdminSessions } from "./sessions";

const COOKIE = "tp_admin";
export const SESSION_MS = 12 * 60 * 60_000;
/** How long a revoked wallet stays in, at most. */
const RECHECK_MS = 30_000;
const REFUSAL_MS = 30_000;
/** Sign-ins that read the chain, all wallets together: the RPC is shared with the tables. */
const READS_A_MINUTE = 30;
const MINUTE_MS = 60_000;

const attributes = (maxAgeSeconds: number, secure: boolean): string => `HttpOnly; SameSite=Strict; Path=/admin; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
export const sessionCookie = (token: string, secure: boolean): string => `${COOKIE}=${token}; ${attributes(SESSION_MS / 1000, secure)}`;
export const clearedCookie = (secure: boolean): string => `${COOKIE}=; ${attributes(0, secure)}`;
export const cookieToken = (header: string | undefined): string | null => new RegExp(`(?:^|;) *${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(header ?? "")?.[1] ?? null;

export type Access = { state: "in"; address: string } | { state: "out" } | { state: "unknown" };

export async function checkSession(sessions: AdminSessions, reader: PassReader, token: string, now: number): Promise<Access> {
  const session = await sessions.find(token);
  if (session === null) return { state: "out" };
  if (now >= session.expiresAt) {
    await sessions.delete(token);
    return { state: "out" };
  }
  if (now - session.checkedAt > RECHECK_MS) {
    let holds: boolean;
    try {
      holds = await reader.holds(session.address);
    } catch {
      return { state: "unknown" }; // not allowed in, and not signed out either
    }
    if (!holds) {
      await sessions.deleteAll(session.address);
      return { state: "out" };
    }
    await sessions.markChecked(token, now);
  }
  return { state: "in", address: session.address };
}

export type PassAnswer = "holds" | "none" | "busy" | "unreadable";

/** The question at sign-in, asked only for a wallet whose signature was checked. */
export function createPassCheck(reader: PassReader, now: () => number): (address: string) => Promise<PassAnswer> {
  /** By address: until when a "no" is repeated without asking. */
  const refused = new Map<string, number>();
  let reads: number[] = [];
  return async (address) => {
    const at = now();
    for (const [who, until] of refused) if (at >= until) refused.delete(who);
    if (refused.has(address)) return "none";
    reads = reads.filter((read) => at - read < MINUTE_MS);
    if (reads.length >= READS_A_MINUTE) return "busy";
    reads.push(at);
    try {
      if (await reader.holds(address)) return "holds";
    } catch {
      return "unreadable";
    }
    refused.set(address, at + REFUSAL_MS);
    return "none";
  };
}
