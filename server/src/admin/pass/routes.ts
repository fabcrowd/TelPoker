// Signing in and out with a wallet. These routes are open to everyone (app.ts), so each POST takes the site's own pages
// only, and what a stranger can make the dashboard do is bounded (signIn.ts, access.ts).
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { clearedCookie, cookieToken, createPassCheck, SESSION_MS, sessionCookie, type PassAnswer } from "./access";
import type { PassReader } from "./chain";
import { loginPage } from "./pages";
import { LOGIN_SCRIPT } from "./script";
import type { AdminSessions } from "./sessions";
import { createSignIn } from "./signIn";

/** The routes that need no login, when there is a pass contract. */
export const OPEN_ROUTES: ReadonlySet<string> = new Set(["/admin/login", "/admin/login.js", "/admin/login/nonce", "/admin/logout", "/admin/style.css"]);

export interface PassRouteDeps {
  reader: PassReader;
  sessions: AdminSessions;
  webOrigin: string;
  chainId: number;
  hasPassword: boolean;
  now: () => number;
}

const nonceBody = z.object({ address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) });
const loginBody = z.object({ nonce: z.string().max(64), signature: z.string().regex(/^0x[0-9a-fA-F]+$/) });

const NOT_VERIFIED = "This sign-in could not be verified: the request is used up or too old, or the signature is not this wallet's. Try again. Wallets that are contracts are not supported.";
const REFUSALS: Record<Exclude<PassAnswer, "holds">, [code: number, text: string]> = {
  none: [403, "This wallet holds no admin pass."],
  busy: [429, "Too many sign-ins. Wait a minute."],
  unreadable: [503, "The pass cannot be checked right now. Try again in a moment."],
};

const text = (reply: FastifyReply, code: number, message: string): FastifyReply => reply.code(code).type("text/plain; charset=utf-8").send(message);

export function registerPassRoutes(app: FastifyInstance, { reader, sessions, webOrigin, chainId, hasPassword, now }: PassRouteDeps): void {
  const signIn = createSignIn({ webOrigin, chainId, now });
  const holds = createPassCheck(reader, now);
  const secure = webOrigin.startsWith("https:");
  const foreign = (req: FastifyRequest): boolean => req.headers.origin !== webOrigin;

  app.get("/admin/login", async (_req, reply) => reply.type("text/html; charset=utf-8").send(loginPage(hasPassword)));
  app.get("/admin/login.js", async (_req, reply) => reply.type("text/javascript; charset=utf-8").send(LOGIN_SCRIPT));

  app.post("/admin/login/nonce", async (req, reply) => {
    if (foreign(req)) return text(reply, 403, "Forbidden.");
    const body = nonceBody.safeParse(req.body);
    if (!body.success) return text(reply, 400, "Invalid form.");
    return signIn.challenge(body.data.address.toLowerCase());
  });

  app.post("/admin/login", async (req, reply) => {
    if (foreign(req)) return text(reply, 403, "Forbidden.");
    const body = loginBody.safeParse(req.body);
    if (!body.success) return text(reply, 400, "Invalid form.");
    const address = await signIn.verify(body.data.nonce, body.data.signature);
    if (address === null) return text(reply, 401, NOT_VERIFIED);
    const answer = await holds(address);
    if (answer !== "holds") return text(reply, ...REFUSALS[answer]);
    const token = await sessions.create(address, now(), SESSION_MS);
    return reply.header("set-cookie", sessionCookie(token, secure)).send({ to: "/admin" });
  });

  app.post("/admin/logout", async (req, reply) => {
    if (foreign(req)) return text(reply, 403, "Forbidden.");
    const token = cookieToken(req.headers.cookie);
    if (token !== null) await sessions.delete(token);
    return reply.header("set-cookie", clearedCookie(secure)).redirect("/admin/login", 303);
  });
}
