import type { TableServiceConfig } from "@telcoinpoker/shared";
import { ApiError } from "./api";
import { serverApi } from "./server-api";
import { setDisplayChain } from "./unit";

/** The chain the table service runs on, or null when the service is off, unreachable or does not say. For server components. */
export async function getTableChainId(): Promise<number | null> {
  try {
    const { data } = await serverApi<Partial<TableServiceConfig>>("/table/config");
    return data.chainId ?? null;
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}

/** For server components that format amounts. A service that does not answer keeps the chain that was last read. */
export async function loadDisplayUnit(): Promise<void> {
  const chainId = await getTableChainId();
  if (chainId !== null) setDisplayChain(chainId);
}
