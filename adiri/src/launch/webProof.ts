import { request } from "node:http";
import { FIXED_HEADERS } from "../../../web/src/lib/securityHeaders.js";
import { WEB_ORIGIN, WEB_PORT } from "../table/browser/env.js";
import type { Print } from "./deploy.js";
import { STACK_API_ORIGIN, type DockerStack } from "./dockerStack.js";

// The checks of the web app as a service of the container stack, behind Caddy.

interface Answer {
  status: number;
  /** Name and value in turns, as sent: a header sent twice is in it twice. */
  raw: string[];
  location: string | undefined;
  body: string;
}

interface Extra {
  host?: string;
  headers?: Record<string, string>;
  /** Sent with POST. */
  body?: string;
}

/** A request to Caddy's web port with headers of our choice, a Host among them, which fetch does not allow. */
function ask(path: string, { host = new URL(WEB_ORIGIN).host, headers = {}, body }: Extra = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const options = { host: "127.0.0.1", port: WEB_PORT, path, method: body === undefined ? "GET" : "POST", timeout: 10_000 };
    const length = body === undefined ? {} : { "content-length": String(Buffer.byteLength(body)) };
    const req = request({ ...options, headers: { ...headers, ...length, host } }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (data: Buffer) => parts.push(data));
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode ?? 0, raw: res.rawHeaders, location: res.headers.location, body: Buffer.concat(parts).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error(`no answer for ${path} in time`)));
    req.on("error", reject);
    req.end(body);
  });
}

/** Pure: how often a header is in the raw list. */
export function headerCount(raw: readonly string[], name: string): number {
  return raw.filter((part, i) => i % 2 === 0 && part.toLowerCase() === name.toLowerCase()).length;
}

/** Pure: what is wrong with the headers of a page or a file of the web app. */
export function headerProblems(what: string, raw: readonly string[], page: boolean): string[] {
  const once = [...Object.keys(FIXED_HEADERS), ...(page ? ["Content-Security-Policy"] : [])];
  return [
    ...once.filter((name) => headerCount(raw, name) !== 1).map((name) => `${what}: ${name} is sent ${headerCount(raw, name)} times`),
    ...(headerCount(raw, "Server") === 0 ? [] : [`${what}: a Server header is sent`]),
  ];
}

/** Requests left in the bucket of this machine's address, as the API itself sees it through Caddy. */
async function ownBucketLeft(): Promise<number> {
  const res = await fetch(`${STACK_API_ORIGIN}/api/leaderboard`);
  return Number(res.headers.get("x-ratelimit-remaining"));
}

/** A documentation address (RFC 5737) that the request below claims to come from. No real client has it. */
const FORGED_CLIENT = "203.0.113.50";

/** Whether the bucket of another client is untouched. Only the web server's secret lets a caller look, and the look takes one request. */
async function unused(client: string, secret: string): Promise<boolean> {
  const res = await fetch(`${STACK_API_ORIGIN}/api/leaderboard`, { headers: { "x-tp-ssr-secret": secret, "x-tp-client-ip": client } });
  return Number(res.headers.get("x-ratelimit-remaining")) === Number(res.headers.get("x-ratelimit-limit")) - 1;
}

/**
 * The server logs the peer of a request and not the visitor the web app names, so the rate limit is the witness: the
 * calls the web app makes while it renders a page must be counted in the bucket of the visitor, which this machine also
 * reaches directly. Were they counted for the web container, only the second direct call would have used the bucket.
 * The request lies about where it comes from in every way a visitor can, and none of it may be believed.
 */
async function visitorAddressProblems(ssrSecret: string, print: Print): Promise<string[]> {
  const before = await ownBucketLeft();
  const page = await ask("/leaderboard", { headers: { "x-forwarded-for": FORGED_CLIENT, "x-tp-visitor-address": FORGED_CLIENT, "x-tp-visitor-proof": "ab".repeat(32) } });
  const after = await ownBucketLeft();
  const rendered = before - after - 1;
  const untouched = await unused(FORGED_CLIENT, ssrSecret);
  print(`Visitor address: requests left ${before} before a server-rendered page and ${after} after it, so ${rendered} of the page's API calls were counted for this visitor; the forged ${FORGED_CLIENT} had ${untouched ? "no" : "some"} requests counted`);
  return [
    ...(page.status === 200 && rendered >= 1 ? [] : ["the API did not count the web app's calls for the visitor who asked for the page"]),
    ...(untouched ? [] : ["the web app believed the address a visitor sent about itself"]),
  ];
}

/** Settings that only the server's side of the stack may hold, and any other name that reads like a secret. */
const STACK_SECRETS = ["DATABASE_URL", "ADMIN_GIFT_KEY", "HOUSE_BOT_KEYS"];
const SECRET_NAME = /[A-Z0-9_]*(?:SECRET|PRIVATE_KEY|PASSWORD)[A-Z0-9_]*/g;

/** Pure: the secret-named settings in a text, each once. */
export const secretNamesIn = (text: string): string[] => [...new Set(text.match(SECRET_NAME) ?? [])];

/** Pure: of the names of an environment, those of secrets. */
export const secretNames = (names: readonly string[]): string[] => names.filter((name) => STACK_SECRETS.includes(name) || secretNamesIn(name).length > 0);

/** The image is public and the web app faces visitors: the image names no secret, and the web container gets one. */
async function secretProblems(stack: DockerStack, print: Print): Promise<string[]> {
  const inImage = secretNamesIn(await stack.imageDescription());
  print(`Image config and history: ${inImage.length === 0 ? "no secret-named setting" : `name ${inImage.join(", ")}`}`);
  const inWeb = secretNames(await stack.webEnvNames());
  print(`Web container environment, secret-named settings: ${inWeb.join(", ") || "none"}`);
  return [
    ...(inImage.length === 0 ? [] : [`the image's config or history names ${inImage.join(", ")}`]),
    ...(inWeb.join() === "SSR_SHARED_SECRET" ? [] : [`the web container's secrets are ${inWeb.join(", ") || "none"}, not SSR_SHARED_SECRET alone`]),
  ];
}

export async function webProofProblems(stack: DockerStack, ssrSecret: string, print: Print): Promise<string[]> {
  const problems = await visitorAddressProblems(ssrSecret, print);

  const page = await ask("/about");
  const file = /\/_next\/static\/[^"' <>\\]+\.(?:js|css)/.exec(page.body)?.[0];
  const asset = file === undefined ? undefined : await ask(file);
  const headers = [
    ...headerProblems("a page", page.raw, true),
    ...(asset?.status === 200 ? headerProblems("a file under /_next/static/", asset.raw, false) : ["no file under /_next/static/ was found on the page and served"]),
  ];
  print(`Headers through Caddy on /about and ${String(file)}: ${headers.length === 0 ? "each once, a policy on the page, no Server header" : headers.join("; ")}`);
  problems.push(...headers);

  const dashboard = await ask("/admin");
  print(`/admin on the web address without a password: ${dashboard.status}`);
  if (dashboard.status !== 401) problems.push(`/admin on the web address answers ${dashboard.status}, not 401`);

  const path = "/leaderboard?period=7d";
  const www = await ask(path, { host: `www.web.localhost:${WEB_PORT}` });
  print(`The www address answers ${www.status} with Location ${String(www.location)}`);
  if (www.status !== 301 || www.location !== `${WEB_ORIGIN}${path}`) problems.push("the www address does not redirect to the web app's origin with the same path");

  const large = await ask("/about", { headers: { "content-type": "text/plain" }, body: "x".repeat(100_000) });
  print(`A POST of 100 kB to a page is answered ${large.status}`);
  if (large.status !== 413) problems.push(`a POST of 100 kB to a page is answered ${large.status}, not 413`);

  problems.push(...(await secretProblems(stack, print)));
  return problems;
}
