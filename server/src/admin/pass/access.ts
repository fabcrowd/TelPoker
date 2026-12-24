// Whether a session cookie lets a request in: checked against the list of pass holders again from time to time.
import type { PassHolders } from "./list";
import type { AdminSessions } from "./sessions";

const COOKIE = "tp_admin";
export const SESSION_MS = 12 * 60 * 60_000;
/** With the 10 s for which the list is used (list.ts), a revoked wallet is out within 30 s. */
const RECHECK_MS = 20_000;

const attributes = (maxAgeSeconds: number, secure: boolean): string => `HttpOnly; SameSite=Strict; Path=/admin; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
export const sessionCookie = (token: string, secure: boolean): string => `${COOKIE}=${token}; ${attributes(SESSION_MS / 1000, secure)}`;
export const clearedCookie = (secure: boolean): string => `${COOKIE}=; ${attributes(0, secure)}`;
export const cookieToken = (header: string | undefined): string | null => new RegExp(`(?:^|;) *${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(header ?? "")?.[1] ?? null;

export type Access = { state: "in"; address: string } | { state: "out" } | { state: "unknown" };

export async function checkSession(sessions: AdminSessions, holders: PassHolders, token: string, now: number): Promise<Access> {
  const session = await sessions.find(token);
  if (session === null) return { state: "out" };
  if (now >= session.expiresAt) {
    await sessions.delete(token);
    return { state: "out" };
  }
  if (now - session.checkedAt > RECHECK_MS) {
    const list = await holders();
    if (list === null) return { state: "unknown" }; // not allowed in, and not signed out either
    const passId = list.ids.get(session.address);
    if (passId === undefined) {
      await sessions.deleteAll(session.address);
      return { state: "out" };
    }
    // Revoked and issued again: this session belongs to the old pass.
    if (passId !== session.passId) {
      await sessions.delete(token);
      return { state: "out" };
    }
    await sessions.markChecked(token, list.at);
  }
  return { state: "in", address: session.address };
}
