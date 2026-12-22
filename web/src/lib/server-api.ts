import type { MyAccount } from "@telcoinpoker/shared";
import { cookies, headers } from "next/headers";
import { ApiError, apiRequest, type ApiResult } from "./api";
import { buildApiHeaders } from "./forward";

export function apiOrigin(): string {
  return process.env.API_ORIGIN ?? "http://localhost:4000";
}

/**
 * Every page render waits for these calls (the layout makes two), so an API that accepts the connection and never answers
 * must not hold the page: the table page has to load to offer its wallet exits.
 */
export const SERVER_API_TIMEOUT_MS = 4_000;

/** For server components: calls the API directly and forwards the visitor's cookies and x-forwarded-for chain. */
export async function serverApi<T>(path: string): Promise<ApiResult<T>> {
  const cookie = (await cookies()).toString();
  const forwardedFor = (await headers()).get("x-forwarded-for");
  return apiRequest<T>(`/api${path}`, {
    baseUrl: apiOrigin(),
    headers: buildApiHeaders(cookie, forwardedFor),
    timeoutMs: SERVER_API_TIMEOUT_MS,
  });
}

/** The signed-in account, or null when signed out or the API is unreachable. */
export async function getMe(): Promise<MyAccount | null> {
  try {
    return (await serverApi<MyAccount>("/me")).data;
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}
