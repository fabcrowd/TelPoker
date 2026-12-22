import type { TableServiceConfig } from "@telcoinpoker/shared";
import { ApiError } from "./api";
import { serverApi } from "./server-api";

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
