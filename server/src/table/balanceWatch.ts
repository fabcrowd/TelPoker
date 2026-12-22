// Watches the relayer's balance: every transaction of a table stops when that account is empty.
import { safeReason } from "./types";

export const BALANCE_READ_MS = 60_000;

export interface BalanceReading {
  /** Null until the first read succeeds; a failed read keeps the last value. */
  balanceWei: bigint | null;
  low: boolean;
}

export interface BalanceWatch {
  last(): BalanceReading;
  stop(): void;
}

export interface BalanceWatchOptions {
  read(): Promise<bigint>;
  minWei: bigint;
  warn(obj: object, msg: string): void;
  intervalMs?: number;
}

/** Reads now and then again after each interval; one read at a time. Warns when the balance drops under the minimum. */
export function watchBalance({ read, minWei, warn, intervalMs = BALANCE_READ_MS }: BalanceWatchOptions): BalanceWatch {
  let reading: BalanceReading = { balanceWei: null, low: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const tick = async (): Promise<void> => {
    try {
      const balanceWei = await read();
      const low = balanceWei < minWei;
      if (low && !reading.low) warn({ balanceWei: balanceWei.toString(), minWei: minWei.toString() }, "relayer balance is low");
      reading = { balanceWei, low };
    } catch (error) {
      warn({ reason: safeReason(error) }, "reading the relayer balance failed");
    }
    if (stopped) return;
    timer = setTimeout(() => void tick(), intervalMs);
    timer.unref();
  };
  void tick();

  return {
    last: () => reading,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
