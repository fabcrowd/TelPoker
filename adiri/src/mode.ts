import { ADIRI } from "./network.js";

export type Mode = "real" | "fork";

/** Fixed local port of the anvil fork, started only by scripts/run-live.ts. */
export const FORK_PORT = 8547;
export const FORK_RPC_URL = `http://127.0.0.1:${FORK_PORT}`;

export function currentMode(env: Record<string, string | undefined> = process.env): Mode {
  const raw = env.ADIRI_MODE;
  if (raw === "real" || raw === "fork") return raw;
  throw new Error("ADIRI_MODE must be real or fork; it is set only by scripts/run-live.ts");
}

/** Real mode always uses the preset's first RPC URL: no env var can override it. */
export function rpcUrlFor(mode: Mode): string {
  if (mode === "fork") return FORK_RPC_URL;
  const url = ADIRI.rpcUrls[0];
  if (url === undefined) throw new Error("Adiri preset has no RPC URL");
  return url;
}
