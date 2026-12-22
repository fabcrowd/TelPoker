// The one answer to "which client is this", used by the rate limits and the WebSocket caps.
import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { FastifyRequest } from "fastify";

const SSR_SECRET_HEADER = "x-tp-ssr-secret";
const SSR_CLIENT_IP_HEADER = "x-tp-client-ip";
const IPV6_GROUPS = 8;
const IPV6_SUBNET_GROUPS = 4;

/** Hashing first gives equal lengths, which timingSafeEqual needs, and hides the secret's length. */
function sameSecret(a: string, b: string): boolean {
  const digest = (v: string): Buffer => createHash("sha256").update(v).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/**
 * The visitor's address. The web server's own calls carry the shared secret and name the visitor in x-tp-client-ip;
 * for everyone else that header is ignored and Fastify's trustProxy decides (TRUSTED_PROXIES).
 */
export function clientIp(req: FastifyRequest, ssrSecret: string | null): string {
  const sent = req.headers[SSR_SECRET_HEADER];
  const named = req.headers[SSR_CLIENT_IP_HEADER];
  if (ssrSecret === null || typeof sent !== "string" || typeof named !== "string") return req.ip;
  return sameSecret(sent, ssrSecret) && isIP(named) !== 0 ? named : req.ip;
}

/** One bucket per IPv4 address and per IPv6 /64, because one IPv6 client usually holds a whole /64. */
export function limitKey(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  // URL writes every spelling of an address the same way: lower case, compressed, a mapped IPv4 tail as hex.
  const canonical = new URL(`http://[${ip.split("%")[0]}]`).hostname.slice(1, -1);
  const [head = [], tail = []] = canonical.split("::").map((part) => (part === "" ? [] : part.split(":")));
  const groups = [...head, ...Array<string>(IPV6_GROUPS - head.length - tail.length).fill("0"), ...tail];
  if (groups.slice(0, 5).every((g) => g === "0") && groups[5] === "ffff") {
    return groups.slice(6).flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 0xff]).join(".");
  }
  return `${groups.slice(0, IPV6_SUBNET_GROUPS).join(":")}::/64`;
}
