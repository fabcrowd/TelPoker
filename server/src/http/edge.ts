// CORS for the one web origin, and the headers every answer carries.
import type { FastifyInstance } from "fastify";

const ALLOWED_METHODS = "GET, POST, PATCH";
const ALLOWED_HEADERS = "content-type";
const PREFLIGHT_MAX_AGE_SECONDS = 600;
const HSTS = "max-age=31536000";

/** Register before every other hook, so refusals (403, 429) also carry the CORS headers and the page can read them. */
export function registerEdgeHeaders(app: FastifyInstance, webOrigin: string): void {
  const https = webOrigin.startsWith("https:");

  app.addHook("onRequest", async (req, reply) => {
    reply.header("vary", "Origin");
    if (req.headers.origin !== webOrigin) return;
    reply.header("access-control-allow-origin", webOrigin).header("access-control-allow-credentials", "true");
    if (req.method !== "OPTIONS" || req.headers["access-control-request-method"] === undefined) return;
    return reply
      .code(204)
      .header("access-control-allow-methods", ALLOWED_METHODS)
      .header("access-control-allow-headers", ALLOWED_HEADERS)
      .header("access-control-max-age", PREFLIGHT_MAX_AGE_SECONDS)
      .send();
  });

  app.addHook("onSend", async (_req, reply) => {
    reply.headers({
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "cross-origin-resource-policy": "same-site",
      ...(https ? { "strict-transport-security": HSTS } : {}),
    });
  });
}
