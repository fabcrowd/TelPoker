import { PLAYER_DEPOSIT_WEI, PLAYER_FUNDING_WEI, REBUY_WEI } from "../config.js";
import { lobbyOf, seatedAt } from "./chainView.js";
import { addTel, dismissTopUp, sitDown } from "./onboard.js";
import type { Player } from "./player.js";
import { milestone, type RunEnv, type RunStats } from "./runTypes.js";

/** Wallet TEL a player keeps for its own fees; the cashier never takes it. */
/** Test TEL handed out again by the test wallet at most this many times in one run. */
const MAX_TOP_UPS = 6;
/** Thrown when a bot is out of funds and the run has no top-ups left. */
export class TopUpLimitError extends Error {}

const FEE_KEEP_WEI = 4_000_000_000_000_000n;

/** What a player sits down with again: what it wants, but no more than its lobby balance or the table's largest buy-in. */
export function rebuySeat(table: { maxBuyIn: bigint; minBuyIn: bigint }, want: bigint, lobby: bigint): bigint {
  const amount = lobby < want ? lobby : want;
  return amount < table.maxBuyIn ? amount : table.maxBuyIn;
}

/**
 * Puts players back at the table through the page: a seat freed by a leave or a bust is taken again, after topping up
 * the lobby from the wallet when it holds less than the minimum buy-in. One sit per player runs at a time, in the background.
 */
export class Resitter {
  enabled = true;
  /** True in the scripted runs: a player that cannot be funded again is a failure. Open-table mode sets it false: that bot just stays out. */
  capIsFatal = true;
  /** Players that must not be seated again (the open-table guest, who leaves on purpose). */
  readonly excluded = new Set<number>();
  private topUps = 0;
  private readonly active = new Map<number, Promise<void>>();

  constructor(
    private readonly env: RunEnv,
    private readonly stats: RunStats,
  ) {}

  get busy(): boolean {
    return this.active.size > 0;
  }

  /** Starts a sit for every player the chain shows unseated. */
  async check(): Promise<void> {
    if (!this.enabled) return;
    for (const p of this.env.players) {
      if (this.excluded.has(p.index) || this.active.has(p.index) || (await seatedAt(this.env.reader, p.address)).seated) continue;
      const run = this.sit(p, REBUY_WEI)
        .catch((error: unknown) => {
          if (error instanceof TopUpLimitError && !this.capIsFatal) {
            this.excluded.add(p.index);
            this.env.print(`${p.label} is out of test TEL and stays away from the table`);
            return;
          }
          this.stats.violations.push(`${p.label}: could not sit again: ${error instanceof Error ? error.message : String(error)}`);
        })
        .finally(() => this.active.delete(p.index));
      this.active.set(p.index, run);
    }
  }

  async settled(): Promise<void> {
    await Promise.all(this.active.values());
  }

  private async sit(p: Player, want: bigint): Promise<void> {
    const { reader } = this.env;
    await dismissTopUp(p);
    let lobby = await lobbyOf(reader, p.address);
    const table = reader.deployment.config;
    if (lobby < table.minBuyIn) {
      const wallet = await reader.client.getBalance({ address: p.address });
      const room = wallet > FEE_KEEP_WEI ? wallet - FEE_KEEP_WEI : 0n;
      let amount = room < PLAYER_DEPOSIT_WEI ? room : PLAYER_DEPOSIT_WEI;
      if (lobby + amount < table.minBuyIn) {
        if (this.topUps >= MAX_TOP_UPS) throw new TopUpLimitError("the lobby and the wallet together are below the minimum buy-in and the top-up limit is reached");
        this.topUps += 1;
        await this.env.topUp(p, PLAYER_FUNDING_WEI);
        amount = PLAYER_DEPOSIT_WEI;
      }
      await addTel(p, amount, reader);
      lobby += amount;
    }
    await sitDown(p, rebuySeat(table, want, lobby), p.index, reader);
    this.env.print(`${p.label} sat down again`);
    await milestone(this.env, this.stats, "after-leave");
  }
}
