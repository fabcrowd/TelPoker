import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import type { Mode } from "../../mode.js";
import { RESULTS_ROOT } from "../../results.js";
import { checkLayout } from "./layoutCheck.js";
import { dedupeProblems, layoutReport, READING_GAP_MS, stableProblems, type LayoutProblem } from "./layoutGeometry.js";
import { press, TapProof } from "./phone.js";
import type { Player } from "./player.js";
import { snapshotOf, type PageSnap } from "./snapshot.js";

// Film mode: viewport frames of player0's page and the spectator's page, for a person to review the page's motion afterwards.
// It reads pages and writes files only. It never decides anything of the run and its failures never reach the audit.

/** Milliseconds between two frames of a burst, and how long a burst lasts. */
export const FRAME_EVERY_MS = 250;
export const BURST_MS = 6_000;
/** The result burst is longer: the page holds the finished hand on the felt while its result sequence plays. */
export const RESULT_BURST_MS = 8_000;
/** No more frames than this in one session; a long table would otherwise fill the disk. */
export const MAX_FRAMES = 700;

/** The file of the layout problems, next to the frames. */
export const LAYOUT_FILE = "layout.json";

/** Pure: whether a burst frame is the first of its burst or the last one (no further frame fits before the burst ends). */
export const isEdgeFrame = (framesSoFar: number, nextAt: number, until: number): boolean => framesSoFar === 0 || nextAt > until;

/** Pure: how long the burst of a moment lasts. */
export const burstLength = (moment: string): number => (moment === "result" ? RESULT_BURST_MS : BURST_MS);
/** Bursts happen only in this many first hands; the one-time states are filmed whenever they first occur. */
export const FILMED_HANDS = 3;
const JPEG_QUALITY = 60;
const POLL_MS = 100;
const SHOT_TIMEOUT_MS = 5_000;
const PHONE_TAP_TIMEOUT_MS = 1_000;
const RAISE_SLIDER = ".tp-slider input";
/** The players' viewport in film mode: what a desktop player sees. */
export const FILM_VIEWPORT = { width: 1440, height: 900 } as const;

export type BurstMoment = "hole" | "flop" | "turn" | "river" | "result";
export type StateMoment =
  | "key-prompt" | "username-step" | "sitting" | "cashier-confirm" | "cashier-wait" | "pre-queued" | "hand-log" | "revealed-hand"
  | "receipt-chip" | "compact-log" | "your-hand" | "hero-turn";

export interface Moments {
  bursts: BurstMoment[];
  /** States that are true in this snapshot; the film takes a frame of each the first time it is seen. */
  states: StateMoment[];
}

const ownCount = (s: PageSnap | null): number => (s === null ? 0 : s.cards.filter((c) => c.area === "own").length);
const boardCount = (s: PageSnap | null): number => (s === null ? 0 : s.cards.filter((c) => c.area === "board").length);
const STREETS: readonly (readonly [number, BurstMoment])[] = [[3, "flop"], [4, "turn"], [5, "river"]];

/** Pure: what happened on the page between two consecutive snapshots, and which one-time states it shows now. */
export function detectMoments(prev: PageSnap | null, cur: PageSnap, url: string): Moments {
  const bursts: BurstMoment[] = [];
  if (ownCount(cur) === 2 && ownCount(prev) !== 2) bursts.push("hole");
  for (const [n, name] of STREETS) if (boardCount(cur) >= n && boardCount(prev) < n) bursts.push(name);
  // A result already on the page when the film starts (an earlier hand) is not "arriving".
  if (prev !== null && cur.resultHand !== null && cur.resultHand !== prev.resultHand) bursts.push("result");
  const states: StateMoment[] = [];
  if (cur.keyPromptVisible) states.push("key-prompt");
  if (isWelcomeUrl(url)) states.push("username-step");
  if (cur.sitting) states.push("sitting");
  if (cur.cashierLabel?.includes("Confirm in your wallet") === true) states.push("cashier-confirm");
  if (cur.cashierLabel?.includes("Waiting for the chain") === true) states.push("cashier-wait");
  if (cur.preQueued) states.push("pre-queued");
  if (cur.logOpen) states.push("hand-log");
  if (cur.cards.some((c) => c.area === "revealed")) states.push("revealed-hand");
  if (cur.receiptChip) states.push("receipt-chip");
  if (cur.compactLog) states.push("compact-log");
  if (cur.toCall) states.push("your-hand");
  if (cur.heroTurn) states.push("hero-turn");
  return { bursts, states };
}

function isWelcomeUrl(url: string): boolean {
  try {
    return new URL(url).pathname === "/welcome";
  } catch {
    return false;
  }
}

/** Pure: whether a hand is one of the first `limit` hands the film has seen (a hand it never saw running is not). */
export function withinFirstHands(handId: string | null, order: readonly string[], limit: number = FILMED_HANDS): boolean {
  if (handId === null || handId === "none") return false;
  const at = order.indexOf(handId);
  return at >= 0 && at < limit;
}

/** A page the film measures and films, under the name its problems and frames carry. */
export interface FilmPage {
  name: string;
  page: Page;
  phone: boolean;
}

const PHONE_PREFIX = "phone-";
/** States of player0 before it plays: a phone player may be at its own cashier or wallet then, so the phones are not measured. */
const BEFORE_PLAY: readonly string[] = ["key-prompt", "username-step", "sitting", "cashier-confirm", "cashier-wait"] satisfies StateMoment[];

/** Pure: the pages a moment measures and films. */
export const pagesFor = (moment: string, pages: readonly FilmPage[]): FilmPage[] => pages.filter((p) => !p.phone || !BEFORE_PLAY.includes(moment));

/** Pure: the file name of a frame, e.g. 0042-player0-flop.jpg, or phone-0042-spectator-flop.jpg for a phone page. */
export function frameName(counter: number, page: string, moment: string): string {
  if (page.startsWith(PHONE_PREFIX)) return `${PHONE_PREFIX}${frameName(counter, page.slice(PHONE_PREFIX.length), moment)}`;
  const safe = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "frame";
  return `${String(counter).padStart(4, "0")}-${safe(page)}-${safe(moment)}.jpg`;
}

/** Pure: the directory of one session's frames. */
export const filmDir = (mode: Mode, sessionId: string, root: string = RESULTS_ROOT): string => join(root, mode, "film", sessionId);

/** Pure: where the layout problems go: next to the frames with a film, else results/<mode>/layout.<sessionId>.json. */
export const layoutPathFor = (mode: Mode, sessionId: string, withFrames: boolean, root: string = RESULTS_ROOT): string =>
  withFrames ? join(filmDir(mode, sessionId, root), LAYOUT_FILE) : join(root, mode, `layout.${sessionId}.json`);

export class Film {
  readonly dir: string;
  private counter = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private current: Promise<void> = Promise.resolve();
  private stopped = false;
  private prev: PageSnap | null = null;
  private readonly order: string[] = [];
  private readonly seen = new Set<StateMoment>();
  private burst: { moment: string; until: number; nextAt: number; frames: number } | null = null;
  /** Layout problems of player0's page and the spectator's, without a second entry for the same (rule, a, b). */
  readonly layoutProblems: LayoutProblem[] = [];
  private queuedPre = false;
  private readonly pages: FilmPage[];
  /** The phone frames have their own count and cap, so they take none of the others' room. */
  private phoneCounter = 0;
  /** Phone pages whose table was there to judge at least once. */
  private readonly measured = new Set<string>();
  private readonly presetTap = new TapProof("act-preset-0");
  private readonly sliderTap = new TapProof("raise slider");
  private readonly preActionTap = new TapProof("pre-checkfold");
  private phoneTurns = 0;

  constructor(
    mode: Mode,
    sessionId: string,
    private readonly player0: Page,
    spectator: Page,
    private readonly print: (line: string) => void,
    root: string = RESULTS_ROOT,
    /** False: the layout check only (a fork run without --film): no frames, no film directory, no pre-action click. */
    private readonly writeFrames: boolean = true,
    /** Phone-size pages of the same table, named phone-<who>. */
    phones: readonly { name: string; page: Page }[] = [],
  ) {
    this.pages = [{ name: "player0", page: player0, phone: false }, { name: "spectator", page: spectator, phone: false }, ...phones.map((p) => ({ ...p, phone: true }))];
    this.dir = filmDir(mode, sessionId, root);
    this.layoutFile = layoutPathFor(mode, sessionId, writeFrames, root);
    if (writeFrames) {
      rmSync(this.dir, { recursive: true, force: true });
      mkdirSync(this.dir, { recursive: true });
    }
  }

  /** Where the full list of layout problems is written at stop. */
  readonly layoutFile: string;

  get frames(): number {
    return this.counter;
  }

  start(): void {
    this.print(this.writeFrames ? `Film: frames go to ${this.dir}` : "Layout check on (no film)");
    const loop = (): void => {
      if (this.stopped) return;
      this.current = this.step().finally(() => {
        if (!this.stopped) this.timer = setTimeout(loop, POLL_MS);
      });
    };
    loop();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    await this.current;
    if (this.writeFrames) this.print(`Film: ${this.counter} frames${this.phoneCounter > 0 ? ` and ${this.phoneCounter} phone frames` : ""} in ${this.dir}`);
    this.closePhones();
    try {
      mkdirSync(dirname(this.layoutFile), { recursive: true });
      writeFileSync(this.layoutFile, `${JSON.stringify(this.layoutProblems, null, 2)}\n`);
    } catch {
      // The layout file is a report; a disk error never reaches the run.
    }
    for (const line of layoutReport(this.layoutProblems)) this.print(line);
  }

  /** Called by the runner just before player0 clicks an action: the burst then catches the pending state. */
  actionClick(p: Player): void {
    if (p.index !== 0 || this.stopped) return;
    if (withinFirstHands(this.prev?.hand ?? null, this.order)) this.startBurst("action", Date.now());
  }

  /**
   * Called by the runner when it is a phone player's turn, before the action: measures the action area, then once in the
   * run taps a preset and the slider, and measures the page again. A page that is not one of the film's phones is left alone.
   */
  async phoneTurn(p: Player): Promise<void> {
    const phone = this.pages.find((x) => x.phone && x.page === p.page);
    if (phone === undefined || this.stopped) return;
    this.phoneTurns += 1;
    const first = this.phoneTurns === 1;
    await this.checkPages("hero-turn", [phone]);
    if (first) await this.shoot([phone], "hero-turn");
    const preset = p.page.getByTestId(this.presetTap.control);
    const slider = p.page.locator(RAISE_SLIDER);
    const tappedPreset = await this.tapOnce(this.presetTap, preset, p.page);
    const tappedSlider = await this.tapOnce(this.sliderTap, slider, p.page);
    if (!tappedPreset && !tappedSlider) return;
    await this.checkPages("hero-turn-raise", [phone]);
    await this.shoot([phone], "hero-turn-raise");
  }

  /** Taps a control that shows and can be used, when its proof is still wanted. True when the tap landed now. */
  private async tapOnce(proof: TapProof, target: Locator, page: Page): Promise<boolean> {
    const usable = async (): Promise<boolean> => (await target.count()) > 0 && (await target.isEnabled());
    if (!proof.wanted || !(await usable().catch(() => false))) return false;
    return proof.attempt(() => press(page, target, { timeout: PHONE_TAP_TIMEOUT_MS }), usable);
  }

  /** Once in the run: a phone player's pre-action is tapped on, measured, and tapped off again. */
  private async phonePreAction(): Promise<void> {
    if (!this.preActionTap.wanted) return;
    for (const phone of this.pages.filter((p) => p.phone)) {
      const target = phone.page.getByTestId(this.preActionTap.control);
      if (!(await this.tapOnce(this.preActionTap, target, phone.page))) continue;
      await this.checkPages("pre-action", [phone]);
      await this.shoot([phone], "pre-action");
      // Off again only while it is still on: the turn may have come and used it meanwhile.
      if ((await target.getAttribute("aria-pressed", { timeout: PHONE_TAP_TIMEOUT_MS }).catch(() => null)) === "true") await press(phone.page, target, { timeout: PHONE_TAP_TIMEOUT_MS }).catch(() => undefined);
      return;
    }
  }

  /** At the end: a phone page that was never judged, or a control that refused its taps, is a problem too, so the phone pass cannot pass by not looking. */
  private closePhones(): void {
    const phones = this.pages.filter((p) => p.phone);
    if (phones.length === 0) return;
    const none = { x: 0, y: 0, w: 0, h: 0 };
    const add = (rule: string, a: string): void => void this.layoutProblems.push({ rule: `phone: ${rule}`, a, b: "run", rectA: none, rectB: none, moment: "end" });
    if (this.order.length > 0) for (const p of phones) if (!this.measured.has(p.name)) add("the page was never measured", p.name);
    if (this.phoneTurns === 0) return;
    const proofs = [this.presetTap, this.sliderTap, this.preActionTap];
    for (const proof of proofs) if (proof.failed) add("the control does not take a tap", proof.control);
    this.print(`Phone player: ${this.phoneTurns} turns measured; ${proofs.map((t) => `${t.control} ${t.done ? "tapped" : t.failed ? "refused its taps" : "not reached"}`).join(", ")}`);
  }

  private startBurst(moment: string, now: number): void {
    this.burst = { moment, until: now + burstLength(moment), nextAt: now, frames: 0 };
  }

  private async step(): Promise<void> {
    try {
      const now = Date.now();
      const snap = await snapshotOf(this.player0).catch(() => null);
      if (snap !== null) {
        if (snap.hand !== null && snap.hand !== "none" && !this.order.includes(snap.hand)) this.order.push(snap.hand);
        const found = detectMoments(this.prev, snap, this.player0.url());
        for (const moment of found.bursts) {
          const hand = moment === "result" ? snap.resultHand : snap.hand;
          if (withinFirstHands(hand, this.order)) this.startBurst(moment, now);
        }
        // Every result is measured, in the first hands or not, with or without frames.
        if (found.bursts.includes("result")) await this.checkPages("result");
        for (const state of found.states) {
          if (this.seen.has(state)) continue;
          this.seen.add(state);
          await this.frame(state);
        }
        if (this.writeFrames && snap.preActions && !this.queuedPre) {
          this.queuedPre = true;
          await this.player0.getByTestId("pre-checkfold").click({ timeout: 1_000 }).catch(() => undefined);
        }
        await this.phonePreAction();
        this.prev = snap;
      }
      if (this.burst !== null && now <= this.burst.until && now >= this.burst.nextAt) {
        this.burst.nextAt = now + FRAME_EVERY_MS;
        const edge = isEdgeFrame(this.burst.frames, this.burst.nextAt, this.burst.until);
        this.burst.frames += 1;
        await this.frame(this.burst.moment, edge);
      } else if (this.burst !== null && now > this.burst.until) this.burst = null;
    } catch {
      // A page that is closing or navigating has nothing to film this round.
    }
  }

  /**
   * Measures the moment's pages twice, READING_GAP_MS apart, and keeps a problem only when both readings have it (a transient overlap
   * does not count), the first time its (rule, a, b) is seen.
   */
  private async checkPages(moment: string, pages: readonly FilmPage[] = pagesFor(moment, this.pages)): Promise<void> {
    const read = async (): Promise<LayoutProblem[]> => (await Promise.all(pages.map((p) => checkLayout(p.page, moment, p.name, () => this.measured.add(p.name))))).flat();
    const first = await read();
    if (first.length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, READING_GAP_MS));
    this.layoutProblems.push(...dedupeProblems(this.layoutProblems, stableProblems(first, await read())));
  }

  /** Measures the moment's pages and takes one frame of each, named by the moment. */
  private async frame(moment: string, checkLayout: boolean = true): Promise<void> {
    if (checkLayout) await this.checkPages(moment);
    await this.shoot(pagesFor(moment, this.pages), moment);
  }

  /** One frame of each page. A failed screenshot is skipped. */
  private async shoot(pages: readonly FilmPage[], moment: string): Promise<void> {
    if (!this.writeFrames) return;
    const room = pages.filter((p) => (p.phone ? this.phoneCounter : this.counter) < MAX_FRAMES);
    await Promise.all(
      room.map(async ({ name, page, phone }) => {
        const file = join(this.dir, frameName(phone ? ++this.phoneCounter : ++this.counter, name, moment));
        await page.screenshot({ path: file, type: "jpeg", quality: JPEG_QUALITY, fullPage: false, timeout: SHOT_TIMEOUT_MS }).catch(() => undefined);
      }),
    );
  }
}
