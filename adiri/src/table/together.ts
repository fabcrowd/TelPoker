/**
 * Runs independent steps at the same time and returns their results in order. Unlike Promise.all it waits for every step to
 * end before it throws: the caller then sweeps the run's keys, and no step may still be sending with one of them.
 */
export async function together<T extends readonly unknown[]>(steps: readonly [...{ [K in keyof T]: Promise<T[K]> }]): Promise<T>;
export async function together<T>(steps: readonly Promise<T>[]): Promise<T[]>;
export async function together(steps: readonly Promise<unknown>[]): Promise<unknown[]> {
  const ended = await Promise.allSettled(steps);
  const errors = ended.flatMap((e) => (e.status === "rejected" ? [e.reason as unknown] : []));
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new Error(errors.map((e) => (e instanceof Error ? e.message : String(e))).join("\n"));
  return ended.map((e) => (e as PromiseFulfilledResult<unknown>).value);
}
