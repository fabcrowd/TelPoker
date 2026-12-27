// A replacement table is known by the old number (LobbyTableView.number). People see the number; links and requests keep the id.
import type { LobbyTableView } from "@telcoinpoker/shared";

type Listed = readonly Pick<LobbyTableView, "id" | "number">[];

/** The number people know the table by: the id when the list says nothing else. */
export const tableNumber = (id: number, tables: Listed): number => tables.find((t) => t.id === id)?.number ?? id;

/** A page's query as it stands in its address: "?a=1", or "" without one. */
export function queryText(params: Record<string, string | string[] | undefined>): string {
  const pairs = Object.entries(params).flatMap(([name, value]) => [value ?? []].flat().map((one) => [name, one]));
  return pairs.length === 0 ? "" : `?${new URLSearchParams(pairs)}`;
}

/** The table an old link to `id` leads to: the one with that number, when no table with that id is in service. */
export function replacedBy(id: number, tables: Listed): number | null {
  if (tables.some((t) => t.id === id)) return null;
  return tables.find((t) => t.number === id)?.id ?? null;
}
