// What a run against an already-running site knows: only what the site, its API and the real chain say.
import { parseWeiString, TEL_DECIMALS, TOURNAMENT_TABLES, type FaucetView, type LobbyTableView, type TableServiceConfig } from "@telcoinpoker/shared";
import type { Address, PublicClient } from "viem";
import { loadLaunchConfig } from "../../../launch/config.js";
import { LAUNCH_CONFIG_FILE } from "../../../launch/paths.js";
import { ADIRI } from "../../../network.js";
import { loadAllArtifacts } from "../../artifacts.js";
import type { Deployment, TableConfigInput } from "../../deploy.js";
import type { TableInfo } from "./context.js";

/** The hosted mode neither knows nor needs these; the chain reads of the steps use the ledger and the vault only. */
const UNKNOWN: Address = `0x${"0".repeat(40)}`;

async function getData<T>(api: string, path: string): Promise<T> {
  const response = await fetch(`${api}${path}`, { signal: AbortSignal.timeout(20_000) });
  const body = (await response.json()) as { success?: boolean; data?: T };
  if (!response.ok || body.success !== true || body.data === undefined) throw new Error(`${path} answered ${response.status}`);
  return body.data;
}

/**
 * The most a walk funds when the launch config names no claim amount: twice the hosted claim of 1 test TEL. The bound
 * exists so a wrong answer of the site cannot empty the test wallet.
 */
const MAX_FUNDING_UNCONFIGURED_WEI = 2n * 10n ** BigInt(TEL_DECIMALS);

const configuredClaim = (): bigint | undefined => loadLaunchConfig(LAUNCH_CONFIG_FILE).funding.faucetClaimWei;

/** The site names the amount and the test wallet may have to send it, so an amount far above the configured one is refused. */
function bounded(wei: bigint): bigint {
  const configured = configuredClaim();
  const max = configured === undefined ? MAX_FUNDING_UNCONFIGURED_WEI : 2n * configured;
  if (wei > max) throw new Error(`the site names a claim of ${wei} wei, more than the ${max} wei this run would fund from the test wallet`);
  return wei;
}

/** The claim the site's faucet would send now. A refused claim is funded from the test wallet, so it is bounded too. */
export async function hostedClaim(api: string): Promise<bigint> {
  return bounded(claimToExpect(await getData<FaucetView>(api, "/api/faucet")));
}

/**
 * What a walk that makes no claim funds the newcomer with: the site's claim amount, whatever state its faucet is in. A
 * faucet that is off names no amount, so the launch config the site is deployed from supplies it.
 */
export async function hostedFunding(api: string): Promise<{ wei: bigint; fromSite: boolean }> {
  const site = await getData<FaucetView>(api, "/api/faucet").then((f) => parseWeiString(f.amountWei)).catch(() => 0n);
  if (site > 0n) return { wei: bounded(site), fromSite: true };
  const wei = configuredClaim();
  if (wei === undefined) throw new Error("neither the site's faucet nor the launch config names a claim amount");
  return { wei, fromSite: false };
}

/** A network that used up its claims of the day is no reason to stop: step 4 checks the refusal and carries on. */
export function claimToExpect(faucet: FaucetView): bigint {
  if (!faucet.enabled || (!faucet.available && faucet.networkLimited !== true)) throw new Error("the site's faucet would not send a claim now");
  return parseWeiString(faucet.amountWei);
}

/** The site's tables, each with its contracts: all a recovery needs, whatever state the faucet is in. */
export async function hostedTables(api: string, client: PublicClient): Promise<TableInfo[]> {
  const [service, listed] = await Promise.all([
    getData<TableServiceConfig>(api, "/api/table/config"),
    getData<LobbyTableView[]>(api, "/api/tables"),
  ]);
  if (service.chainId !== ADIRI.chainId) throw new Error(`the site plays on chain ${service.chainId}, this run on Adiri only`);
  const { handLedger: ledger, playerVault: vault, complianceRegistry: registry } = service.contracts;
  // The newcomer is fresh, so every log of its own is from here on.
  const deploymentBlock = await client.getBlockNumber({ cacheTime: 0 });
  const abi = loadAllArtifacts().HandLedger.abi;
  // The walk never sits at a tournament table.
  const cash = listed.filter((t) => !TOURNAMENT_TABLES.includes(t.id));
  const tables = await Promise.all(cash.map(async (t): Promise<TableInfo> => {
    const config = (await client.readContract({ address: ledger, abi, functionName: "tableConfig", args: [t.id] })) as TableConfigInput;
    const deployment: Deployment = { registry, vault, ledger, treasury: UNKNOWN, relayer: config.relayer, operator: UNKNOWN, table: t.id, deploymentBlock, config, txHashes: [] };
    // An older server lists no botsMax: there `houseBots` is the table's bots.
    const { botsMax } = t as LobbyTableView & { botsMax?: number };
    return {
      id: t.id, smallBlind: parseWeiString(t.smallBlind), bigBlind: parseWeiString(t.bigBlind), minBuyIn: parseWeiString(t.minBuyIn), maxBuyIn: parseWeiString(t.maxBuyIn),
      houseBots: botsMax ?? t.houseBots, startBots: t.houseBots, maxSeats: t.maxSeats, reader: { client, deployment },
    };
  }));
  return tables;
}
