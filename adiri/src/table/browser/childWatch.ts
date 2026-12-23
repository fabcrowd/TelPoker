// A child that dies in the middle of a proof run must fail the run at once, by name. Otherwise the run fails later, in
// whatever step first needed the child, with a timeout that does not say which process is gone.
import type { ChildProcess } from "node:child_process";

/** What the watch needs of a child; `tail` is its latest output. */
export interface Watched {
  name: string;
  proc: ChildProcess;
  tail: string[];
}

export interface ChildExit {
  name: string;
  code: number | null;
  signal: string | null;
  tail: readonly string[];
  stoppedByRun: boolean;
}

/** STATUS_STACK_BUFFER_OVERRUN (0xC0000409), as Node reports the exit code. */
const LIBUV_ABORT_EXIT = 3221226505;
const LIBUV_FACT = "Node 24.15.0 on Windows can abort at random on a loopback connection (libuv; nodejs/node issue 63620), fixed in Node 24.16.0.";
/** How long an exited child's pipes get to deliver the rest of its output; a grandchild may hold them open. */
const OUTPUT_WAIT_MS = 1_000;

/** Only the version the crash was traced on: no other one is known to be affected. */
const libuvAffected = (platform: string, version: string): boolean => platform === "win32" && version === "v24.15.0";

export function forkNodeWarning(platform: string, version: string): string | null {
  return libuvAffected(platform, version) ? `Warning: ${LIBUV_FACT}` : null;
}

function headline(exit: ChildExit): string {
  const how = exit.code === null ? `on signal ${String(exit.signal)}` : `with code ${exit.code}`;
  return `${exit.name} exited ${how} while the run still needed it`;
}

/** Pure: the run's failure message for a child's exit, or null when the run stopped that child itself. */
export function childExitFailure(exit: ChildExit, platform: string, version: string): string | null {
  if (exit.stoppedByRun) return null;
  const note = exit.code === LIBUV_ABORT_EXIT && libuvAffected(platform, version) ? `\n${LIBUV_FACT}` : "";
  return `${headline(exit)}${note}\n${exit.tail.join("\n")}`;
}

export class ChildWatch {
  private readonly stopped = new WeakSet<ChildProcess>();
  private guarded = false;
  private dead: { child: Watched; exit: ChildExit } | undefined;
  private fail: (error: Error) => void = () => undefined;
  private readonly died: Promise<never>;

  constructor(private readonly print: (line: string) => void, private readonly kill: (child: Watched) => void) {
    this.died = new Promise<never>((_, reject) => (this.fail = reject));
    // A run that does not guard its steps must not end on an unhandled rejection.
    this.died.catch(() => undefined);
  }

  /** Call it before the run ends a child itself, so that the exit is not taken for a death. */
  stopping(proc: ChildProcess): void {
    this.stopped.add(proc);
  }

  add(child: Watched): void {
    // The steps a failed run has abandoned may still be starting children, after the close has stopped the others.
    // A run that never guards its steps abandons none, so its children are left alone.
    if (this.guarded && this.dead !== undefined) {
      this.stopping(child.proc);
      this.kill(child);
      return;
    }
    child.proc.once("exit", (code, signal) => this.onExit(child, code, signal));
  }

  private onExit(child: Watched, code: number | null, signal: string | null): void {
    const exit: ChildExit = { name: child.name, code, signal, tail: child.tail, stoppedByRun: this.stopped.has(child.proc) };
    if (this.dead !== undefined || childExitFailure(exit, process.platform, process.version) === null) return;
    this.dead = { child, exit };
    this.print(`child watch: ${headline(exit)}`);
    const reject = (): void => {
      clearTimeout(timer);
      this.fail(new Error(this.message()));
    };
    const timer = setTimeout(reject, OUTPUT_WAIT_MS);
    child.proc.once("close", reject);
  }

  /** Built when asked, so that it holds the output that arrived after the exit. */
  private message(): string | undefined {
    return this.dead === undefined ? undefined : (childExitFailure(this.dead.exit, process.platform, process.version) ?? undefined);
  }

  /** Runs the steps of a run, and fails as soon as a child dies, whatever step is waiting and however long it would. */
  async guard<T>(steps: () => Promise<T>): Promise<T> {
    this.guarded = true;
    try {
      return await Promise.race([steps(), this.died]);
    } finally {
      // Also when the steps ended first, well or badly: the death is the failure to report.
      if (this.dead !== undefined) await this.died;
    }
  }

  /** True once a child has died. */
  get failed(): boolean {
    return this.dead !== undefined;
  }

  /**
   * Throws the death once a child is dead. A raced promise does not stop the loser: the steps `guard` has abandoned keep
   * running beside the close, so call this before each step that sends a transaction or starts a browser.
   */
  check(): void {
    const death = this.message();
    if (death !== undefined) throw new Error(death);
  }

  /** The run's failure with a death in front of it: one that was reported after the steps ended is not lost. */
  withDeath(failure: string | undefined): string | undefined {
    const death = this.message();
    if (this.dead === undefined || death === undefined) return failure;
    if (failure === undefined) return death;
    return failure.includes(headline(this.dead.exit)) ? failure : `${death}\n${failure}`;
  }
}
