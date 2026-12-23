import { allInRaiseTo, handChainView, handIsOver, turnTimedOut, type ChainReader } from "./chainView.js";
import { typedAmount, weiOfPageText } from "./display.js";
import { press } from "./phone.js";
import { sleep, waitUntil, type Player } from "./player.js";
import type { Decision } from "./policy.js";
import { snapshotOf, type PageSnap } from "./snapshot.js";
import { chainWaitMs } from "./waits.js";

const BUMP_WEI = 100_000_000_000_000n;
const MAX_BUMPS = 5;
const ERROR_WAIT_MS = 400;
const APPLY_MS = 90_000;
const SMALL_RAISE_STEPS = 3n;
/** The page keeps the all-in question for 3 s; the second press has to land within them. */
const CONFIRM_PRESS_MS = 2_500;
const MAX_CONFIRM_TRIES = 3;
const HAND_ENDED = "the hand had already ended";
const WAIT_RAN_OUT = "the wait ran out";
const TIMED_OUT_FIRST = "the turn was timed out first";

/** "100 to 10,000" as the raise box shows it, in the display unit (2 decimals at most, truncated). */
export function parseRaiseHint(hint: string | null): { min: bigint; max: bigint } | null {
  const match = /^([0-9.,]+) to ([0-9.,]+)$/.exec(hint ?? "");
  if (match === null) return null;
  const [min, max] = [weiOfPageText(match[1] as string), weiOfPageText(match[2] as string)];
  return min === null || max === null ? null : { min, max };
}

export interface ActEnv {
  reader: ChainReader;
  bigBlind: bigint;
  handId: bigint;
  /** Table seat number of the acting player. */
  seat: number;
  latenciesMs: number[];
  /** The run seeded generator, so the recorded seed reproduces the raise sizes. */
  rng: () => number;
  /** Film mode: called just before the click, so the frames catch the pending state. */
  onBeforeClick?: (p: Player) => void;
  /** Called with the reason when `perform` returns false. */
  onMissed?: (why: string) => void;
}

/**
 * Presses an action button, and presses it again when the page asks for it: an all-in raise and a fold with a free check
 * only arm the button (data-confirm="true") on the first press. The page decides when to ask, so no amount is compared here.
 * The second press goes to the armed button only, so it can never be a first press of something else.
 * Returns false, without a further press, when `over` says the hand ended while the button was not there to press.
 */
export async function pressAction(p: Player, testId: string, what: string, over: () => Promise<boolean> = async () => false): Promise<boolean> {
  const button = p.page.getByTestId(testId);
  const armed = p.page.locator(`[data-testid="${testId}"][data-confirm="true"]`);
  for (let attempt = 0; attempt < MAX_CONFIRM_TRIES; attempt++) {
    const ready = await waitUntil(`${p.label}: ${what} to be enabled`, chainWaitMs(p.mode, APPLY_MS), async () => {
      if ((await button.count()) > 0 && (await button.isEnabled())) return true;
      return (await over()) ? false : undefined;
    });
    if (!ready) return false;
    await press(p.page, button);
    if ((await armed.count()) === 0) return true;
    const pressed = await press(p.page, armed, { timeout: CONFIRM_PRESS_MS }).then(() => true, () => false);
    if (pressed) return true;
  }
  throw new Error(`${p.label}: ${what} asked for a second press ${MAX_CONFIRM_TRIES} times and never took it`);
}

/** Types a raise-to amount and clicks. The page's own bounds check answers an amount it refuses; the amount is bumped a few times. */
async function raise(p: Player, snap: PageSnap, size: "allIn" | "min" | "small", env: ActEnv, over: () => Promise<boolean>): Promise<boolean> {
  const hint = parseRaiseHint(snap.bar.raiseHint);
  if (hint === null) return false;
  let to = size === "allIn" ? await allInRaiseTo(env.reader, env.handId, env.seat) : hint.min + (size === "small" ? env.bigBlind * (1n + BigInt(Math.floor(env.rng() * Number(SMALL_RAISE_STEPS)))) : 0n);
  if (size === "small" && to > hint.max) to = hint.max;
  for (let attempt = 0; attempt <= MAX_BUMPS; attempt++) {
    await p.page.getByTestId("act-raise-amount").fill(typedAmount(to));
    if (!(await pressAction(p, "act-raise", "the Raise button", over))) return false;
    await sleep(ERROR_WAIT_MS);
    if ((await snapshotOf(p.page)).actError === null) return true;
    if (size === "allIn") return false;
    to += BUMP_WEI;
  }
  return false;
}

/** Clicks the decision; false when the hand ended before the click could be made. */
async function click(p: Player, d: Decision, snap: PageSnap, env: ActEnv, over: () => Promise<boolean>): Promise<boolean> {
  try {
    if (d.kind === "raise") {
      if (await raise(p, snap, d.size, env, over)) return true;
      if (await over()) return false;
    }
    const fallback = d.kind === "raise" || d.kind === "wait" ? (snap.bar.check ? "check" : snap.bar.call ? "call" : "fold") : d.kind;
    return await pressAction(p, `act-${fallback}`, `the ${fallback} button of the action bar`, over);
  } catch (error) {
    // The bar leaves the page when the hand ends, also between the check of a button and its click.
    if (await over()) return false;
    throw error;
  }
}

/**
 * Clicks the decision on the page, then waits until the chain took the action and the page's action bar is gone.
 * Every wait ends at once when the hand is over, so a click that came too late costs that hand and no later one.
 */
export async function perform(p: Player, d: Decision, snap: PageSnap, env: ActEnv): Promise<boolean> {
  const missed = (why: string): false => {
    env.onMissed?.(why);
    return false;
  };
  const over = (): Promise<boolean> => handIsOver(env.reader, env.handId);
  const before = await handChainView(env.reader, env.handId);
  if (await handIsOver(env.reader, env.handId, before)) return missed(HAND_ENDED);
  const startedAt = Date.now();
  env.onBeforeClick?.(p);
  if (!(await click(p, d, snap, env, over))) return missed(HAND_ENDED);
  const applied = await waitUntil(`${p.label}: the chain to take the action`, chainWaitMs(p.mode, APPLY_MS), async () => {
    const view = await handChainView(env.reader, env.handId);
    if (view.nextSeq > before.nextSeq) return Date.now() - startedAt;
    return (await handIsOver(env.reader, env.handId, view)) ? "over" : undefined;
  }, 100).catch(() => null);
  if (applied === "over") return missed(HAND_ENDED);
  // A timeout advances the hand like an action does. A turn whose event cannot be read counts as acted, so a failed read never costs the run an action.
  const timedOut = applied !== null && (await turnTimedOut(env.reader, env.handId, before.nextSeq).catch(() => null)) === true;
  if (applied !== null && !timedOut) env.latenciesMs.push(applied);
  await waitUntil(`${p.label}: the action bar to go`, chainWaitMs(p.mode, APPLY_MS), async () => {
    const s = await snapshotOf(p.page);
    return !(s.bar.fold || s.bar.check || s.bar.call) || (await over()) ? true : undefined;
  }).catch(() => undefined);
  if (timedOut) return missed(TIMED_OUT_FIRST);
  return applied !== null || missed(WAIT_RAN_OUT);
}
