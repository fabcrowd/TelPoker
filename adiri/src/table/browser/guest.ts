import type { Browser } from "@playwright/test";
import { parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { forkTestClient, makeActor, RunLog } from "../chain.js";
import { PLAYER_DEPOSIT_WEI, REBUY_WEI } from "../config.js";
import { seatedAt, type ChainReader } from "./chainView.js";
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
      const snap = await snapshotOf(p.page);
      const mine = snap.seats.find((s) => s.mine);
      const hand = snap.hand !== null && snap.hand !== "none" ? snap.hand : null;
      if (hand !== null) this.lastHand = hand;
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

  /** The guest has played its hands and the last of them shows its result on the guest's page. */
  private enough(resultHand: string | null): boolean {
    return this.acted.size >= GUEST_HANDS && resultHand !== null && resultHand === this.lastHand;
  }

  /** True when the proof's guest part is finished: it withdrew (leaves) or it played its hands and keeps its seat (stays). */
  get finished(): boolean {
    return this.mode === "leaves" ? this.done : this.acted.size >= GUEST_HANDS;
  }

  async close(): Promise<void> {
    await this.browser?.close().catch(() => undefined);
  }
}
