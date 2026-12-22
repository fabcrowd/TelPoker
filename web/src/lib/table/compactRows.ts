import type { LogEntry } from "./actionLog";

const MAX_ACTIONS = 3;
const MAX_ROWS = 4;

/** The newest rows for the "This hand" panel: at most three actions, with the street dividers among them, and four rows in all (the panel's fixed height). */
export function compactRows(entries: readonly LogEntry[]): LogEntry[] {
  const rows: LogEntry[] = [];
  let actions = 0;
  for (const entry of [...entries].reverse()) {
    if (rows.length === MAX_ROWS || (entry.type === "action" && actions === MAX_ACTIONS)) break;
    if (entry.type === "action") actions += 1;
    rows.unshift(entry);
  }
  return rows;
}
