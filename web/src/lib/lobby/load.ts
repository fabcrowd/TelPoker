import type { LobbyTableView, TableServiceConfig } from "@telcoinpoker/shared";
import type { Address } from "viem";
import { ApiError, apiRequest, type ApiResult } from "../api";
import { lobbyBalance, walletBalance } from "../table/chain";
import { publicChain } from "../table/readClient";
import { parseTableConfig } from "../table/rememberedConfig";

const NOT_FOUND = 404;

/**
 * The tables of the server. A server without the table service has no such route: that is an empty list, not a failure.
 * Only the API's own "not found" answer counts; a 404 page from something in front of it (a proxy during a deploy) is a failure.
 */
export async function tablesFrom(request: () => Promise<ApiResult<LobbyTableView[]>>): Promise<LobbyTableView[]> {
  try {
    return (await request()).data;
  } catch (error) {
    if (error instanceof ApiError && error.status === NOT_FOUND && error.code === "NOT_FOUND") return [];
    throw error;
  }
}

export const loadTables = (): Promise<LobbyTableView[]> => tablesFrom(() => apiRequest<LobbyTableView[]>("/api/tables"));

export interface Balances {
  /** The PlayerVault's balance for the owner. */
  lobby: bigint;
  wallet: bigint;
}

/**
 * Both balances, read through the public endpoint of the table's chain and never through the wallet. Both or neither: an endpoint
 * without the vault is another chain than the table's (a local fork), so its wallet balance would be the wrong one too.
 */
export async function loadBalances(owner: Address): Promise<Balances> {
  const config = parseTableConfig((await apiRequest<TableServiceConfig>("/api/table/config")).data);
  const chain = config === null ? null : publicChain(config);
  if (chain === null) throw new Error("The table's chain is unknown.");
  const [lobby, wallet] = await Promise.all([lobbyBalance(chain, owner), walletBalance(chain.reader, owner)]);
  return { lobby, wallet };
}
