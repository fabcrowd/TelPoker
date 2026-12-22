export interface PotInfo {
  /** Contested pot layers: distinct commitment levels (after the uncalled part is returned) among unfolded seats. */
  layers: number;
  /** True when the payouts differ from giving the whole contested pot, less rake, to the best hand(s) alone. */
  differsFromSinglePot: boolean;
}

/** Pure description of a settled hand, used by the driver (to search seeds) and by the audit (coverage). */
export function describePots(
  committed: readonly bigint[],
  folded: readonly boolean[],
  scores: readonly number[],
  payouts: readonly bigint[],
  rake: bigint,
): PotInfo {
  const n = committed.length;
  let top = 0;
  for (let i = 1; i < n; i++) if ((committed[i] as bigint) > (committed[top] as bigint)) top = i;
  let second = 0n;
  for (let i = 0; i < n; i++) if (i !== top && (committed[i] as bigint) > second) second = committed[i] as bigint;
  const uncalled = (committed[top] as bigint) - second;
  const eff = committed.map((c, i) => (i === top ? c - uncalled : c));
  const levels = new Set(eff.filter((c, i) => c > 0n && !folded[i]));

  const live = scores.map((s, i) => (folded[i] ? -1 : s));
  const best = Math.max(...live);
  const winners = live.flatMap((s, i) => (s === best ? [i] : []));
  const pot = eff.reduce((a, b) => a + b, 0n) - rake;
  const share = pot / BigInt(winners.length);
  const single = new Array<bigint>(n).fill(0n);
  single[top] = uncalled;
  winners.forEach((w, k) => {
    single[w] = (single[w] as bigint) + share + (k === 0 ? pot - share * BigInt(winners.length) : 0n);
  });
  return { layers: levels.size, differsFromSinglePot: single.some((v, i) => v !== payouts[i]) };
}
