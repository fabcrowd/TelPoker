import type { FailedRun, FlushOptions, Recorder } from "./results.js";

/** Written when a write of the failure text itself failed: fixed, so it can never carry an error message or key text. */
export const FALLBACK_FAILURE = "the run did not complete; the failure text was withheld after a write error";
export const IN_PROGRESS = "in progress";

export type RunWriter = Pick<Recorder, "flush" | "entryCount">;

export interface RunState {
  completed: boolean;
  failure: string;
  confirmed: FailedRun["confirmed"];
  sentButUnconfirmed: FailedRun["sentButUnconfirmed"];
}

/** Every test ran and passed: the passed count equals the number of tests in the suite, and none failed. */
export function runComplete(passed: number, expectedTests: number, failed: boolean): boolean {
  return !failed && expectedTests > 0 && passed === expectedTests;
}

/** A run that sent nothing and recorded nothing writes no failed file. */
export function worthWriting(state: Pick<RunState, "confirmed" | "sentButUnconfirmed">, entryCount: number): boolean {
  return state.confirmed.length > 0 || state.sentButUnconfirmed.length > 0 || entryCount > 0;
}

function flushFailed(writer: RunWriter, failed: FailedRun): string {
  const options = (f: FailedRun): FlushOptions => ({ failed: f });
  try {
    return writer.flush(options(failed));
  } catch {
    // Retry once with the fixed text: a failure message may be what the writer refused.
    return writer.flush(options({ ...failed, failure: FALLBACK_FAILURE }));
  }
}

/**
 * Ends a run. A completed run writes funded.json; if that throws, this run's failed file is written and the error is
 * rethrown. Any other ending writes the failed file (retrying once with a fixed failure text), or nothing at all when the
 * run sent nothing and recorded nothing.
 */
export function finishRun(writer: RunWriter, state: RunState): string | undefined {
  if (state.completed) {
    try {
      return writer.flush();
    } catch (error) {
      try {
        flushFailed(writer, { failure: FALLBACK_FAILURE, confirmed: state.confirmed, sentButUnconfirmed: state.sentButUnconfirmed });
      } catch {
        // The completed-flush error below is the one to report.
      }
      throw error;
    }
  }
  if (!worthWriting(state, writer.entryCount())) return undefined;
  return flushFailed(writer, { failure: state.failure, confirmed: state.confirmed, sentButUnconfirmed: state.sentButUnconfirmed });
}

/** After each test: once a transaction was sent, keep this run's failed-shaped file current, so a killed process loses nothing. */
export function writeInProgress(writer: RunWriter, state: Pick<RunState, "confirmed" | "sentButUnconfirmed">): string | undefined {
  if (state.confirmed.length === 0 && state.sentButUnconfirmed.length === 0) return undefined;
  return flushFailed(writer, { failure: IN_PROGRESS, confirmed: state.confirmed, sentButUnconfirmed: state.sentButUnconfirmed });
}
