/**
 * Works through a list a few items at a time and starts no new one after the deadline. `done` counts the
 * finished items; they are always the first ones of the list.
 */
export async function inParallel<T, R>(
  items: readonly T[], limit: number, deadline: number, work: (item: T, index: number) => Promise<R>,
): Promise<{ readonly results: readonly R[]; readonly done: number }> {
  const results: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && Date.now() < deadline) {
      const index = next++;
      results[index] = await work(items[index], index);
    }
  }));
  return { results, done: next };
}
