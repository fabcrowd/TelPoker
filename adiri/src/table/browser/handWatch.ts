const WATCH_EVERY_MS = 300;

/**
 * Reads the hand number on every page on its own timer, so a slow tick (a re-sit goes through deposit and sit, many
 * seconds) cannot make the run miss a hand the pages showed. It only adds ids to the set the audit compares with the chain.
 */
export class HandWatcher {
  private timer: ReturnType<typeof setInterval> | undefined;
  private busy = false;

  constructor(
    private readonly readIds: () => Promise<(string | null)[]>,
    private readonly seen: Set<string>,
    private readonly everyMs: number = WATCH_EVERY_MS,
  ) {}

  start(): void {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => void this.scan(), this.everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One read of every page; a failed read (a page mid-navigation) is skipped, the next scan tries again. */
  async scan(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const id of await this.readIds()) if (id !== null) this.seen.add(id);
    } catch {
      // a page that is loading answers nothing; the next scan reads it
    } finally {
      this.busy = false;
    }
  }
}
