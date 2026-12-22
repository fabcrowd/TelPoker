import type { LobbyTableView, TableServiceConfig } from "@telcoinpoker/shared";
import { Lobby } from "../components/lobby/Lobby";
import { ApiError } from "../lib/api";
import { tablesFrom } from "../lib/lobby/load";
import { getMe, serverApi } from "../lib/server-api";
import { networkForChain } from "../lib/table/readClient";

export const dynamic = "force-dynamic";

/** Null when the API cannot answer: the page then keeps trying from the browser. */
async function orNull<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}

export default async function LobbyPage() {
  const [me, tables, config] = await Promise.all([
    getMe(),
    orNull(tablesFrom(() => serverApi<LobbyTableView[]>("/tables"))),
    orNull(serverApi<TableServiceConfig>("/table/config")),
  ]);
  const chainId = config?.data.chainId ?? null;
  return <Lobby initialTables={tables} me={me} chainId={chainId} networkName={chainId === null ? null : (networkForChain(chainId)?.chainName ?? null)} />;
}
