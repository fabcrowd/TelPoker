import type { TableServiceConfig } from "@telcoinpoker/shared";
import { isAddress } from "viem";

const storageKey = (tableId: number): string => `tp-table-config:${tableId}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isContract = (value: unknown): boolean => typeof value === "string" && isAddress(value, { strict: false });

/** The table service's config when it has the shape the page relies on, else null. Checked on the fetched answer and on the remembered copy. */
export function parseTableConfig(value: unknown): TableServiceConfig | null {
  if (!isRecord(value) || !isRecord(value.contracts)) return null;
  const { complianceRegistry, playerVault, handLedger } = value.contracts;
  const valid =
    Number.isSafeInteger(value.chainId) &&
    [complianceRegistry, playerVault, handLedger].every(isContract) &&
    Array.isArray(value.tables) &&
    typeof value.wsUrl === "string" &&
    (value.explorerUrl === null || typeof value.explorerUrl === "string");
  return valid ? (value as unknown as TableServiceConfig) : null;
}

/** Keeps the last good config in this browser, so the wallet exits find the contracts while the table service is down. */
export function rememberConfig(tableId: number, config: TableServiceConfig): void {
  try {
    localStorage.setItem(storageKey(tableId), JSON.stringify(config));
  } catch {
    // Storage is full or refused: the page works, only without a copy for the next visit.
  }
}

export function rememberedConfig(tableId: number): TableServiceConfig | null {
  try {
    return parseTableConfig(JSON.parse(localStorage.getItem(storageKey(tableId)) ?? "null"));
  } catch {
    return null;
  }
}
