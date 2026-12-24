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

/** A request to Caddy's web port with a Host header of our choice, which fetch does not allow. */
function ask(path: string, host: string = new URL(WEB_ORIGIN).host): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: WEB_PORT, path, headers: { host }, timeout: 10_000 }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (data: Buffer) => parts.push(data));
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode ?? 0, raw: res.rawHeaders, location: res.headers.location, body: Buffer.concat(parts).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error(`no answer for ${path} in time`)));
    req.on("error", reject);
    req.end();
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

/**
 * The server logs the peer of a request and not the visitor the web app names, so the rate limit is the witness: the
 * calls the web app makes while it renders a page must be counted in the bucket of the visitor, which this machine also
 * reaches directly. Were they counted for the web container, only the second direct call would have used the bucket.
 */
async function visitorAddressProblems(print: Print): Promise<string[]> {
  const before = await ownBucketLeft();
  const page = await ask("/leaderboard");
  const after = await ownBucketLeft();
  const rendered = before - after - 1;
  print(`Visitor address: requests left ${before} before a server-rendered page and ${after} after it, so ${rendered} of the page's API calls were counted for this visitor`);
  return page.status === 200 && rendered >= 1 ? [] : ["the API did not count the web app's calls for the visitor who asked for the page"];
}

export async function webProofProblems(stack: DockerStack, ssrSecret: string, print: Print): Promise<string[]> {
  const problems = await visitorAddressProblems(print);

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
  const www = await ask(path, `www.web.localhost:${WEB_PORT}`);
  print(`The www address answers ${www.status} with Location ${String(www.location)}`);
  if (www.status !== 301 || www.location !== `${WEB_ORIGIN}${path}`) problems.push("the www address does not redirect to the web app's origin with the same path");

  // The second value was given to the build, so finding it shows that the search looks where the app is.
  const found = await stack.imageFilesWith(ssrSecret, STACK_API_ORIGIN);
  print(`Image: ${found.secret} file(s) hold the rehearsal's SSR_SHARED_SECRET; ${found.control} hold the API origin that was built in`);
  if (found.secret !== 0 || found.control === 0) problems.push("the search of the image found the secret, or could not find a value that is in it");
  return problems;
}
