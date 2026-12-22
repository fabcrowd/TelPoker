import { needsRenewal, type SessionKeyDecision } from "./sessionKey";

export interface KeyChip {
  text: string;
  /** The form for a tight bar ("Key 6d"); the full text goes in the title. */
  short: string;
  tone: "ok" | "amber" | "renew" | "none";
}

/** "Session key 6d 23h", amber under an hour, "Renew" when the key needs renewal; from the on-chain expiry the page already reads. */
export function keyChip(decision: SessionKeyDecision | null, expiry: bigint | null | undefined, nowSeconds: number): KeyChip | null {
  if (decision === null) return null;
  if (decision === "first-time") return { text: "No session key yet", short: "No key", tone: "none" };
  if (needsRenewal(decision)) return { text: "Renew session key", short: "Renew", tone: "renew" };
  if (expiry === null || expiry === undefined) return { text: "Session key active", short: "Key on", tone: "ok" };
  const left = Number(expiry) - nowSeconds;
  if (left <= 0) return { text: "Renew session key", short: "Renew", tone: "renew" };
  const days = Math.floor(left / 86400);
  const hours = Math.floor((left % 86400) / 3600);
  const minutes = Math.floor((left % 3600) / 60);
  if (left < 3600) return { text: `Session key ${minutes}m`, short: `Key ${minutes}m`, tone: "amber" };
  const left2 = days > 0 ? `${days}d ${hours}h` : `${hours}h ${minutes}m`;
  return { text: `Session key ${left2}`, short: `Key ${days > 0 ? `${days}d` : `${hours}h`}`, tone: "ok" };
}

/** m:ss for the hero's turn countdown. */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
