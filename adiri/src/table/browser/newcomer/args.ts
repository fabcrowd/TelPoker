import { getAddress, isAddress, type Address } from "viem";

export type NewcomerArgs = { mode: "fork"; headed: boolean } | { mode: "hosted"; headed: boolean; site: string; api: string; returnTo: Address };

const VALUE_FLAGS = ["--site", "--api", "--return-to"] as const;

function originOf(flag: string, value: string): string {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url === null || !/^https?:$/.test(url.protocol) || url.origin !== value.replace(/\/$/, "")) throw new Error(`${flag} must be a bare http(s) origin`);
  return url.origin;
}

/** `--fork` for the local run; `--site`, `--api` and `--return-to` together for a running site on the real chain. */
export function parseNewcomerArgs(argv: readonly string[]): NewcomerArgs {
  const values = new Map<string, string>();
  let fork = false;
  let headed = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--fork") fork = true;
    else if (arg === "--headed") headed = true;
    else if ((VALUE_FLAGS as readonly string[]).includes(arg)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value`);
      values.set(arg, value);
    } else throw new Error(`unknown argument ${arg}`);
  }
  if (fork) {
    if (values.size > 0) throw new Error("--fork takes no --site, --api or --return-to");
    return { mode: "fork", headed };
  }
  const [site, api, returnTo] = VALUE_FLAGS.map((flag) => values.get(flag));
  if (site === undefined || api === undefined || returnTo === undefined) throw new Error("use --fork, or --site <origin> --api <origin> --return-to <address>");
  if (!isAddress(returnTo)) throw new Error("--return-to is not an EVM address");
  return { mode: "hosted", headed, site: originOf("--site", site), api: originOf("--api", api), returnTo: getAddress(returnTo) };
}
