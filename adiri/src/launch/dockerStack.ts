import { spawn } from "node:child_process";
import { KEY_ENV_NAME } from "../key.js";
import { SERVER_STOPPED_LINE } from "../table/browser/children.js";
import { TABLE_ID, WEB_ORIGIN } from "../table/browser/env.js";
import { REPO_ROOT } from "./paths.js";

/** Where Caddy listens (infra/docker-compose.rehearse.yml). `localhost` and not 127.0.0.1: the web app is on localhost too, and a cookie belongs to a host name. */
export const STACK_API_ORIGIN = "http://localhost:4200";
export const STACK_WS_URL = "ws://localhost:4200/ws";
const IMAGE = "telcoinpoker-server:rehearse";
const FILES = ["-f", "infra/docker-compose.yml", "-f", "infra/docker-compose.rehearse.yml"];
const READY_TIMEOUT_MS = 180_000;
/** /readyz allows 120 requests a minute. */
const READY_POLL_MS = 1_000;

export interface Readiness {
  ok: boolean;
  database: boolean;
  tables: { table: number; state: string }[];
  relayerAddress: string | null;
  relayerBalanceWei: string | null;
  relayerLow: boolean;
}

/** Pure: the values of the compose env file. The five table values and the network come from launch:env's file. */
export function stackSettings(serverEnv: Readonly<Record<string, string>>, postgresPassword: string, ssrSecret: string): Record<string, string> {
  return {
    ...serverEnv, API_SITE_ADDRESS: "http://:4200", ACME_EMAIL: "rehearsal@example.com", SERVER_IMAGE: IMAGE,
    WEB_ORIGIN, PUBLIC_WS_URL: STACK_WS_URL, POSTGRES_PASSWORD: postgresPassword, SSR_SHARED_SECRET: ssrSecret,
  };
}

/** Pure: the server answers 200 and its table runs. */
export function isServing(status: number, body: Readiness): boolean {
  return status === 200 && body.ok && body.tables.some((t) => t.table === TABLE_ID && t.state === "running");
}

/** Pure: how often the server said that it stopped cleanly. The container's log goes on over a restart. */
export const cleanStops = (log: string): number => log.split(/\r?\n/).filter((line) => line.trim() === SERVER_STOPPED_LINE).length;

/** The production container stack on this machine, in its own compose project. */
export class DockerStack {
  readonly #names: readonly string[];

  constructor(private readonly envFile: string, settings: Readonly<Record<string, string>>) {
    this.#names = Object.keys(settings);
  }

  #docker(args: readonly string[], extra: Readonly<Record<string, string>> = {}): Promise<{ code: number | null; output: string }> {
    // Compose prefers the caller's environment to the env file, so those names and the test key are left out of it.
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== KEY_ENV_NAME && !this.#names.includes(name))), ...extra };
    const child = spawn("docker", args, { cwd: REPO_ROOT, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let output = "";
    const keep = (data: Buffer): void => void (output += data.toString("utf8"));
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    return new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve({ code, output }));
    });
  }

  async #run(args: readonly string[], extra: Readonly<Record<string, string>> = {}): Promise<string> {
    const { code, output } = await this.#docker(args, extra);
    if (code !== 0) throw new Error(`docker ${args.join(" ")} ended with code ${String(code)}:\n${output.split(/\r?\n/).slice(-30).join("\n")}`);
    return output;
  }

  #compose(...args: string[]): Promise<string> {
    return this.#run(["compose", "--env-file", this.envFile, ...FILES, ...args]);
  }

  /** The image is built from the working tree every time, so the rehearsal never runs an older server or web app. */
  static async build(): Promise<void> {
    const values = { NEXT_PUBLIC_API_ORIGIN: STACK_API_ORIGIN, NEXT_PUBLIC_SITE_ORIGIN: WEB_ORIGIN };
    const args = Object.entries(values).flatMap(([name, value]) => ["--build-arg", `${name}=${value}`]);
    await new DockerStack("", {}).#run(["build", "-f", "infra/Dockerfile.server", "-t", IMAGE, ...args, "."]);
  }

  /** How many files of the image hold `secret`, and how many hold `control`, which shows that the search works. */
  async imageFilesWith(secret: string, control: string): Promise<{ secret: number; control: number }> {
    // -xdev keeps to the image's own filesystem. The values travel in the environment, never on a command line.
    const script = 'count() { find / -xdev -type f -print0 | xargs -0 grep -lF -e "$1" -- | wc -l; }; echo "found $(count "$TP_SECRET") $(count "$TP_CONTROL")"';
    const output = await this.#run(
      ["run", "--rm", "--network", "none", "--user", "root", "-e", "TP_SECRET", "-e", "TP_CONTROL", "--entrypoint", "sh", IMAGE, "-c", script],
      { TP_SECRET: secret, TP_CONTROL: control },
    );
    const found = /found (\d+) (\d+)/.exec(output);
    if (found === null) throw new Error(`the search of the image gave no count:\n${output}`);
    return { secret: Number(found[1]), control: Number(found[2]) };
  }

  /** Waits until Docker calls the web container healthy. Returns the milliseconds from its start to that check. */
  async webHealthyAfter(): Promise<number> {
    const id = (await this.#compose("ps", "--all", "--quiet", "web")).trim();
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const [started, state] = (await this.#run(["inspect", "--format", "{{.State.StartedAt}}|{{json .State.Health}}", id])).trim().split("|") as [string, string];
      const health = JSON.parse(state) as { Log: { End: string; ExitCode: number }[] | null };
      const good = health.Log?.find((check) => check.ExitCode === 0);
      if (good !== undefined) return Date.parse(good.End) - Date.parse(started);
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
    }
    throw new Error(`the web container did not become healthy in time:\n${await this.webLog()}`);
  }

  async webMemory(): Promise<string> {
    const id = (await this.#compose("ps", "--all", "--quiet", "web")).trim();
    return (await this.#run(["stats", "--no-stream", "--format", "{{.MemUsage}}", id])).trim();
  }

  webLog = (): Promise<string> => this.#compose("logs", "--no-log-prefix", "--no-color", "web");

  /** Refuses to touch a stack that is already there. */
  async assertNone(): Promise<void> {
    if ((await this.#compose("ps", "--all", "--quiet")).trim() !== "") throw new Error("a rehearsal stack already exists; remove it first (the header of infra/docker-compose.rehearse.yml says how)");
  }

  up = (): Promise<string> => this.#compose("up", "-d");
  restartServer = (): Promise<string> => this.#compose("restart", "server");
  stopServer = (): Promise<string> => this.#compose("stop", "server");
  startServer = (): Promise<string> => this.#compose("start", "server");
  serverLog = (): Promise<string> => this.#compose("logs", "--no-log-prefix", "--no-color", "server");
  down = (): Promise<string> => this.#compose("down", "-v");

  async serverExitCode(): Promise<number> {
    const id = (await this.#compose("ps", "--all", "--quiet", "server")).trim();
    return Number((await this.#run(["inspect", "--format", "{{.State.ExitCode}}", id])).trim());
  }

  /** Waits until /readyz answers 200 with the table running. Returns the answer's text. */
  async ready(): Promise<string> {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    let last = "no answer";
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${STACK_API_ORIGIN}/readyz`, { signal: AbortSignal.timeout(3_000) });
        last = `${res.status} ${await res.text()}`;
        const body = last.slice(4);
        if (isServing(res.status, JSON.parse(body) as Readiness)) return body;
      } catch {
        // Caddy or the server is not up yet
      }
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
    }
    throw new Error(`/readyz did not become ready in time; the last answer was: ${last}`);
  }
}
