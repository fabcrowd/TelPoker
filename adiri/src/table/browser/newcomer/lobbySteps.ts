// Steps 1 to 5: from no wallet to a signed-in newcomer with test TEL who sees the tables.
import { metaMaskDeepLink } from "@telcoinpoker/shared";
import type { Locator, Page } from "@playwright/test";
import type { Address, Hex } from "viem";
import { loadTestKey } from "../../../key.js";
import { takeSnapshot } from "../../auditFetch.js";
import { ADIRI } from "../../../network.js";
import { makeActor, send } from "../../chain.js";
import { GAS } from "../../config.js";
import { waitUntil } from "../player.js";
import { PHONE_CONTEXT } from "../phone.js";
import { openPage, type Ctx } from "./context.js";
import { loadLaunchConfig } from "../../../launch/config.js";
import { LAUNCH_CONFIG_FILE } from "../../../launch/paths.js";
import { cashTables, CLAIM_BUTTON, claimOutcome, claimProblems, DIRECT_BUTTON, directClaimProblems, exactShown, lineupProblems, LOBBY_ROWS, lobbyRowProblems, ROW_TAGS, shown, walletAddProblems } from "./expect.js";

const STEP_MS = 90_000;
const METAMASK_DOWNLOAD = "https://metamask.io/download/";

export const must = (problems: readonly string[], what: string): void => {
  if (problems.length > 0) throw new Error(`${what}: ${problems.join("; ")}`);
};

const step = (page: Page, id: string) => page.getByTestId(`step-${id}`);
const textOf = async (page: Page, id: string): Promise<string> => ((await step(page, id).count()) > 0 ? ((await step(page, id).textContent()) ?? "") : "");

export async function waitStep(page: Page, id: string, state: "done" | "todo" | "attention"): Promise<void> {
  let last = "not shown";
  await waitUntil(`step ${id} to be ${state}`, STEP_MS, async () => {
    last = (await step(page, id).count()) > 0 ? ((await step(page, id).getAttribute("data-state")) ?? "none") : "not shown";
    return last === state ? true : undefined;
  }).catch((error: unknown) => {
    throw new Error(`${error instanceof Error ? error.message : String(error)}; it is ${last}`);
  });
}

async function waitText(page: Page, id: string, wanted: string): Promise<void> {
  await waitUntil(`step ${id} to say "${wanted}"`, STEP_MS, async () => ((await textOf(page, id)).includes(wanted) ? true : undefined)).catch(async (error: unknown) => {
    throw new Error(`${error instanceof Error ? error.message : String(error)}; it says "${await textOf(page, id)}"`);
  });
}

/** After sign-in the steps are gone by design: the header has the account and no steps card is left. */
export async function waitSignedIn(page: Page): Promise<void> {
  await waitUntil("the header to show the account and the steps to be gone", STEP_MS, async () =>
    (await page.getByTestId("header-account").isVisible()) && (await page.getByTestId("get-started").count()) === 0 ? true : undefined,
  );
}

/** A signed-in player's claim stands in one row above the list. */
const chipsRow = (page: Page): Locator => page.getByTestId("get-chips-row");
const rowText = async (page: Page): Promise<string> => ((await chipsRow(page).count()) > 0 ? ((await chipsRow(page).textContent()) ?? "") : "");

/** One exact figure of the lobby's money panel. */
async function waitBalance(page: Page, name: "wallet" | "lobby", wei: bigint): Promise<void> {
  const figure = page.getByTestId(`money-${name}`).locator("dd");
  const read = async (): Promise<string> => ((await figure.count()) > 0 ? ((await figure.getAttribute("title")) ?? "no figure") : "no panel");
  await waitUntil(`the ${name} balance to read "${exactShown(wei)}"`, STEP_MS, async () => ((await read()) === exactShown(wei) ? true : undefined)).catch(async (error: unknown) => {
    throw new Error(`${error instanceof Error ? error.message : String(error)}; it reads "${await read()}"`);
  });
}

/** After a claim pressed in this visit the row stays, and leads to a table once the chips are enough for one. */
async function waitClaimDone(page: Page): Promise<void> {
  await chipsRow(page).getByRole("link", { name: "Pick a table" }).waitFor({ state: "visible", timeout: STEP_MS });
}

/** A reload forgets the visit: the chips are still there, the server still names the same claim, and no second one is offered. */
async function claimStaysAfterReload(ctx: Ctx, hash: Hex, lobbyWei: bigint, walletWei: bigint): Promise<void> {
  const { page } = ctx.newcomer;
  // The row shows nothing until the page knows the claim, so its absence counts only after that answer.
  const known = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/faucet", { timeout: STEP_MS });
  await page.reload();
  await known;
  await waitBalance(page, "lobby", lobbyWei);
  await waitBalance(page, "wallet", walletWei);
  await chipsRow(page).waitFor({ state: "detached", timeout: STEP_MS });
  if ((await page.getByRole("button", { name: CLAIM_BUTTON }).count()) !== 0) throw new Error("the claim button is back after a reload");
  const again = await claimTx(ctx);
  if (again !== hash) throw new Error(`after a reload the faucet names the claim ${again}, not ${hash}`);
}

/** Step 1: a page without a wallet, on a desktop and on a phone. */
export async function noWallet(ctx: Ctx): Promise<void> {
  const desktop = await openPage(ctx.browser, ctx.mode, { viewport: { width: 1440, height: 900 } });
  const phone = await openPage(ctx.browser, ctx.mode, PHONE_CONTEXT, true);
  for (const [name, page] of [["desktop", desktop], ["phone", phone]] as const) {
    await page.goto(`${ctx.site}/`);
    await waitStep(page, "wallet", "attention");
    await waitText(page, "wallet", "none was found");
    const href = await step(page, "wallet").getByRole("link", { name: "Install MetaMask" }).getAttribute("href");
    if (href !== METAMASK_DOWNLOAD) throw new Error(`the Install MetaMask link points to ${String(href)}`);
    await ctx.layout.lobby({ name, page }, "lobby, no wallet");
    await ctx.shot(`01-no-wallet-${name}`, page);
  }
  const deep = phone.getByRole("link", { name: "Open this page in MetaMask" });
  if (!(await deep.isVisible())) throw new Error("the phone page does not show Open this page in MetaMask");
  if ((await deep.getAttribute("href")) !== metaMaskDeepLink(phone.url())) throw new Error(`the MetaMask link of the phone page points to ${String(await deep.getAttribute("href"))}`);
  await Promise.all([desktop.context().close(), phone.context().close()]);
  ctx.ok("1. no wallet: the steps say none was found, Install MetaMask points to metamask.io/download, and at phone size Open this page in MetaMask shows");
}

/** Step 2: the wallet is found, on another chain, and the page's button adds Adiri with the preset's values. */
export async function addNetwork(ctx: Ctx): Promise<void> {
  const { page } = ctx.newcomer;
  const balance = await ctx.client.getBalance({ address: ctx.newcomer.address });
  if (balance !== 0n) throw new Error(`the newcomer already holds ${balance} wei`);
  await page.goto(`${ctx.site}/`);
  await waitStep(page, "wallet", "done");
  // "A wallet was found." or "<name> found.".
  await waitText(page, "wallet", "found.");
  await waitStep(page, "network", "todo");
  await ctx.layout.lobby({ name: "desktop", page }, "lobby, wallet on another chain");
  await ctx.shot("02-wallet-found-network-needed", page);
  if (ctx.chains.added.length > 0) throw new Error("the page asked to add a network by itself");
  await step(page, "network").getByRole("button", { name: "Add Adiri to my wallet" }).click();
  await waitStep(page, "network", "done");
  await ctx.shot("03-network-added", page);
  if (ctx.chains.added.length !== 1) throw new Error(`the wallet got ${ctx.chains.added.length} add requests, expected 1`);
  must(walletAddProblems(ctx.chains.added[0], ADIRI), "the network the page added");
  if (ctx.chains.chainId !== ADIRI.chainId) throw new Error("the wallet is not on Adiri");
  ctx.ok(`2. wallet found, Adiri unknown: the button added chain ${ADIRI.chainId} with the preset's name, ${ADIRI.nativeCurrency.symbol} (${ADIRI.nativeCurrency.decimals} decimals), RPC and explorer; the step is done`);
}

/** The other way onto Adiri: a wallet that does not know it presses Log in, and the sign-in adds it. */
export async function signInAddsNetwork(ctx: Ctx): Promise<void> {
  const { page, chains } = await ctx.probe();
  await page.goto(`${ctx.site}/`);
  await waitStep(page, "wallet", "done");
  await step(page, "signIn").getByTestId("login-button").click();
  await waitUntil("the sign-in to add Adiri to the second wallet", STEP_MS, async () => (chains.added.length > 0 && chains.chainId === ADIRI.chainId ? true : undefined));
  must(walletAddProblems(chains.added[0], ADIRI), "the network the sign-in added");
  await page.context().close();
  ctx.ok("2b. sign-in path: a second wallet that did not know Adiri got it added by Log in, with the same values");
}

/** Step 3: sign in from the lobby, claim a name, and come back. */
export async function signIn(ctx: Ctx): Promise<void> {
  const { page, username } = ctx.newcomer;
  await step(page, "signIn").getByTestId("login-button").click();
  await page.waitForURL((url) => url.pathname === "/welcome", { timeout: STEP_MS });
  await page.getByTestId("username-input").fill(username);
  await waitUntil("the username to be available", STEP_MS, async () => ((await page.getByTestId("username-availability").textContent())?.includes("Available") ? true : undefined));
  await page.getByTestId("country-select").selectOption("US");
  await page.getByTestId("welcome-submit").click();
  await page.waitForURL((url) => url.pathname !== "/welcome", { timeout: STEP_MS });
  await page.goto(`${ctx.site}/`);
  await waitSignedIn(page);
  await ctx.shot("04-signed-in", page);
  ctx.ok("3. signed in through the page; the header shows the account and the steps are gone");
}

interface ClaimAnswer {
  status: number;
  text: string;
}

/** A call to the faucet routes as the page makes it, with the page's own cookie. */
async function faucetCall(ctx: Ctx, method: "GET" | "POST", path: string): Promise<ClaimAnswer> {
  const url = `${ctx.apiBase}${path}`;
  return ctx.newcomer.page.evaluate(
    async ({ url: to, method: verb }) => {
      const response = await fetch(to, { method: verb, credentials: "include" });
      return { status: response.status, text: await response.text() };
    },
    { url, method },
  );
}

async function claimTx(ctx: Ctx): Promise<Hex> {
  const answer = await faucetCall(ctx, "GET", "/api/faucet");
  const hash = (JSON.parse(answer.text) as { data?: { claim?: { txHash?: Hex } } }).data?.claim?.txHash;
  if (hash === undefined) throw new Error(`the faucet shows no claim: ${answer.status} ${answer.text}`);
  return hash;
}

/** The claim transaction against the chain; returns the faucet's address. */
async function checkClaimOnChain(ctx: Ctx, hash: Hex): Promise<Address> {
  const { client, claimWei } = ctx;
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: STEP_MS });
  if (receipt.status !== "success") throw new Error(`the claim transaction ${hash} reverted`);
  const tx = await client.getTransaction({ hash });
  const at = (address: Address, blockNumber: bigint): Promise<bigint> => client.getBalance({ address, blockNumber });
  const before = receipt.blockNumber - 1n;
  const newcomer = ctx.newcomer.address;
  must(claimProblems({
    claimWei, value: tx.value, fee: receipt.gasUsed * receipt.effectiveGasPrice, toIsNewcomer: tx.to?.toLowerCase() === newcomer.toLowerCase(),
    faucetBefore: await at(tx.from, before), faucetAfter: await at(tx.from, receipt.blockNumber),
    newcomerBefore: await at(newcomer, before), newcomerAfter: await at(newcomer, receipt.blockNumber),
  }), "the claim on chain");
  return tx.from;
}

async function secondClaim(ctx: Ctx, faucet: Address): Promise<void> {
  const read = async () => [await ctx.client.getBalance({ address: faucet }), await ctx.client.getBalance({ address: ctx.newcomer.address }), BigInt(await ctx.client.getTransactionCount({ address: faucet, blockTag: "pending" }))];
  const before = await read();
  const answer = await faucetCall(ctx, "POST", "/api/faucet/claim");
  if (answer.status !== 409 || !answer.text.includes("FAUCET_CLAIMED")) throw new Error(`a second claim answered ${answer.status} ${answer.text}`);
  const after = await read();
  if (before.join() !== after.join()) throw new Error(`a second claim moved something: ${before.join()} became ${after.join()}`);
}

/** Waits for the step's answer to the Claim button: the transfer, or on a running site the refusal for the day's cap. */
async function claimAnswer(ctx: Ctx, amount: string): Promise<"sent" | "cap"> {
  const { page } = ctx.newcomer;
  return waitUntil(`the chips row to say "Sent ${amount} chips"`, STEP_MS, async () => {
    const outcome = claimOutcome(ctx.mode, await rowText(page), amount);
    return outcome === "other" ? undefined : outcome;
  }).catch(async (error: unknown) => {
    throw new Error(`${error instanceof Error ? error.message : String(error)}; it says "${await rowText(page)}"`);
  });
}

/** Gives the newcomer the claim's amount from the test wallet and waits for the step to be done. */
async function fundFromTestWallet(ctx: Ctx, amount: string): Promise<void> {
  const { page, address } = ctx.newcomer;
  const operator = await makeActor("operator", loadTestKey(), ctx.mode);
  await send(operator, ctx.log, { kind: "fund", to: address, abi: [], functionName: "", args: [], gas: GAS.transfer, value: ctx.claimWei });
  await waitBalance(page, "wallet", ctx.claimWei);
  // With enough for a table and nothing claimed in this visit, the row is gone.
  await chipsRow(page).waitFor({ state: "detached", timeout: STEP_MS });
  await ctx.shot("06-test-tel-from-test-wallet", page);
}

/** The site keeps its cap: check the refusal, then give the newcomer the claim's amount from the test wallet. */
async function fundAfterRefusal(ctx: Ctx, amount: string): Promise<void> {
  const { address } = ctx.newcomer;
  const answer = await faucetCall(ctx, "POST", "/api/faucet/claim");
  if (answer.status !== 429 || !answer.text.includes("RATE_LIMITED")) throw new Error(`the refused claim answered ${answer.status} ${answer.text}`);
  const balance = await ctx.client.getBalance({ address });
  if (balance !== 0n) throw new Error(`the claim was refused, yet the newcomer holds ${balance} wei`);
  await fundFromTestWallet(ctx, amount);
  ctx.notChecked.push("step 4: the claim transfer, the second claim and the claim after a reload (the day's claims of this network are used up)");
  ctx.ok(`4. claim: refused for the day's cap of this network (429 RATE_LIMITED, nothing sent); the newcomer got the same ${ctx.claimWei} wei (${amount} chips) from the test wallet instead and the wallet balance shows it; the claim transfer itself was not checked in this run`);
}

/** A claim that was made: `direct` is there when it was the one-signature way, which pays into the lobby balance. */
export interface Claimed {
  faucet: Address;
  hash: Hex;
  direct?: { lobbyWei: bigint };
}

/** The part of a direct claim the server says it sends to the wallet. */
async function toWalletWei(ctx: Ctx): Promise<bigint> {
  const answer = await faucetCall(ctx, "GET", "/api/faucet");
  const wei = (JSON.parse(answer.text) as { data?: { direct?: { toWalletWei?: string } } }).data?.direct?.toWalletWei;
  if (wei === undefined) throw new Error(`the page offers the direct claim, the faucet does not: ${answer.status} ${answer.text}`);
  return BigInt(wei);
}

/** The direct claim's transaction against the chain; returns the faucet's address and what went into the lobby balance. */
async function checkDirectClaimOnChain(ctx: Ctx, hash: Hex, walletPart: bigint): Promise<{ faucet: Address; lobbyWei: bigint }> {
  const { client, claimWei } = ctx;
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: STEP_MS });
  if (receipt.status !== "success") throw new Error(`the claim transaction ${hash} reverted`);
  const tx = await client.getTransaction({ hash });
  const { reader } = ctx.tables[0]!;
  const { vault } = reader.deployment;
  const at = (address: Address, blockNumber: bigint): Promise<bigint> => client.getBalance({ address, blockNumber });
  const before = receipt.blockNumber - 1n;
  const newcomer = ctx.newcomer.address;
  const lobbyAt = async (block: bigint): Promise<bigint> => (await takeSnapshot(client, reader.deployment, [newcomer], "claim", block)).lobby[0] as bigint;
  const lobbyAfter = await lobbyAt(receipt.blockNumber);
  must(directClaimProblems({
    claimWei, toWalletWei: walletPart, value: tx.value, fee: receipt.gasUsed * receipt.effectiveGasPrice, toIsVault: tx.to?.toLowerCase() === vault.toLowerCase(),
    faucetBefore: await at(tx.from, before), faucetAfter: await at(tx.from, receipt.blockNumber),
    walletBefore: await at(newcomer, before), walletAfter: await at(newcomer, receipt.blockNumber),
    lobbyBefore: await lobbyAt(before), lobbyAfter, nonce: await client.getTransactionCount({ address: newcomer }),
  }), "the direct claim on chain");
  return { faucet: tx.from, lobbyWei: lobbyAfter };
}

/** Step 4 where the site offers it: one message to sign, and the chips are in the lobby balance. */
async function claimIntoLobby(ctx: Ctx, button: Locator, amount: string): Promise<Claimed | null> {
  // `button` is the chips row's.
  const { page } = ctx.newcomer;
  const walletPart = await toWalletWei(ctx);
  await ctx.shot("05-test-tel-before-claim", page);
  await button.click();
  if ((await claimAnswer(ctx, amount)) === "cap") {
    await fundAfterRefusal(ctx, amount);
    return null;
  }
  const hash = await claimTx(ctx);
  const { faucet, lobbyWei } = await checkDirectClaimOnChain(ctx, hash, walletPart);
  await waitClaimDone(page);
  await ctx.shot("06-test-tel-claimed", page);
  await secondClaim(ctx, faucet);
  await claimStaysAfterReload(ctx, hash, lobbyWei, walletPart);
  ctx.ok(`4. claim: one signature, no transaction of the newcomer: ${ctx.claimWei} wei (${amount} chips) left the faucet (plus its gas), ${lobbyWei} wei into the lobby balance and ${walletPart} wei to the wallet; a second claim answered 409 FAUCET_CLAIMED and moved nothing; after a reload the chips are there, the faucet names the same claim and no second one is offered`);
  return { faucet, hash, direct: { lobbyWei } };
}

/** Step 4: a zero balance, one claim of test TEL, and no second one. Null when there is no claim transaction: none was made, or a running site refused it for the day's cap. */
export async function claim(ctx: Ctx): Promise<Claimed | null> {
  const { page } = ctx.newcomer;
  const amount = shown(ctx.claimWei);
  await waitBalance(page, "wallet", 0n);
  await waitBalance(page, "lobby", 0n);
  await chipsRow(page).waitFor({ state: "visible", timeout: STEP_MS });
  if (!ctx.makeClaim) {
    await fundFromTestWallet(ctx, amount);
    ctx.notChecked.push("step 4: the claim (not made: a hosted walk does not spend the site's claims; pass --claim to make it)");
    ctx.ok(`4. no claim made: the newcomer was funded from the test wallet with ${ctx.claimWei} wei (${amount} chips) and the wallet balance shows it; pass --claim to make the site's claim`);
    return null;
  }
  const button = chipsRow(page).getByRole("button", { name: CLAIM_BUTTON });
  // A server that knows the network's cap is reached offers no button and says so in the row.
  if ((await waitUntil("the claim button or the day's cap", STEP_MS, async () => ((await button.count()) > 0 ? "button" : claimOutcome(ctx.mode, await rowText(page), amount) === "cap" ? "cap" : undefined))) === "cap") {
    await fundAfterRefusal(ctx, amount);
    return null;
  }
  const label = (await button.textContent({ timeout: STEP_MS })) ?? "";
  if (label.trim() === DIRECT_BUTTON) return claimIntoLobby(ctx, button, amount);
  if (!label.includes(`${amount} chips`)) throw new Error(`the claim button reads "${label}", expected ${amount} chips`);
  await ctx.shot("05-test-tel-before-claim", page);
  await button.click();
  if ((await claimAnswer(ctx, amount)) === "cap") {
    await fundAfterRefusal(ctx, amount);
    return null;
  }
  const hash = await claimTx(ctx);
  const faucet = await checkClaimOnChain(ctx, hash);
  await waitBalance(page, "wallet", ctx.claimWei);
  await waitClaimDone(page);
  await ctx.shot("06-test-tel-claimed", page);
  await secondClaim(ctx, faucet);
  await claimStaysAfterReload(ctx, hash, 0n, ctx.claimWei);
  ctx.ok(`4. claim: ${ctx.claimWei} wei (${amount} chips) left the faucet (plus its gas) and arrived; the row offers a table; a second claim answered 409 FAUCET_CLAIMED and moved nothing; after a reload the chips are there, the faucet names the same claim and no second one is offered`);
  return { faucet, hash };
}

/** The words among `ROW_TAGS` that stand on their own in a row. */
async function tagsOf(row: Locator): Promise<string[]> {
  const found: string[] = [];
  for (const tag of Object.values(ROW_TAGS)) if ((await row.getByText(tag, { exact: true }).count()) > 0) found.push(tag);
  return found;
}

/** Step 5: every table of the server in the lobby, with its figures and, where it has bots, their label. */
export async function listTables(ctx: Ctx): Promise<void> {
  const { page } = ctx.newcomer;
  // A running site may still be on an older lineup and lobby, so the lineup and the tags are checked against our own fork only.
  const ownSite = ctx.mode === "fork";
  if (ownSite) must(lineupProblems(ctx.tables, cashTables(loadLaunchConfig(LAUNCH_CONFIG_FILE))), "the tables of the launch config");
  const rows = page.locator(LOBBY_ROWS);
  await waitUntil(`the lobby to list ${ctx.tables.length} tables`, STEP_MS, async () => ((await rows.count()) === ctx.tables.length ? true : undefined));
  for (const table of ctx.tables) {
    const row = page.getByTestId(`lobby-row-${table.id}`);
    // The first span is the row's name; the selected row also holds its preview, which is not the row's own text.
    const read = {
      name: (await row.locator(":scope > span").first().textContent()) ?? "",
      blinds: (await row.getByTestId("lobby-blinds").textContent()) ?? "",
      buyIn: (await row.getByTestId("lobby-buyin").textContent()) ?? "",
      seats: (await row.getByTestId("lobby-seats").textContent()) ?? "",
      ...(ownSite ? { tags: await tagsOf(row) } : {}),
    };
    must(lobbyRowProblems(table, read), "the lobby");
    ctx.print(`   lobby: ${read.name.trim()} | ${read.blinds.trim()} | ${read.buyIn.trim()}`);
  }
  await ctx.layout.lobby({ name: "desktop", page }, "lobby, signed in");
  await ctx.shot("07-lobby-tables", page);
  ctx.ok(`5. the lobby lists ${ctx.tables.length} tables with blinds and buy-ins in chips and their seats; bot labels on tables ${ctx.tables.filter((t) => t.houseBots > 0).map((t) => t.id).join(", ")} only`);
}
