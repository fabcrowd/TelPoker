import type { Browser } from "@playwright/test";
import { parseEther, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { AuditInput } from "../auditTypes.js";
import { forkTestClient, makeActor, RunLog } from "../chain.js";
import { PLAYER_DEPOSIT_WEI, REBUY_WEI } from "../config.js";
import { openHandId, seatedAt, type ChainReader } from "./chainView.js";
import { perform } from "./act.js";
import { launchChrome, openPlayer } from "./launch.js";
import { addTel, leaveTable, renewSessionKeyIfAsked, signInAndClaim, sitDown, withdrawAll } from "./onboard.js";
import type { Player } from "./player.js";
import { decide } from "./policy.js";
import { GUEST_COUNTRY, GUEST_HANDS, GUEST_NAME, type GuestMode } from "./playOptions.js";
import { snapshotOf } from "./snapshot.js";

/** Test TEL the fork gives the guest wallet with anvil_setBalance: the deposit plus fees. */
const GUEST_WALLET_WEI = parseEther("0.5");
const PLAYER_INDEX = 2;
/** The server's rule (server/src/table/tableLoop.ts, MAX_TIMED_OUT_HANDS) and the start of the message it sends to a seat it removes. */
const TIMED_OUT_HANDS = 2;
const REMOVED_NOTICE = "You timed out two hands in a row";
const NOTICE_WAIT_MS = 20 * 60_000;
/** Hands seen on the page after the removal before the run may close: the first of them is over once the second shows. */
const HANDS_AFTER_REMOVAL = 2;

/** The server's offline grace (server/src/table/types.ts, OFFLINE_GRACE_MS), and how much later the removal may land: its poll, a hand that opened as the page closed, and the clocks. */
const OFFLINE_GRACE_SECONDS = 60;
const REMOVAL_EARLY_SECONDS = 3;
const REMOVAL_LATE_SECONDS = 20;

/** How a guest of the seat-removal proofs goes away: it stops acting with its page open, or closes its page between hands. */
export type GuestAbsence = "idles" | "closes";

/**
 * Pure: what the chain must show for a guest that stopped acting, or that closed its page at `closedAt` (unix seconds). `paid` is
 * the stack that went to its lobby balance.
 */
export function guestRemoval(input: Pick<AuditInput, "logs" | "txs" | "addresses">, guest: string, closedAt: number | null): { problems: string[]; line: string; paid: bigint } {
  const same = (a: unknown, b: string): boolean => String(a).toLowerCase() === b.toLowerCase();
  const { logs } = input;
  const removals = logs.filter((l) => l.name === "LeaveRequested" && same(l.args.owner, guest) && input.txs.some((t) => t.hash === l.txHash && t.fn === "removeSeat" && same(t.from, input.addresses.relayer)));
  const removal = removals[0];
  if (removal === undefined || removals.length !== 1) return { problems: [`the guest was removed ${removals.length} times by the relayer, expected once`], line: "", paid: 0n };
  const problems: string[] = [];
  const at = logs.indexOf(removal);
  const paid = (logs.find((l) => l.name === "SeatPaid" && l.txHash === removal.txHash)?.args.amount as bigint | undefined) ?? 0n;
  if (removal.args.immediate !== true || paid === 0n) problems.push("removeSeat did not pay the guest's stack at once");
  const opened = logs.filter((l) => l.name === "HandOpened");
  const turns = opened
    .filter((l) => (l.args.owners as readonly Address[]).some((o) => same(o, guest)))
    .map((l) => ({ id: l.args.handId as bigint, timedOut: logs.filter((x) => x.name === "Acted" && x.args.handId === l.args.handId && x.args.seat === removal.args.seat).map((x) => x.args.timedOut === true) }))
    .filter((h) => h.timedOut.length > 0);
  const idle = turns.slice(-TIMED_OUT_HANDS);
  const offlineFor = closedAt === null ? 0 : Number(removal.timestamp) - closedAt;
  if (closedAt !== null) {
    if (offlineFor < OFFLINE_GRACE_SECONDS - REMOVAL_EARLY_SECONDS || offlineFor > OFFLINE_GRACE_SECONDS + REMOVAL_LATE_SECONDS) problems.push(`the guest was removed ${offlineFor.toFixed(1)} s after it closed its page, expected about ${OFFLINE_GRACE_SECONDS} s`);
  } else {
    if (idle.length !== TIMED_OUT_HANDS || !idle.every((h) => h.timedOut.every(Boolean))) problems.push(`the guest's last ${TIMED_OUT_HANDS} hands with a turn were not all timeouts`);
    if (turns.slice(0, -TIMED_OUT_HANDS).at(-1)?.timedOut.every(Boolean) !== false) problems.push("the guest did not act by itself in the hand before its timed-out hands");
  }
  const later = opened.filter((l) => logs.indexOf(l) > at);
  if (later.some((l) => (l.args.owners as readonly Address[]).some((o) => same(o, guest)))) problems.push("a hand after the removal dealt the guest in");
  const settled = later.filter((l) => logs.some((x) => x.name === "HandSettled" && x.args.handId === l.args.handId)).length;
  if (settled === 0) problems.push("no hand was settled after the removal");
  const why = closedAt === null ? `idle guest: timed out in hands ${idle.map((h) => `${h.id} (${h.timedOut.length} turn(s))`).join(" and ")}` : `offline guest: removed ${offlineFor.toFixed(1)} s after it closed its page`;
  const line = `${why}; removeSeat ${removal.txHash} by the relayer at block ${removal.blockNumber} paid ${paid} wei to its lobby balance; ${settled} hand(s) settled by the others after it`;
  return { problems, line, paid };
}

/**
 * A wallet outside the run's key set. Its key lives in this object only, its transactions go to a log of its own, and
 * the run finds it the way it would find any outside owner: from the chain's logs. It plays the calm plan through the page.
 */
export class FakeOutsider {
  player: Player | undefined;
  /** Distinct hands in which the guest took an action. */
  readonly acted = new Set<string>();
  ready = false;
  /** The guest left the table and withdrew its lobby balance. */
  done = false;
  failure: string | undefined;
  /** `idles`: the page showed the reason of the removal, and the seat as no longer the guest's. */
  sawNotice = false;
  sawSeatFree = false;
  /** `closes`: when the guest closed its page (unix seconds). */
  closedAt: number | null = null;
  private idling = false;
  private removed = false;
  private readonly handsAfter = new Set<string>();
  private browser: Browser | undefined;
  private leaving = false;
  private lastHand: string | null = null;

  constructor(
    private readonly mode: GuestMode,
    private readonly reader: ChainReader,
    private readonly bigBlind: bigint,
    private readonly rng: () => number,
    private readonly latenciesMs: number[],
    private readonly print: (line: string) => void,
    /** The guest plays one hand and then goes away this way. */
    private readonly absence?: GuestAbsence,
  ) {}

  get address(): string {
    return this.player?.address ?? "";
  }

  /** Funds the wallet on the fork, then the normal page flow: sign in, claim a name, add TEL, sit. */
  async start(headed: boolean): Promise<void> {
    const key = generatePrivateKey();
    await forkTestClient().setBalance({ address: privateKeyToAccount(key).address, value: GUEST_WALLET_WEI });
    const actor = await makeActor("guest", key, "fork");
    this.browser = await launchChrome(headed);
    const p = await openPlayer(this.browser, PLAYER_INDEX, GUEST_NAME, actor, key, new RunLog(), "fork");
    this.player = p;
    await signInAndClaim(p, GUEST_COUNTRY);
    await addTel(p, PLAYER_DEPOSIT_WEI, this.reader);
    await renewSessionKeyIfAsked(p);
    const seat = await sitDown(p, REBUY_WEI, PLAYER_INDEX, this.reader);
    this.print(`guest ${p.address} sat at seat ${seat} (a wallet outside the run's keys)`);
    this.ready = true;
  }

  /** Called every orchestrator tick: takes the guest's turn, and leaves and withdraws once it has played enough hands. */
  async step(): Promise<void> {
    const p = this.player;
    if (!this.ready || p === undefined || this.done || this.failure !== undefined) return;
    try {
      if (this.absence === "closes" && this.acted.size > 0 && (await this.gone(p))) return;
      const snap = await snapshotOf(p.page);
      const mine = snap.seats.find((s) => s.mine);
      const hand = snap.hand !== null && snap.hand !== "none" ? snap.hand : null;
      if (hand !== null) this.lastHand = hand;
      if (this.absence === "idles" && (this.idling || (this.acted.size > 0 && hand !== null && !this.acted.has(hand)))) {
        await this.idle(p, hand, mine !== undefined);
        return;
      }
      if (this.leaving) {
        if (!(await seatedAt(this.reader, p.address)).seated) {
          await withdrawAll(p, this.reader);
          this.done = true;
          this.print("guest left the table and withdrew");
        }
        return;
      }
      if (this.mode === "leaves" && this.enough(snap.resultHand)) {
        await leaveTable(p);
        this.leaving = true;
        this.print(`guest clicked Leave table after ${this.acted.size} hands`);
        return;
      }
      const barUp = snap.bar.fold || snap.bar.check || snap.bar.call;
      if (!barUp || snap.bar.pending || hand === null || mine === undefined) return;
      const decision = decide({
        plan: "calm", boardCount: snap.cards.filter((c) => c.area === "board").length,
        legal: { fold: snap.bar.fold, check: snap.bar.check, call: snap.bar.call, raise: snap.bar.raise },
        isShort: false, anyAllIn: snap.seats.some((s) => s.allIn), raisedOver: false, timeoutDone: true, isLeaver: false, roll: this.rng(),
      });
      const env = { reader: this.reader, bigBlind: this.bigBlind, handId: BigInt(hand), seat: mine.n, latenciesMs: this.latenciesMs, rng: this.rng };
      if (await perform(p, decision, snap, env)) this.acted.add(hand);
    } catch (error) {
      this.failure = `guest: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  /** Closes the page once no hand is open; from then on only the chain is read. False while the page is still open. */
  private async gone(p: Player): Promise<boolean> {
    const open = await openHandId(this.reader);
    if (this.closedAt === null) {
      if (open !== 0n) return false;
      await p.page.close();
      this.closedAt = Date.now() / 1000;
      this.print(`guest closed its page between hands, still seated: ${String((await seatedAt(this.reader, p.address)).seated)}`);
      return true;
    }
    if (!this.removed) {
      if ((await seatedAt(this.reader, p.address)).seated) return true;
      this.removed = true;
      this.print(`guest was removed from its seat about ${(Date.now() / 1000 - this.closedAt).toFixed(0)} s after it closed its page`);
    }
    if (open !== 0n) this.handsAfter.add(String(open));
    return true;
  }

  private async idle(p: Player, hand: string | null, seatShown: boolean): Promise<void> {
    if (!this.idling) {
      this.idling = true;
      this.print(`guest stops acting from hand ${String(hand)} on; its page stays open`);
      // The notice shows for a few seconds only, so the page itself is watched for it.
      void p.page.getByTestId("table-notice").filter({ hasText: REMOVED_NOTICE }).waitFor({ timeout: NOTICE_WAIT_MS }).then(() => (this.sawNotice = true), () => undefined);
    }
    if (!this.removed) {
      if ((await seatedAt(this.reader, p.address)).seated) return;
      this.removed = true;
      this.print(`guest was removed from its seat after hand ${String(this.lastHand)}`);
      if (this.lastHand !== null) this.handsAfter.add(this.lastHand);
      return;
    }
    if (!seatShown) this.sawSeatFree = true;
    if (hand !== null) this.handsAfter.add(hand);
  }

  /** The guest has played its hands and the last of them shows its result on the guest's page. */
  private enough(resultHand: string | null): boolean {
    return this.acted.size >= GUEST_HANDS && resultHand !== null && resultHand === this.lastHand;
  }

  /** True when the proof's guest part is finished: it withdrew (leaves), it played its hands and keeps its seat (stays), or it was removed and the others played on (idles, closes). */
  get finished(): boolean {
    // For idles the hand on the page at the removal is in the set too.
    if (this.absence !== undefined) return this.removed && this.handsAfter.size >= HANDS_AFTER_REMOVAL + (this.absence === "idles" ? 1 : 0);
    return this.mode === "leaves" ? this.done : this.acted.size >= GUEST_HANDS;
  }

  async close(): Promise<void> {
    await this.browser?.close().catch(() => undefined);
  }
}
