// One house bot: an ordinary player that signs in, funds itself, sits down when a visitor does, plays, and leaves again.
import type { ClientMessage, PublicTableState, ServerMessage } from "@telcoinpoker/shared";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { BotApi } from "./api";
import { openChannel, type Channel } from "./channel";
import type { BotEnv, BotSpec } from "./env";
import { reason, type Logger } from "./log";
import {
  absentSince,
  botSeat,
  buyInAmount,
  fundingPlan,
  IDLE_LEAVE_MS,
  nameCandidates,
  retryDelayMs,
  shouldLeave,
  shouldSit,
  stopStep,
  viewTable,
  type TableView,
} from "./rules";
import { personaFor } from "./persona";
import { createSigner, newPlayerSeed, newSessionKey, type Signer } from "./signer";
import { chooseTurn, type Move } from "./strategy";
import { thinkTime, type TurnInfo } from "./timing";
import { createBotWallet, type BotWallet } from "./wallet";

const SESSION_KEY_TTL_SECONDS = 7 * 24 * 60 * 60;
/** A key with less than this left is replaced before the bot sits. */
const SESSION_KEY_RENEW_SECONDS = 24 * 60 * 60;
const TICK_MS = 1_000;
/** The wait before a refused action is tried again: time for a node that did not answer, far within the turn's clock. */
const ACTION_RETRY_MS = 1_000;
/** Retries of one turn's action. The last one checks or folds, the move least likely to be refused. */
const MAX_ACTION_RETRIES = 2;
/** Least time between two buy-in or leave requests, and the pause after the server refuses something. */
const REQUEST_GAP_MS = 5_000;
const REFUSED_PAUSE_MS = 10_000;
const UNFUNDED_PAUSE_MS = 60_000;
const STOP_WAIT_MS = 45_000;
const STOP_POLL_MS = 100;
/** How long the other bots of a table wait for one that is sitting down. */
const SIT_WAIT_MS = 30_000;

export interface BotOptions {
  /** The pause before an action; by default it follows from the decision and the bot's personality. */
  thinkMs?: (turn: TurnInfo) => number;
  /** The pause before a refused action is tried again. */
  retryMs?: number;
  idleLeaveMs?: number;
  tickMs?: number;
  /** Uniform in [0, 1), for the strategy: the hands it samples and its bluffs. */
  roll?: () => number;
}

export interface HouseBotDeps {
  env: BotEnv;
  spec: BotSpec;
  /** Position among this process's bots: picks the name and the seat it tries first. */
  index: number;
  /** The usernames of this process's bots, shared by all of them. */
  botNames: Set<string>;
  log: Logger;
  options?: BotOptions;
  /** All of this process's bots, so that those of one table sit one at a time. */
  roster?: Roster;
}

/** What a bot shows the other bots of its table. */
export interface RosterMember {
  readonly table: number;
  readonly index: number;
  /** A sit of its own is under way and has not taken too long for the others to wait. */
  readonly sitting: boolean;
  /** It would sit at the table as `state` shows it. */
  wouldSit(state: PublicTableState): boolean;
}

export type Roster = Set<RosterMember>;

export interface HouseBot {
  start(): void;
  /** Leaves the table if it can within a bounded wait, then disconnects. */
  stop(): Promise<void>;
  /** Signed in, connected and watching its table. */
  readonly ready: boolean;
}

interface Rules {
  minBuyIn: bigint;
  maxBuyIn: bigint;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

class Bot implements HouseBot {
  readonly #deps: HouseBotDeps;
  readonly #owner: PrivateKeyAccount;
  /** A new key for each run of the process; authorizing it replaces the last one. */
  readonly #session = newSessionKey();
  readonly #signer: Signer;
  readonly #api: BotApi;
  readonly #wallet: BotWallet;
  readonly #log: Logger;
  #username: string | null = null;
  #channel: Channel | null = null;
  #state: PublicTableState | null = null;
  #absentSince: number | null = null;
  #sitting = false;
  #sitSinceMs = 0;
  /** The background top-up while it is in flight. It never rejects. */
  #topUp: Promise<void> | null = null;
  /** Set once the server showed this bot's seat without the label: it then never sits again. */
  #unlabeled = false;
  #notBeforeMs = 0;
  /** The pause after a failure or a refusal, while which the other bots of the table do not wait for this one. */
  #failedUntilMs = 0;
  #stopping = false;
  #stopped = false;
  #wake: () => void = () => undefined;
  /** Turns already answered, and the seed of each hand, on this connection. */
  readonly #answered = new Set<string>();
  /** The last turn answered. `awaiting` while its action is with the server, which is when a refusal can be of it. */
  #turn: { id: string; retries: number; awaiting: boolean; timer?: ReturnType<typeof setTimeout> } | null = null;
  readonly #seeds = new Map<string, `0x${string}`>();
  /** This bot's own two cards, as the server sends them to the owner of a seat, and the hand they belong to. */
  #hole: { handId: string; cards: [number, number] } | null = null;

  constructor(deps: HouseBotDeps) {
    const { env, spec } = deps;
    this.#deps = deps;
    this.#owner = privateKeyToAccount(spec.key);
    this.#log = deps.log.child({ table: spec.table, bot: this.#owner.address });
    const chainId = env.network.chainId;
    this.#signer = createSigner({ chainId, handLedger: env.handLedger, table: spec.table, owner: this.#owner.address, session: this.#session });
    this.#api = new BotApi({ apiOrigin: env.apiOrigin, webOrigin: env.webOrigin, chainId, account: this.#owner });
    this.#wallet = createBotWallet({ network: env.network, rpcUrl: env.rpcUrl, account: this.#owner, playerVault: env.playerVault });
    deps.roster?.add(this);
  }

  get table(): number {
    return this.#deps.spec.table;
  }

  get index(): number {
    return this.#deps.index;
  }

  get sitting(): boolean {
    return this.#sitting && !this.#stalled();
  }

  /** A funding transaction can hang for minutes: the other bots of the table do not wait that long. */
  #stalled(): boolean {
    return this.#sitting && Date.now() - this.#sitSinceMs >= SIT_WAIT_MS;
  }

  wouldSit(state: PublicTableState): boolean {
    if (this.#state === null || this.#username === null || this.#stopping || this.#unlabeled || this.#stalled() || Date.now() < this.#failedUntilMs) return false;
    return shouldSit(viewTable(state, this.#username, this.#deps.botNames));
  }

  /** Whether no other bot of the table is sitting down and none before this one would. A server that states no number gets no queue. */
  #myTurn(): boolean {
    const state = this.#state;
    if (state?.bots === undefined) return true;
    return ![...(this.#deps.roster ?? [])].some(
      (other) => other !== this && other.table === this.table && (other.sitting || (other.index < this.index && other.wouldSit(state))),
    );
  }

  #pauseAfterFailure(ms: number): void {
    this.#notBeforeMs = Date.now() + ms;
    this.#failedUntilMs = this.#notBeforeMs;
  }

  get ready(): boolean {
    return this.#state !== null;
  }

  start(): void {
    void this.#run();
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    const until = Date.now() + STOP_WAIT_MS;
    while (Date.now() < until) {
      const view = this.#view();
      if (view === null || stopStep(view) === "done") break;
      this.#tick();
      await sleep(STOP_POLL_MS);
    }
    this.#stopped = true;
    this.#endRetries();
    this.#channel?.close();
    this.#wake();
  }

  /** Connects, plays until the connection ends, and starts over with a growing pause after failures. */
  async #run(): Promise<void> {
    let failures = 0;
    while (!this.#stopped) {
      try {
        if (await this.#connection()) failures = 0;
      } catch (error) {
        this.#log.error({ reason: reason(error) }, "the bot could not get ready; it will try again");
      }
      if (this.#stopped) return;
      await this.#pause(retryDelayMs(failures));
      failures += 1;
    }
  }

  /** One sign-in and connection, to its end. True when it got as far as watching the table. */
  async #connection(): Promise<boolean> {
    const { env, spec, index, botNames } = this.#deps;
    this.#username = await this.#api.ensureProfile(nameCandidates(index));
    botNames.add(this.#username);
    const table = await this.#api.table(spec.table);
    if (table === null) throw new Error("the server has no such table");
    // Only a usable session key is needed to connect, so a seated bot does not wait offline for a deposit: it is made after the
    // channel opens. A key that needs a transaction anyway takes the deposit with it.
    const rules = { minBuyIn: BigInt(table.minBuyIn), maxBuyIn: BigInt(table.maxBuyIn) };
    await this.#fund(rules, { deposit: "with-key" });
    if (this.#stopping) return false;

    const channel = openChannel({
      apiOrigin: env.apiOrigin,
      webOrigin: env.webOrigin,
      chainId: env.network.chainId,
      handLedger: env.handLedger,
      table: spec.table,
      owner: this.#owner.address,
      session: this.#session,
      log: this.#log,
      onMessage: (message) => this.#receive(message),
    });
    this.#channel = channel;
    this.#startTopUp(rules);
    const ticker = setInterval(() => this.#tick(), this.#deps.options?.tickMs ?? TICK_MS);
    this.#log.info({ username: this.#username }, "connecting to the table");
    await channel.closed;
    clearInterval(ticker);
    const watched = this.#state !== null;
    // Never act on what was true before the connection ended.
    this.#channel = null;
    this.#state = null;
    this.#answered.clear();
    this.#endRetries();
    this.#turn = null;
    return watched;
  }

  #pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.#wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  /** Brings the lobby balance and the session key up to date, as far as the wallet allows. */
  async #fund({ minBuyIn, maxBuyIn }: Rules, { deposit, warn = true }: { deposit: "always" | "with-key"; warn?: boolean }): Promise<bigint> {
    const wallet = this.#wallet;
    const [lobby, balance, gasReserve, current] = await Promise.all([wallet.lobbyBalance(), wallet.balance(), wallet.gasReserve(), wallet.sessionKey()]);
    const plan = fundingPlan({ lobby, wallet: balance, gasReserve, minBuyIn, maxBuyIn });
    if (plan.missing > 0n && warn) {
      this.#log.warn({ address: this.#owner.address, missingWei: plan.missing.toString() }, "the bot's wallet cannot cover a full top-up; send it TEL");
    }
    const now = Math.floor(Date.now() / 1000);
    const keyUsable = current.key === this.#session.address && current.expiry > BigInt(now + SESSION_KEY_RENEW_SECONDS);
    const expiry = BigInt(now + SESSION_KEY_TTL_SECONDS);
    const amount = deposit === "always" || !keyUsable ? plan.deposit : 0n;
    if (!keyUsable && amount > 0n) await wallet.depositAndAuthorize(this.#session.address, expiry, amount);
    else if (!keyUsable) await wallet.authorize(this.#session.address, expiry);
    else if (amount > 0n) await wallet.deposit(amount);
    return lobby + amount;
  }

  /** Tops the lobby balance up without holding up the connection. One funding at a time: not beside another top-up or a sit. */
  #startTopUp(rules: Rules): void {
    if (this.#topUp !== null || this.#sitting) return;
    // The connection has already warned of a wallet that cannot cover it.
    this.#topUp = this.#fund(rules, { deposit: "always", warn: false })
      .then(
        () => undefined,
        (error: unknown) => this.#log.warn({ address: this.#owner.address, reason: reason(error) }, "the bot could not top up its lobby balance"),
      )
      .finally(() => (this.#topUp = null));
  }

  #view(): TableView | null {
    if (this.#state === null || this.#username === null) return null;
    return viewTable(this.#state, this.#username, this.#deps.botNames);
  }

  /** Sits or leaves when the rules say so. Runs on every state and on a timer. */
  #tick(): void {
    const view = this.#view();
    if (view === null) return;
    const now = Date.now();
    this.#absentSince = absentSince(this.#absentSince, view.visitorPresent, now);
    if (view.mySeat?.bot === false && !this.#unlabeled) {
      this.#unlabeled = true;
      this.#log.error({}, "this address is not in the server's HOUSE_BOTS; the bot leaves and will not sit again");
    }
    if (now < this.#notBeforeMs || this.#sitting) return;
    const idleMs = this.#deps.options?.idleLeaveMs ?? IDLE_LEAVE_MS;
    if (this.#stopping ? stopStep(view) === "leave" : shouldLeave(view, this.#absentSince, now, idleMs)) {
      this.#notBeforeMs = now + REQUEST_GAP_MS;
      this.#guard("leave", async () => {
        this.#send(await this.#signer.leave());
        this.#log.info({}, "leaving the table");
      });
    } else if (!this.#stopping && !this.#unlabeled && shouldSit(view) && this.#myTurn()) {
      this.#sitting = true;
      this.#sitSinceMs = now;
      this.#guard("sit", () => this.#sit().finally(() => (this.#sitting = false)));
    }
  }

  async #sit(): Promise<void> {
    const rules = this.#state?.rules;
    if (rules === undefined) return;
    this.#notBeforeMs = Date.now() + REQUEST_GAP_MS;
    const range = { minBuyIn: BigInt(rules.minBuyIn), maxBuyIn: BigInt(rules.maxBuyIn) };
    // Funding sends the bot's own transactions and can take many blocks; without this line a bot that is slow to sit looks idle.
    this.#log.info({}, "funding before sitting");
    // A top-up in flight would read the same low balance, and both would deposit.
    await this.#topUp;
    const amount = buyInAmount(await this.#fund(range, { deposit: "always" }), range.minBuyIn, range.maxBuyIn);
    if (amount === null) {
      this.#pauseAfterFailure(UNFUNDED_PAUSE_MS);
      return;
    }
    // The table may have changed while the wallet's transactions were under way.
    const view = this.#view();
    if (view === null || this.#stopping || !shouldSit(view)) return;
    const seat = botSeat(view, this.#deps.index);
    this.#send(await this.#signer.buyIn(seat, amount));
    this.#log.info({ seat, amountWei: amount.toString() }, "sitting down");
  }

  #receive(message: ServerMessage): void {
    switch (message.type) {
      case "state":
        if (message.state.table !== this.#deps.spec.table) return;
        this.#state = message.state;
        this.#tick();
        this.#takeTurn();
        return;
      case "hole":
        if (message.table === this.#deps.spec.table) this.#hole = { handId: message.handId, cards: message.cards };
        return;
      case "seedRequest":
        this.#guard("seed", async () => {
          const playerSeed = this.#seeds.get(message.handId) ?? newPlayerSeed();
          this.#seeds.clear();
          this.#seeds.set(message.handId, playerSeed);
          this.#send(await this.#signer.seed(message.handId, message.seat, playerSeed));
        });
        return;
      case "error":
        this.#refused(message.code, message.message);
        return;
      default:
    }
  }

  #refused(code: string, detail: string): void {
    // The table moved on before the answer arrived; nothing to do.
    if (code === "STALE") return this.#endRetries();
    this.#log.warn({ code, detail }, "the server refused a message");
    this.#pauseAfterFailure(REFUSED_PAUSE_MS);
    if (code === "AUTH_FAILED") this.#channel?.close();
    else this.#retry();
  }

  /** An error names no message: while it is still the turn whose action is with the server, it is taken to be about that. */
  #retry(): void {
    const turn = this.#turn;
    const hand = this.#state?.hand;
    if (!turn?.awaiting || turn.retries >= MAX_ACTION_RETRIES || !hand?.turn || `${hand.handId}:${hand.turn.seq}` !== turn.id) return;
    turn.awaiting = false;
    turn.retries += 1;
    // No new state may come to prompt the bot, and the table waits out the whole turn without an action.
    turn.timer = setTimeout(() => this.#guard("action", () => this.#play(turn.id)), this.#deps.options?.retryMs ?? ACTION_RETRY_MS);
  }

  #endRetries(): void {
    if (this.#turn === null) return;
    clearTimeout(this.#turn.timer);
    this.#turn.awaiting = false;
  }

  #takeTurn(): void {
    const hand = this.#state?.hand;
    const seat = this.#view()?.mySeat?.seat;
    if (!hand?.turn || hand.turn.seat !== seat) return;
    const id = `${hand.handId}:${hand.turn.seq}`;
    if (this.#answered.has(id)) return;
    this.#answered.add(id);
    this.#endRetries();
    this.#turn = { id, retries: 0, awaiting: false };
    this.#guard("action", () => this.#act(id));
  }

  /** The bot's personality: from its own address alone, so it plays the same way after every restart. */
  get #persona() {
    return personaFor(this.#owner.address);
  }

  /** The move for this turn and how hard it was; null once it is no longer the turn `id`. */
  #decide(id: string) {
    const state = this.#state;
    const hand = state?.hand;
    if (!state || !hand?.turn || `${hand.handId}:${hand.turn.seq}` !== id) return null;
    const hole = this.#hole?.handId === hand.handId ? this.#hole.cards : null;
    const lastTry = this.#turn?.id === id && this.#turn.retries === MAX_ACTION_RETRIES;
    // With no cards to weigh, the strategy checks or folds.
    const roll = this.#deps.options?.roll ?? Math.random;
    const decision = chooseTurn(state, hand.turn.seat, lastTry ? null : hole, roll, undefined, this.#persona);
    return { handId: hand.handId, seq: hand.turn.seq, hole, ...decision };
  }

  /** Decides first, so that the wait follows from the decision. */
  async #act(id: string): Promise<void> {
    const decision = this.#decide(id);
    if (decision === null) return;
    const thinkMs = this.#deps.options?.thinkMs ?? ((turn: TurnInfo) => thinkTime(turn, Math.random, this.#persona.tempo));
    await sleep(thinkMs(decision.turn));
    await this.#play(id, decision);
  }

  /** Sends the move of turn `id`: the one already decided, unless the turn has passed or the cards have only since arrived. */
  async #play(id: string, decided: { hole: [number, number] | null; move: Move } | null = null): Promise<void> {
    const hand = this.#state?.hand;
    if (!hand?.turn || `${hand.handId}:${hand.turn.seq}` !== id) return;
    const decision = decided === null || decided.hole === null ? this.#decide(id) : decided;
    if (decision === null) return;
    if (decision.hole === null) this.#log.warn({ handId: hand.handId }, "the bot has not received its cards; it checks or folds");
    this.#send(await this.#signer.action(hand.handId, hand.turn.seq, decision.move));
    if (this.#turn?.id === id) this.#turn.awaiting = true;
  }

  /** The signer's messages are the protocol's own: amounts and nonces as decimal strings. */
  #send(message: object): void {
    this.#channel?.send(message as ClientMessage);
  }

  #guard(what: string, work: () => Promise<unknown>): void {
    void work().catch((error: unknown) => {
      this.#pauseAfterFailure(REFUSED_PAUSE_MS);
      this.#log.error({ what, reason: reason(error) }, "the bot could not do that; it will try again");
    });
  }
}

export function createHouseBot(deps: HouseBotDeps): HouseBot {
  return new Bot(deps);
}
