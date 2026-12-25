import { getAddress, isAddress, type Address } from "viem";

export type NewcomerArgs =
  | { mode: "fork"; headed: boolean; failAfterSit: boolean }
  | { mode: "hosted"; headed: boolean; claim: boolean; votes: boolean; site: string; api: string; returnTo: Address }
  | { mode: "recover"; runId: string; api: string; returnTo: Address };

const VALUE_FLAGS = ["--site", "--api", "--return-to", "--recover"] as const;
/** As generateRunKeys writes it. The id names a key file, so nothing else is taken. */
const RUN_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;

function originOf(flag: string, value: string): string {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url === null || !/^https?:$/.test(url.protocol) || url.origin !== value.replace(/\/$/, "")) throw new Error(`${flag} must be a bare http(s) origin`);
  return url.origin;
}

function returnAddress(value: string): Address {
  if (!isAddress(value)) throw new Error("--return-to is not an EVM address");
  return getAddress(value);
}

interface Raw {
  values: Map<string, string>;
  switches: Set<string>;
}

function split(argv: readonly string[]): Raw {
  const raw: Raw = { values: new Map(), switches: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--fork" || arg === "--headed" || arg === "--fail-after-sit" || arg === "--claim" || arg === "--votes") raw.switches.add(arg);
    else if ((VALUE_FLAGS as readonly string[]).includes(arg)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value`);
      raw.values.set(arg, value);
    } else throw new Error(`unknown argument ${arg}`);
  }
  return raw;
}

/** A fork is its own site. A running site caps claims per network per day, so a walk there spends one only when told to. */
export const claimsOnSite = (args: NewcomerArgs): boolean => args.mode === "fork" || (args.mode === "hosted" && args.claim);

/**
 * A fork has no other player. On a running site the votes double a table's blinds for a few minutes and move its bots, so
 * a walk there makes them only when told to.
 */
export const votesOnSite = (args: NewcomerArgs): boolean => args.mode === "fork" || (args.mode === "hosted" && args.votes);

/**
 * `--fork` for the local run; `--site`, `--api` and `--return-to` together for a running site on the real chain
 * (`--claim` also makes the site's claim there, `--votes` also makes the votes at the bot table); `--recover <runId>` with `--api` and `--return-to` only gets a crashed
 * hosted run's TEL back.
 */
export function parseNewcomerArgs(argv: readonly string[]): NewcomerArgs {
  const { values, switches } = split(argv);
  const headed = switches.has("--headed");
  const failAfterSit = switches.has("--fail-after-sit");
  const claim = switches.has("--claim");
  if (claim && (switches.has("--fork") || values.has("--recover"))) throw new Error("--claim is for a running site only");
  const votes = switches.has("--votes");
  if (votes && (switches.has("--fork") || values.has("--recover"))) throw new Error("--votes is for a running site only");
  if (switches.has("--fork")) {
    if (values.size > 0) throw new Error("--fork takes no --site, --api, --return-to or --recover");
    return { mode: "fork", headed, failAfterSit };
  }
  if (failAfterSit) throw new Error("--fail-after-sit is for the fork run only");
  const [site, api, returnTo, runId] = VALUE_FLAGS.map((flag) => values.get(flag));
  if (runId !== undefined) {
    if (!RUN_ID.test(runId)) throw new Error("--recover needs a run id as the run printed it");
    if (api === undefined || returnTo === undefined) throw new Error("use --recover <runId> --api <origin> --return-to <address>");
    return { mode: "recover", runId, api: originOf("--api", api), returnTo: returnAddress(returnTo) };
  }
  if (site === undefined || api === undefined || returnTo === undefined) throw new Error("use --fork, or --site <origin> --api <origin> --return-to <address>");
  const to = returnAddress(returnTo);
  return { mode: "hosted", headed, claim, votes, site: originOf("--site", site), api: originOf("--api", api), returnTo: to };
}
