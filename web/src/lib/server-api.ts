import "server-only";
import { timingSafeEqual } from "node:crypto";
import type { MyAccount } from "@telcoinpoker/shared";
import { cookies, headers } from "next/headers";
import { ApiError, apiRequest, type ApiResult } from "./api";
import { buildApiHeaders, buildSsrIdentity, VISITOR_ADDRESS_HEADER, VISITOR_PROOF_HEADER, visitorProof } from "./forward";

export function apiOrigin(): string {
  return process.env.API_ORIGIN ?? "http://localhost:4000";
}

/**
 * Every page render waits for these calls (the layout makes two), so an API that accepts the connection and never answers
 * must not hold the page: the table page has to load to offer its wallet exits.
 */
export const SERVER_API_TIMEOUT_MS = 4_000;

/** The visitor's address, only if it carries the proxy's proof: a request that skipped the proxy could have set any address. */
async function provenVisitor(incoming: Pick<Headers, "get">, secret: string | undefined): Promise<string | null> {
  const address = incoming.get(VISITOR_ADDRESS_HEADER)?.trim();
  const proof = incoming.get(VISITOR_PROOF_HEADER);
  if (!secret || !address || !proof) return null;
  const given = Buffer.from(proof);
  const expected = Buffer.from(await visitorProof(secret, address));
  return given.length === expected.length && timingSafeEqual(given, expected) ? address : null;
}

/** For server components: calls the API directly and forwards the visitor's cookies and x-forwarded-for chain. */
export async function serverApi<T>(path: string): Promise<ApiResult<T>> {
  const cookie = (await cookies()).toString();
  const incoming = await headers();
  const secret = process.env.SSR_SHARED_SECRET;
  const visitor = await provenVisitor(incoming, secret);
  return apiRequest<T>(`/api${path}`, {
    baseUrl: apiOrigin(),
    headers: { ...buildApiHeaders(cookie, incoming.get("x-forwarded-for")), ...buildSsrIdentity(secret, visitor) },
    timeoutMs: SERVER_API_TIMEOUT_MS,
  });
}

/** The signed-in account, or null only when the API says the visitor is signed out. Any other failure throws: use it where null redirects. */
export async function getMeOrThrow(): Promise<MyAccount | null> {
  try {
    return (await serverApi<MyAccount>("/me")).data;
  } catch (error) {
    if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return null;
    throw error;
  }
}

/** The signed-in account, and whether the API could say: `known: false` means the visitor may well be signed in. */
export async function getMeIfKnown(): Promise<{ me: MyAccount | null; known: boolean }> {
  try {
    return { me: await getMeOrThrow(), known: true };
  } catch (error) {
    if (error instanceof ApiError) return { me: null, known: false };
    throw error;
  }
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
