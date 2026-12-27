import type { ApiErrorCode, ApiMeta, ApiResponse } from "@telcoinpoker/shared";
import { browserApiOrigin } from "./origins";

export class ApiError extends Error {
  readonly code: ApiErrorCode | "NETWORK";
  readonly status: number;

  constructor(code: ApiErrorCode | "NETWORK", message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

export interface ApiResult<T> {
  data: T;
  meta: ApiMeta | undefined;
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH";
  body?: unknown;
  /** The API origin for server components. Absent in the browser: NEXT_PUBLIC_API_ORIGIN, or this page's own origin when that is unset. */
  baseUrl?: string;
  headers?: Record<string, string>;
  /** Gives up after this long; the failure is an ApiError like any other. Absent: the runtime's own limit. */
  timeoutMs?: number;
}

/**
 * A HEAD of a small file of this page's own origin, read for its Date header (the countdowns' clock). Own origin also in
 * split-origin mode: a script cannot read another origin's Date unless that server exposes it.
 */
export const pageHead = (): Promise<Response> => fetch("/robots.txt", { method: "HEAD", cache: "no-store" });

/** Calls the API and unwraps the ApiResponse envelope. Throws ApiError on any failure. */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
  const crossOrigin = options.baseUrl === undefined ? browserApiOrigin() : null;
  const { method = "GET", body, baseUrl = crossOrigin ?? "", headers = {}, timeoutMs } = options;
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: crossOrigin === null ? "same-origin" : "include",
      cache: "no-store",
      ...(timeoutMs === undefined ? {} : { signal: AbortSignal.timeout(timeoutMs) }),
    });
  } catch {
    throw new ApiError("NETWORK", "Could not reach the server. Check your connection and try again.", 0);
  }

  let envelope: ApiResponse<T>;
  try {
    envelope = (await response.json()) as ApiResponse<T>;
  } catch {
    throw new ApiError("INTERNAL", "The server sent an unreadable response.", response.status);
  }

  if (!envelope.success) {
    throw new ApiError(envelope.error.code, envelope.error.message, response.status);
  }
  return { data: envelope.data, meta: envelope.meta };
}
