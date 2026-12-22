import { perform } from "./act.js";
import { Phase } from "@telcoinpoker/shared";
import { allowedFromSeconds, secondsUntilTimeout, handChainView, openHandId, timeoutState, type ChainReader } from "./chainView.js";
import { coverageNow, planFor } from "./coverage.js";
import { finalizeHand } from "./handEnd.js";
import { participantSeats, shortSeatOf } from "./handFacts.js";
import { leaveTable } from "./onboard.js";
import { sleep, type Player } from "./player.js";
import { decide, type Plan } from "./policy.js";
import { holeSeen, privacyViolations, receivedResultsOf } from "./privacy.js";
import { Resitter } from "./resit.js";
import { HandWatcher } from "./handWatch.js";
import { milestone, newHand, type HandRec, type RunEnv, type RunStats } from "./runTypes.js";
import { handNumberOf, snapshotOf, type PageSnap } from "./snapshot.js";

const TICK_MS = 120;
const SPECTATOR_EVERY = 4;
/** An idle turn may take this long in wall time: the server sends the timeout once the act clock has run out, and that transaction makes the block. */
const WAIT_HARD_CAP_MS = 20 * 60_000;

/** Reads the three pages, applies the plan of the current hand with clicks, and keeps counts. It never talks to the server or the contracts to act. */
export class Orchestrator {
  readonly resitter: Resitter;
  hand: HandRec | null = null;
  coverage: { missing: string[]; hands: number; settled: number } = { missing: ["not read yet"], hands: 0, settled: 0 };
  /** Open-table mode: runs after every tick, so an outside guest page the run drives takes its turns while the bots play or leave. */
  afterTick: (() => Promise<void>) | undefined;
  private ticks = 0;
  private readonly watcher: HandWatcher;
  private spectatorSnap: PageSnap | null = null;
  private readonly finalizing: Promise<void>[] = [];

  constructor(
    private readonly env: RunEnv,
    readonly stats: RunStats,
    /** Open-table mode: every hand is played with this plan, and the audit's hand-kind coverage is not chased. */
    private readonly fixedPlan?: Plan,
  ) {
    this.resitter = new Resitter(env, stats);
    this.watcher = new HandWatcher(() => Promise.all(env.players.map((p) => handNumberOf(p.page))), stats.handsSeen);
  }

  private get reader(): ChainReader {
    return this.env.reader;
  }

  /** Plays until `stop` says so. `stop` runs after every tick; the cap counts hands seen. */
  async run(stop: () => boolean | Promise<boolean>, maxHands?: number): Promise<void> {
    this.watcher.start();
    for (;;) {
      await this.tick();
      if (this.afterTick !== undefined) await this.afterTick();
      if (maxHands !== undefined && this.stats.handsSeen.size > maxHands) throw new Error(`the cap of ${maxHands} hands was reached before the run was done`);
      if (await stop()) return;
      await sleep(TICK_MS);
    }
  }

  /**
   * Call it when no further hand belongs to the run. The watch goes on between two calls of `run`, because the server keeps
   * opening hands while the run finishes a re-sit or a result check, and the audit finds those hands on the chain.
   */
  stopWatching(): void {
    this.watcher.stop();
  }

  async finish(): Promise<void> {
    // A hand the pages announced but the chain has not settled (the next one, already opened or about to open) has no result to check.
    if (this.hand !== null && (await handChainView(this.reader, BigInt(this.hand.id))).phase !== Phase.Settled) this.hand = null;
    if (this.hand !== null) await this.onHandChange(null);
    await Promise.all(this.finalizing);
    await this.resitter.settled();
  }

  /** True when the chain shows no hand open. */
  async idle(): Promise<boolean> {
    return (await openHandId(this.reader)) === 0n;
  }

  private async tick(): Promise<void> {
    this.ticks += 1;
    const snaps = await Promise.all(this.env.players.map((p) => snapshotOf(p.page)));
    if (this.ticks % SPECTATOR_EVERY === 1) this.spectatorSnap = await snapshotOf(this.env.spectator);
    // The chain is read after the pages: the felt holds a finished hand for a few seconds, so only a hand the chain still has open counts as in play.
    const open = await openHandId(this.reader);
    this.audit(snaps, open === 0n ? null : String(open));
    const id = snaps.map((s) => s.hand).find((h) => h !== null && h !== "none") ?? null;
    if (id !== (this.hand?.id ?? null)) await this.onHandChange(id);
    await this.resitter.check();
    const rec = this.hand;
    if (rec === null) return;
    await this.watchHand(rec, snaps);
    await this.takeTurns(rec, snaps);
  }

  private audit(snaps: PageSnap[], openOnChain: string | null): void {
    const found = snaps.flatMap((s, i) => privacyViolations(`player${i}`, s, false, receivedResultsOf(s, this.env.players[i]?.results), openOnChain));
    if (this.spectatorSnap !== null) found.push(...privacyViolations("spectator", this.spectatorSnap, true, undefined, openOnChain));
    for (const v of found) if (!this.stats.violations.includes(v)) this.stats.violations.push(v);
  }

  private async onHandChange(id: string | null): Promise<void> {
    const previous = this.hand;
    if (previous !== null) {
      const done = finalizeHand(this.env, this.stats, previous).catch((e: unknown) => {
        this.stats.violations.push(`hand ${previous.id}: ${e instanceof Error ? e.message : String(e)}`);
      });
      this.finalizing.push(done);
    }
    this.hand = null;
    if (id === null) return;
    this.stats.handsSeen.add(id);
    if (this.fixedPlan === undefined) this.coverage = await coverageNow(this.reader);
    const seated = (await Promise.all(this.env.players.map((p) => snapshotOf(p.page)))).every((s) => s.seats.some((x) => x.mine));
    const plan: Plan = this.fixedPlan ?? (seated && !this.resitter.busy ? planFor(this.coverage.missing) : "random");
    this.hand = newHand(id, plan);
    this.env.print(`hand ${id}: plan ${plan}`);
  }

  private async watchHand(rec: HandRec, snaps: PageSnap[]): Promise<void> {
    snaps.forEach((s, i) => {
      if (s.hand === rec.id && holeSeen(s)) rec.holes.add(i);
    });
    if (rec.holes.size === this.env.players.length) await milestone(this.env, this.stats, "hole-cards");
    rec.participants ??= await participantSeats(this.reader, BigInt(rec.id));
    if (rec.plan === "leave" && rec.leaver === null && snaps.some((s) => s.turnSeat !== null && s.turnSeat !== "")) await this.pickLeaver(rec, snaps);
  }

  /** One seated player that is not the one to act clicks "Leave table" in the middle of the hand. */
  private async pickLeaver(rec: HandRec, snaps: PageSnap[]): Promise<void> {
    const actor = snaps.map((s) => s.turnSeat).find((t) => t !== null && t !== "");
    const index = snaps.findIndex((s) => {
      const mine = s.seats.find((x) => x.mine);
      return mine !== undefined && String(mine.n) !== actor && rec.participants?.includes(mine.n) === true;
    });
    if (index < 0) return;
    rec.leaver = index;
    await leaveTable(this.env.players[index] as Player);
    this.env.print(`player${index} clicked Leave table during hand ${rec.id}`);
  }

  private async stuckMessage(label: string, rec: HandRec): Promise<string> {
    const s = await timeoutState(this.reader, BigInt(rec.id));
    return `${label} idled and the turn never moved on after ${WAIT_HARD_CAP_MS / 60_000} min: hand ${rec.id} phase ${s.phase}, last progress at ${s.lastProgress} (unix s), the contract accepts the next move (${s.phase === Phase.Betting ? "timeout" : "voidHand"}) from ${allowedFromSeconds(s)} (${secondsUntilTimeout(s, Date.now() / 1000)} s to go)`;
  }

  private async takeTurns(rec: HandRec, snaps: PageSnap[]): Promise<void> {
    for (const [i, snap] of snaps.entries()) {
      const p = this.env.players[i] as Player;
      const barUp = snap.bar.fold || snap.bar.check || snap.bar.call;
      if (rec.waiting?.idx === i && !barUp) {
        rec.timeoutDone = true;
        rec.waiting = null;
        this.env.print(`hand ${rec.id}: ${p.label} idled and the turn moved on`);
      }
      const mine = snap.seats.find((s) => s.mine);
      // A click already sent shows a pending bar until the turn moves; acting again would only wait on a disabled button.
      if (!barUp || snap.bar.pending || snap.hand !== rec.id || mine === undefined) continue;
      if (rec.plan === "sidepot") rec.shortSeat ??= await shortSeatOf(this.reader, BigInt(rec.id));
      const decision = decide({
        plan: rec.plan,
        boardCount: snap.cards.filter((c) => c.area === "board").length,
        legal: { fold: snap.bar.fold, check: snap.bar.check, call: snap.bar.call, raise: snap.bar.raise },
        isShort: rec.shortSeat === mine.n,
        anyAllIn: snap.seats.some((s) => s.allIn),
        raisedOver: rec.raisedOver,
        timeoutDone: rec.timeoutDone,
        isLeaver: mine.leaving,
        roll: this.env.rng(),
      });
      if (decision.kind === "wait") {
        rec.waiting ??= { idx: i, since: Date.now() };
        if (Date.now() - rec.waiting.since > WAIT_HARD_CAP_MS) throw new Error(await this.stuckMessage(p.label, rec));
        continue;
      }
      if (decision.kind === "raise" && decision.size === "min") rec.raisedOver = true;
      let why = "";
      const env = { reader: this.reader, bigBlind: this.env.bigBlind, handId: BigInt(rec.id), seat: mine.n, latenciesMs: this.stats.latenciesMs, rng: this.env.rng, onMissed: (reason: string) => void (why = reason), ...(this.env.film !== undefined ? { onBeforeClick: (pl: Player) => this.env.film?.actionClick(pl) } : {}) };
      await this.env.film?.phoneTurn(p);
      if (!(await perform(p, decision, snap, env))) this.env.print(`hand ${rec.id}: ${p.label}'s ${decision.kind} was not seen on the chain in time: ${why}`);
    }
  }
}
