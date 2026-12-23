// `--earlier-seat` (fork only): the page's own way out of a seat at a table of an earlier deployment. A second set of
// contracts is deployed with keys of its own, a wallet is seated at its table, and that wallet leaves and withdraws through
// the cashier of the current site. Every "ok:" line is read from the chain.
import type { Page } from "@playwright/test";
import { formatEther, parseEther, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ADIRI } from "../../network.js";
import { forkTestClient, makeActor, RunLog, type Actor } from "../chain.js";
import { REBUY_WEI } from "../config.js";
import { deploySlice, type Deployment } from "../deploy.js";
import { buyIn, deposit, type MoneyEnv, type PlayerCtx } from "../driverMoney.js";
import { lobbyOf, seatedAt, stackAt, type ChainReader } from "./chainView.js";
import { pageText } from "./display.js";
import { ensureDrawerOpen } from "./drawer.js";
import { checkLayout, problemsOfReading, readLayout } from "./layoutCheck.js";
import type { LayoutProblem, Rect } from "./layoutGeometry.js";
import { launchChrome, openPlayer } from "./launch.js";
import { signInAndClaim } from "./onboard.js";
import { isPhone, press } from "./phone.js";
import { waitUntil, type Player } from "./player.js";
import { amountOfText } from "./snapshot.js";
import { chainWaitMs } from "./waits.js";

const WALLET_WEI = parseEther("0.5");
const ROLE_WEI = parseEther("1");
const STEP_MS = 90_000;
const PLAYER_INDEX = 2;
const USERNAME = "tel_older";
const COUNTRY = "CA";
const DESKTOP = { width: 1280, height: 1100 } as const;

export interface EarlierStage {
  deployment: Deployment;
  wallet: Actor;
  key: Hex;
  stackWei: bigint;
}

async function fundedActor(name: string, wei: bigint): Promise<{ actor: Actor; key: Hex }> {
  const key = generatePrivateKey();
  await forkTestClient().setBalance({ address: privateKeyToAccount(key).address, value: wei });
  return { actor: await makeActor(name, key, "fork"), key };
}

/** Deploys the earlier contracts and seats a wallet there with a stack, no lobby balance and no hand open. Its operator and relayer are its own, so the run's audit sees none of it. */
export async function stageEarlierSeat(config: Deployment["config"], print: (line: string) => void): Promise<EarlierStage> {
  const [{ actor: operator }, { actor: relayer }, { actor: wallet, key }] = await Promise.all([
    fundedActor("earlier operator", ROLE_WEI), fundedActor("earlier relayer", ROLE_WEI), fundedActor("earlier guest", WALLET_WEI),
  ]);
  const log = new RunLog();
  const { relayer: _current, ...table } = config;
  const deployment = await deploySlice(operator, log, relayer.signer.address, privateKeyToAccount(generatePrivateKey()).address, table);
  const player: PlayerCtx = { index: PLAYER_INDEX, wallet, session: privateKeyToAccount(generatePrivateKey()), nextNonce: BigInt(Date.now()) };
  const env: MoneyEnv = { deployment, relayer, players: [player], log, client: operator.signer.publicClient, chainId: ADIRI.chainId, print };
  await deposit(env, player, REBUY_WEI, true);
  await buyIn(env, player, 0, REBUY_WEI);
  print(`Earlier deployment for --earlier-seat: vault ${deployment.vault}, ledger ${deployment.ledger}; ${wallet.signer.address} sits at table ${deployment.table} with ${formatEther(REBUY_WEI)} test TEL`);
  return { deployment, wallet, key, stackWei: REBUY_WEI };
}

/** The cashier's text and boxes of the two earlier-deployment blocks; the run's own collector reads text inside the table only. */
const ROWS_JS = `(() => {
  const rectOf = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  const idOf = (e) => (e.getAttribute('data-testid') || e.closest('[data-testid]').getAttribute('data-testid') + '.' + e.tagName.toLowerCase());
  const drawer = document.querySelector('[data-testid="table-drawer"]').getBoundingClientRect();
  const texts = [], cut = [], boxes = [];
  for (const root of document.querySelectorAll('[data-testid="earlier-seats"], [data-testid="earlier-vaults"]')) {
    for (const e of root.querySelectorAll('*')) {
      const r = rectOf(e);
      if (r.w <= 1 || r.h <= 1 || getComputedStyle(e).visibility === 'hidden') continue;
      if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) texts.push({ id: idOf(e), px: parseFloat(getComputedStyle(e).fontSize), animating: false });
      if ((e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1) || r.x < drawer.left - 1 || r.x + r.w > drawer.right + 1) cut.push({ id: idOf(e), rect: r });
      if (e.matches('button, dt, dd')) boxes.push({ id: idOf(e), rect: r });
    }
  }
  return { texts, cut, boxes };
})()`;

interface RowReading {
  texts: { id: string; px: number; animating: boolean }[];
  cut: { id: string; rect: Rect }[];
  boxes: { id: string; rect: Rect }[];
}

const overlap = (a: Rect, b: Rect): boolean => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1;

/**
 * The layout rules on the earlier-deployment rows of one page: the run's own phone rules (tap area, text size, sideways
 * scroll) on what the run's collector reads of their buttons, plus cut labels and overlapping rows. Nothing is relaxed.
 */
async function measureRows(page: Page, prefix: string, moment: string): Promise<{ problems: LayoutProblem[]; buttons: number; texts: number }> {
  await page.locator('[data-testid^="earlier-"] button').first().scrollIntoViewIfNeeded();
  const [reading, rows] = await Promise.all([readLayout(page), page.evaluate(ROWS_JS) as Promise<RowReading>]);
  const controls = reading.phone?.controls.filter((c) => c.id.startsWith("earlier-")) ?? [];
  const phone = reading.phone == null ? null : { ...reading.phone, controls, texts: rows.texts, band: [] };
  const found = problemsOfReading({ ...reading, items: [], phone }, moment, prefix);
  const problem = (rule: string, a: string, rectA: Rect, b: string, rectB: Rect): LayoutProblem => ({ rule, a: `${prefix}:${a}`, b, rectA, rectB, moment });
  for (const c of rows.cut) found.push(problem("earlier row: cut", c.id, c.rect, "drawer", c.rect));
  for (const [i, a] of rows.boxes.entries()) for (const b of rows.boxes.slice(i + 1)) if (overlap(a.rect, b.rect)) found.push(problem("earlier row: overlap", a.id, a.rect, b.id, b.rect));
  // The run's ordinary check of the same moment; on a phone it judges nothing while the drawer covers the table.
  found.push(...(await checkLayout(page, moment, prefix)));
  // On a phone page only the buttons the collector read were judged; none read means the tap rule saw nothing.
  const buttons = isPhone(page) ? controls.length : await page.locator('[data-testid^="earlier-"] button').count();
  return { problems: found, buttons, texts: rows.texts.length };
}

export interface EarlierSeatRun {
  stage: EarlierStage;
  /** The current deployment's reader; only its client is used. */
  client: ChainReader["client"];
  headed: boolean;
  /** The run's list of layout problems: what is found here ends up in its "Layout:" line and fails it. */
  layoutProblems: LayoutProblem[];
  violations: string[];
  print: (line: string) => void;
}

export async function proveEarlierSeat({ stage, client, headed, layoutProblems, violations, print }: EarlierSeatRun): Promise<void> {
  const reader: ChainReader = { client, deployment: stage.deployment };
  const owner = stage.wallet.signer.address;
  const expect = (ok: boolean, what: string): void => void (ok ? print(`ok: ${what}`) : violations.push(`earlier seat: ${what}`));
  const browser = await launchChrome(headed);
  const opened: Player[] = [];
  try {
    const desktop = await openPlayer(browser, PLAYER_INDEX, USERNAME, stage.wallet, stage.key, new RunLog(), "fork", DESKTOP);
    const phone = await openPlayer(browser, PLAYER_INDEX, USERNAME, stage.wallet, stage.key, new RunLog(), "fork", DESKTOP, true);
    for (const p of [desktop, phone]) p.wallet.extraReads.add("eth_getCode");
    // One after the other: the first claims the username, the second finds the profile.
    for (const p of [desktop, phone]) await signInAndClaim(p, COUNTRY);
    opened.push(desktop, phone);
    const pages: readonly [string, Player][] = [["earlier-desktop", desktop], ["earlier-phone", phone]];
    const measure = async (moment: string): Promise<boolean> => {
      let all = true;
      for (const [name, p] of pages) {
        await ensureDrawerOpen(p.page);
        const m = await measureRows(p.page, name, moment);
        layoutProblems.push(...m.problems);
        all &&= m.buttons > 0 && m.texts > 0;
      }
      return all;
    };
    const shown = async (p: Player, id: string): Promise<void> => {
      await ensureDrawerOpen(p.page);
      await p.page.getByTestId(id).waitFor({ state: "visible", timeout: chainWaitMs("fork", STEP_MS) });
    };
    const amountIn = async (p: Player, id: string): Promise<string | null> => amountOfText(await p.page.getByTestId(id).textContent());

    for (const [, p] of pages) await shown(p, "earlier-seat-row-0");
    const before = { wallet: await client.getBalance({ address: owner }), seated: await seatedAt(reader, owner), lobby: await lobbyOf(reader, owner) };
    expect(before.seated.seated && (await stackAt(reader, before.seated.seat)) === stage.stackWei && before.lobby === 0n, `before the press the chain holds ${stage.stackWei} wei in a seat of the earlier table and no lobby balance`);
    for (const [name, p] of pages) expect((await amountIn(p, "earlier-seat-stack-0")) === pageText(stage.stackWei), `${name} shows the seat row with the stack of ${pageText(stage.stackWei)}`);
    const seatMeasured = await measure("earlier-seat");

    await press(phone.page, phone.page.getByTestId("earlier-seat-leave-0"));
    await waitUntil("the earlier seat to be freed", chainWaitMs("fork", STEP_MS), async () => ((await seatedAt(reader, owner)).seated ? undefined : true));
    for (const [, p] of pages) {
      await shown(p, "earlier-vault-balance-0");
      await p.page.getByTestId("earlier-seat-row-0").waitFor({ state: "detached", timeout: chainWaitMs("fork", STEP_MS) });
    }
    expect((await lobbyOf(reader, owner)) === stage.stackWei, `after "Leave this seat" on the phone the seat is empty and the earlier vault holds ${stage.stackWei} wei for the owner`);
    for (const [name, p] of pages) expect((await amountIn(p, "earlier-vault-balance-0")) === pageText(stage.stackWei), `${name} shows the earlier-vault balance of ${pageText(stage.stackWei)} and no seat row`);
    const balanceMeasured = await measure("earlier-balance");

    await ensureDrawerOpen(desktop.page);
    await press(desktop.page, desktop.page.getByTestId("earlier-vault-withdraw-0"));
    await waitUntil("the earlier vault to be empty", chainWaitMs("fork", STEP_MS), async () => ((await lobbyOf(reader, owner)) === 0n ? true : undefined));
    await Promise.all([desktop.wallet.settled(), phone.wallet.settled()]);
    const sent = [...phone.wallet.sent, ...desktop.wallet.sent];
    let gas = 0n;
    for (const tx of sent) {
      const receipt = await client.getTransactionReceipt({ hash: tx.hash });
      gas += receipt.gasUsed * receipt.effectiveGasPrice;
    }
    const gained = (await client.getBalance({ address: owner })) - before.wallet;
    expect(sent.map((t) => t.kind).join(" ") === "requestLeaveDirect withdraw" && gained === stage.stackWei - gas, `the wallet received ${gained} wei = the stack ${stage.stackWei} - ${gas} gas of its requestLeaveDirect and withdraw`);
    expect(seatMeasured && balanceMeasured, "the layout rules measured the seat row and the balance row on earlier-desktop (1280x1100) and earlier-phone (390x844)");
  } catch (error) {
    // The run prints the logs of its own pages only, so these two pages' go into the error.
    const seen = await Promise.all(opened.map(async (p, i) => {
      const block = await p.page.locator('[data-testid="earlier-seats"], [data-testid="earlier-vaults"]').allInnerTexts().catch(() => []);
      return `--- earlier page ${i} ---\nrows: ${block.join(" | ")}\nsent: ${p.wallet.sent.map((t) => t.kind).join(" ")}; failures: ${p.wallet.failures.join(" ")}\n${p.logs.join("\n")}`;
    }));
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${seen.join("\n")}`);
  } finally {
    await browser.close().catch(() => undefined);
  }
}
