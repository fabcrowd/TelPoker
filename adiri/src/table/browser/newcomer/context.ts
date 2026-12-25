import type { Browser, BrowserContextOptions, Page } from "@playwright/test";
import type { PublicClient } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { FORK_RPC_URL, type Mode } from "../../../mode.js";
import { ADIRI } from "../../../network.js";
import { RunLog, type Actor } from "../../chain.js";
import type { ChainReader } from "../chainView.js";
import { watchPage } from "../launch.js";
import { markPhone, PHONE_CONTEXT } from "../phone.js";
import type { Player } from "../player.js";
import { PlayerWallet } from "../walletBridge.js";
import type { TableFigures } from "./expect.js";
import type { LayoutLog } from "./layoutLog.js";
import type { Shoot } from "./shots.js";
import type { WalletChains } from "./walletChain.js";

export interface TableInfo extends TableFigures {
  maxSeats: number;
  /** Chain reads of this table. */
  reader: ChainReader;
}

/** What the steps of both modes work with. */
export interface Ctx {
  mode: Mode;
  /** The web origin. */
  site: string;
  /** Where the page's own API calls go: "" behind the site's proxy, the API origin when the site calls it directly. */
  apiBase: string;
  client: PublicClient;
  browser: Browser;
  tables: TableInfo[];
  claimWei: bigint;
  /** False on a running site without `--claim`: the newcomer gets `claimWei` from the test wallet instead. */
  makeClaim: boolean;
  /** False on a running site without `--votes`: the bot table is played without the votes. */
  makeVotes: boolean;
  newcomer: Player;
  chains: WalletChains;
  layout: LayoutLog;
  /** A second wallet with nothing in it that does not know Adiri: the sign-in path that adds the network. */
  probe: (options?: { phone?: boolean }) => Promise<{ page: Page; chains: WalletChains; player: Player }>;
  print: (line: string) => void;
  shot: Shoot;
  /** Fork only: fail on purpose once seated at the table without bots, to prove the recovery. */
  failAfterSit: boolean;
  /** Records and prints one passed check. */
  ok: (line: string) => void;
  /** Checks a run against a running site could not make, one line each. */
  notChecked: string[];
  /** The run's transaction log. */
  log: RunLog;
}

/**
 * On a fork the chain's public endpoint is the fork: the site reads balances from the preset's RPC and never from the
 * wallet, so the pages' requests to it are answered by the fork. On the real chain nothing is routed.
 */
export async function openPage(browser: Browser, mode: Mode, options: BrowserContextOptions, phone = false): Promise<Page> {
  const context = await browser.newContext(options);
  if (mode === "fork") {
    const rpc = new URL(ADIRI.rpcUrls[0] as string).origin;
    await context.route(
      (url) => url.origin === rpc,
      async (route) => {
        const response = await route.fetch({ url: FORK_RPC_URL });
        await route.fulfill({ response, headers: { ...response.headers(), "access-control-allow-origin": "*" } });
      },
    );
  }
  const page = await context.newPage();
  if (phone) markPhone(page);
  return page;
}

export interface NewcomerWallet {
  actor: Actor;
  account: PrivateKeyAccount;
  chains: WalletChains;
}

export async function openNewcomer(browser: Browser, mode: Mode, username: string, wallet: NewcomerWallet, log: RunLog, phone = false): Promise<Player> {
  const page = await openPage(browser, mode, phone ? PHONE_CONTEXT : { viewport: { width: 1440, height: 900 } }, phone);
  const bridge = new PlayerWallet(wallet.actor, wallet.account, log, wallet.chains);
  await bridge.install(page);
  const logs = watchPage(page);
  return { mode, index: 0, label: "newcomer", username, address: bridge.address, browser, page, wallet: bridge, logs };
}
