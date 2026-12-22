export interface Summary {
  count: number;
  min: number;
  max: number;
  mean: number;
  median: number;
  p95: number;
  stdDev: number;
}

/** Nearest-rank percentile of an ascending array. */
function percentile(sorted: readonly number[], p: number): number {
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] as number;
}

export function summarize(values: readonly number[]): Summary {
  if (values.length === 0) throw new Error("summarize needs at least one value");
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  const mean = sorted.reduce((a, b) => a + b, 0) / count;
  const middle = Math.floor(count / 2);
  const median = count % 2 === 1 ? (sorted[middle] as number) : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
  const variance = sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / count;
  return {
    count,
    min: sorted[0] as number,
    max: sorted[count - 1] as number,
    mean,
    median,
    p95: percentile(sorted, 95),
    stdDev: Math.sqrt(variance),
  };
}

export interface BlockIntervalStats {
  /** Number of block-to-block intervals measured (blocks in the sample minus one). */
  intervals: number;
  /** Seconds between the first and last timestamp. */
  spanSeconds: number;
  /** spanSeconds / intervals: the headline block time, free of rounding from the one-second timestamps. */
  meanSecondsPerBlock: number;
  /** Spread of the individual timestamp differences. Each one is an integer, because timestamps have one-second resolution. */
  differences: Summary;
  resolutionSeconds: 1;
}

/** Timestamps in block order, oldest first. */
export function blockIntervalStats(timestamps: readonly number[]): BlockIntervalStats {
  if (timestamps.length < 2) throw new Error("block interval statistics need at least two blocks");
  const diffs: number[] = [];
  for (let i = 1; i < timestamps.length; i += 1) diffs.push((timestamps[i] as number) - (timestamps[i - 1] as number));
  const spanSeconds = (timestamps[timestamps.length - 1] as number) - (timestamps[0] as number);
  return {
    intervals: diffs.length,
    spanSeconds,
    meanSecondsPerBlock: spanSeconds / diffs.length,
    differences: summarize(diffs),
    resolutionSeconds: 1,
  };
}
