import { formatEther } from "viem";
import { lobbyOf, seatedAt, type ChainReader } from "./chainView.js";
import { ensureDrawerClosed, ensureDrawerOpen } from "./drawer.js";
import { TABLE_ID, WEB_ORIGIN } from "./env.js";
import { buyInProblem, feeTextProblems } from "./feeRules.js";
import { isPhone, press } from "./phone.js";
import { waitUntil, type Player } from "./player.js";
import { pageText, typedAmount } from "./display.js";
import { amountOfText, snapshotOf } from "./snapshot.js";
import { chainWaitMs } from "./waits.js";

// Fork values. A wait that a transaction has to end goes through chainWaitMs, which stretches it on the real chain.
const STEP_MS = 90_000;
const SEAT_MS = 75_000;

const tid = (p: Player, id: string) => p.page.getByTestId(id);

export async function openTable(p: Player, tableId: number = TABLE_ID): Promise<void> {
  await p.page.goto(`${WEB_ORIGIN}/table/${tableId}`);
  await waitUntil(`${p.label}: the table page to load`, STEP_MS, async () => ((await snapshotOf(p.page)).state !== null ? true : undefined));
}

async function stateOf(p: Player): Promise<string | null> {
  return (await snapshotOf(p.page)).state;
}

async function waitState(p: Player, wanted: readonly string[], waitMs: number = STEP_MS): Promise<string> {
  return waitUntil(`${p.label}: connection state ${wanted.join(" or ")}`, waitMs, async () => {
    const s = await stateOf(p);
    return s !== null && wanted.includes(s) ? s : undefined;
  });
}

/** Pure: after sign-in, only a wallet without a profile claims a name. A resumed table keeps its profiles, so the claim is skipped there. */
export function needsClaim(stateAfterSignIn: string): boolean {
  return stateAfterSignIn === "needs-profile";
}

/** Pure: the page is the profile form (the table sends a signed-in player without a profile there by itself). */
export function onWelcomePage(url: string): boolean {
  try {
    return new URL(url).pathname === "/welcome";
  } catch {
    return false;
  }
}

/** Pure: whether the page is back on a table (after the form the player returns to the table it came from). */
export function onTablePage(url: string): boolean {
  try {
    return new URL(url).pathname.startsWith("/table/");
  } catch {
    return false;
  }
}

/**
 * Pure: what the page says right after the wallet signed in. "claim" when it stands on the profile form, "done" when the
 * table is up with a profile (the page may still want its session key), undefined while it is still deciding. A wallet
 * without a profile shows "needs-profile" for a moment before the redirect to the form.
 */
export function signInOutcome(url: string, state: string | null): "claim" | "done" | undefined {
  if (onWelcomePage(url)) return "claim";
  if (state === "needs-session-key" || state === "ready") return "done";
  return undefined;
}

/** How long a page may show "needs-profile" without leaving for the form before the runner goes there itself. */
const REDIRECT_GRACE_MS = 8_000;

/** Waits for an enabled control, then clicks it. The page disables its buttons while a click is in flight, and a click on a disabled one does nothing. */
export async function clickWhenEnabled(p: Player, testId: string, what: string, inDrawer = false): Promise<void> {
  const button = tid(p, testId);
  await waitUntil(`${p.label}: ${what} to be enabled`, chainWaitMs(p.mode, STEP_MS), async () => {
    if (await dismissTopUp(p)) return undefined;
    // The drawer may close by itself (a player sitting down), so it is checked on every poll, not once.
    if (inDrawer) await ensureDrawerOpen(p.page);
    return (await button.count()) > 0 && (await button.isEnabled()) ? true : undefined;
  });
  await press(p.page, button);
}

/**
 * The out-of-chips popup is a modal over the table: presses its "Leave seat" and waits for it to go, so a run buys in the
 * way it always has. Returns whether it was there.
 */
export async function dismissTopUp(p: Player): Promise<boolean> {
  const panel = tid(p, "top-up-panel");
  if (!(await panel.isVisible())) return false;
  await press(p.page, panel.getByTestId("top-up-leave"), { timeout: 5_000 }).catch(() => undefined);
  await panel.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);
  return true;
}

/**
 * The session-key prompt opens over the stage by itself while the key is not usable and would cover the Sit buttons.
 * Presses "Not now" when it is shown; returns whether it was. Never presses its other buttons.
 * While the cashier is open the prompt stays in the DOM but is hidden: it covers nothing, so there is nothing to press.
 */
export async function dismissKeyPrompt(p: Player): Promise<boolean> {
  const prompt = tid(p, "session-key-prompt");
  if (!(await prompt.isVisible())) return false;
  await press(p.page, prompt.getByRole("button", { name: "Not now" }), { timeout: 5_000 }).catch(() => undefined);
  return true;
}

async function pageState(p: Player): Promise<string | null> {
  try {
    return await stateOf(p);
  } catch {
    return null; // the page is navigating
  }
}

/**
 * Signs in with the wallet. A wallet without a profile is sent to the profile form by the table; the form is filled
 * there and the page returns to the table. A wallet that has a profile (a resumed table) goes straight to the table.
 */
export async function signInAndClaim(p: Player, country: string, tableId: number = TABLE_ID): Promise<void> {
  await openTable(p, tableId);
  await waitState(p, ["needs-sign-in"]);
  await press(p.page, tid(p, "connect-button"));
  let profileSince: number | null = null;
  const outcome = await waitUntil(`${p.label}: sign-in to finish (the profile form or the table)`, STEP_MS, async () => {
    const state = await pageState(p);
    const decided = signInOutcome(p.page.url(), state);
    if (decided !== undefined) return decided;
    if (state === "needs-profile") {
      profileSince ??= Date.now();
      if (Date.now() - profileSince > REDIRECT_GRACE_MS) await p.page.goto(`${WEB_ORIGIN}/welcome?next=${encodeURIComponent(`/table/${tableId}`)}`);
    }
    return undefined;
  });
  if (outcome === "claim") {
    await tid(p, "username-input").fill(p.username);
    await waitUntil(`${p.label}: the username to be available`, STEP_MS, async () => {
      const text = await tid(p, "username-availability").textContent();
      return text?.includes("Available") ? true : undefined;
    });
    await tid(p, "country-select").selectOption(country);
    await clickWhenEnabled(p, "welcome-submit", "the profile form's submit button");
    await p.page.waitForURL((url) => onTablePage(url.toString()) || url.pathname === "/account", { timeout: STEP_MS });
    if (!onTablePage(p.page.url())) await openTable(p, tableId);
  }
  await waitState(p, ["needs-session-key", "ready"]);
  await settleKeyDecision(p);
}

/** Types an amount into the cashier and sends it, then waits until the chain and the page agree on the lobby balance. */
export async function addTel(p: Player, wei: bigint, r: ChainReader): Promise<void> {
  const before = await lobbyOf(r, p.address);
  // The first deposit also registers the session key, but only once the page knows that key's state; until then it sends a plain deposit.
  await settleKeyDecision(p);
  await ensureDrawerOpen(p.page);
  await tid(p, "add-tel-amount").fill(typedAmount(wei));
  await clickWhenEnabled(p, "add-tel-button", "the cashier's Add TEL button", true);
  await waitUntil(`${p.label}: the lobby to grow by ${formatEther(wei)}`, chainWaitMs(p.mode, STEP_MS), async () => ((await lobbyOf(r, p.address)) >= before + wei ? true : undefined));
  await syncedBalances(p, r);
  await closeDrawerFor(p);
}

/** The film follows player0: once the runner is done with the drawer, player0's page goes back to its default. On a phone the drawer covers the table, so it always closes there. */
export async function closeDrawerFor(p: Player): Promise<void> {
  if (p.index === 0 || isPhone(p.page)) await ensureDrawerClosed(p.page);
}

/**
 * A resumed table: the chain still holds the session key of the earlier session, but this browser never had it, so the
 * cashier shows "Renew session key" instead of authorizing with the first deposit. Clicks it and waits until the key is active.
 */
export async function renewSessionKeyIfAsked(p: Player): Promise<boolean> {
  const found = await waitUntil(`${p.label}: the renew button or an active session key`, KEY_DECISION_MS, async () => {
    await ensureDrawerOpen(p.page);
    if ((await tid(p, "renew-session-key").count()) > 0) return "renew-session-key";
    if (await tid(p, "prompt-renew-key").isVisible()) return "prompt-renew-key";
    return (await pageState(p)) === "ready" ? "ready" : undefined;
  }).catch(() => "none");
  if (found === "ready" || found === "none") {
    await closeDrawerFor(p);
    return false;
  }
  await clickWhenEnabled(p, found, "the renew button", found === "renew-session-key");
  await waitState(p, ["ready"], chainWaitMs(p.mode, STEP_MS));
  await dismissKeyPrompt(p);
  await closeDrawerFor(p);
  return true;
}

const KEY_DECISION_MS = 15_000;

/**
 * Waits until the page knows what its session key needs (the prompt names it, or the key is already active), then
 * dismisses the prompt so it covers nothing. A page that never settles is left as it is: the step that needs the key fails by itself.
 */
export async function settleKeyDecision(p: Player): Promise<void> {
  await waitUntil(`${p.label}: the session-key decision`, KEY_DECISION_MS, async () => {
    const snap = await snapshotOf(p.page);
    return snap.keyPrompt !== null || snap.state === "ready" ? true : undefined;
  }).catch(() => undefined);
  await dismissKeyPrompt(p);
}

/** The cashier numbers on the page equal the chain's (as the page shows them: the display unit, truncated). */
export async function syncedBalances(p: Player, r: ChainReader): Promise<void> {
  await waitUntil(`${p.label}: page balances to match the chain`, chainWaitMs(p.mode, STEP_MS), async () => {
    await ensureDrawerOpen(p.page);
    const [wallet, lobby] = await Promise.all([r.client.getBalance({ address: p.address }), lobbyOf(r, p.address)]);
    const snap = await snapshotOf(p.page);
    const ok = amountOfText(snap.walletText) === pageText(wallet) && amountOfText(snap.lobbyText) === pageText(lobby);
    return ok ? true : undefined;
  });
}

/** Sits at the first empty seat the page offers, with the given buy-in, and waits until the seat is the player's own. */
export async function sitDown(p: Player, wei: bigint, preferred: number, r: ChainReader, fixedStack = false): Promise<number> {
  const seat = await waitUntil(`${p.label}: a seat to sit at`, chainWaitMs(p.mode, STEP_MS), async () => {
    const snap = await snapshotOf(p.page);
    const open = snap.seats.filter((s) => s.canSit);
    return open.find((s) => s.n === preferred)?.n ?? open[0]?.n;
  });
  const { minBuyIn, handFee } = r.deployment.config;
  const tooSmall = buyInProblem(wei, minBuyIn, handFee);
  if (tooSmall !== null) throw new Error(`${p.label}: ${tooSmall}`);
  await dismissKeyPrompt(p);
  await dismissTopUp(p);
  await clickWhenEnabled(p, `sit-here-${seat}`, `the Sit button of seat ${seat}`);
  // A tournament's dialog asks for no amount: everybody starts with the same stack.
  if (!fixedStack) await tid(p, "sit-amount").fill(typedAmount(wei));
  // The fee has to be on the page before a player sits: in the buy-in dialog and in the top bar.
  const textOf = async (id: string): Promise<string | null> => (await tid(p, id).count()) > 0 ? await tid(p, id).first().textContent() : null;
  const feeProblems = feeTextProblems(p.label, handFee, await textOf("sit-hand-fee"), await textOf("hand-fee"));
  if (feeProblems.length > 0) throw new Error(feeProblems.join("; "));
  await clickWhenEnabled(p, "sit-confirm", "the sit confirmation");
  await waitUntil(`${p.label}: seat ${seat} to be mine`, chainWaitMs(p.mode, SEAT_MS), async () => {
    const snap = await snapshotOf(p.page);
    return snap.seats.find((s) => s.n === seat)?.mine === true ? true : undefined;
  });
  if (!(await seatedAt(r, p.address)).seated) throw new Error(`${p.label}: the page shows a seat the chain does not`);
  return seat;
}

export async function leaveTable(p: Player): Promise<void> {
  await clickWhenEnabled(p, "leave-table", "the leave button");
}

/** The Withdraw button is never disabled: this line shows a withdrawal still in flight, and the page ignores a second click for the same amount. */
export async function withdrawalsPending(p: Player): Promise<boolean> {
  return (await tid(p, "withdraw-pending").count()) > 0;
}

/** Withdraws the whole lobby balance through the cashier; the amount is read from the chain so it is exact. */
export async function withdrawAll(p: Player, r: ChainReader): Promise<bigint> {
  const lobby = await lobbyOf(r, p.address);
  if (lobby === 0n) return 0n;
  await ensureDrawerOpen(p.page);
  await waitUntil(`${p.label}: an earlier withdrawal to end`, chainWaitMs(p.mode, STEP_MS), async () => ((await withdrawalsPending(p)) ? undefined : true));
  await tid(p, "withdraw-amount").fill(typedAmount(lobby));
  await clickWhenEnabled(p, "withdraw-button", "the cashier's Withdraw button", true);
  await waitUntil(`${p.label}: the lobby to be empty`, chainWaitMs(p.mode, STEP_MS), async () => ((await lobbyOf(r, p.address)) === 0n ? true : undefined));
  await syncedBalances(p, r);
  await closeDrawerFor(p);
  return lobby;
}
