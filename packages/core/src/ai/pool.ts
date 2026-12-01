/**
 * Run `task` over `items`, at most `width` at a time, in order of completion.
 * The batched drafting surfaces (similar questions, marking schemes) spend a
 * paper's chunks through this, so one upload never has more paid calls in
 * flight than its surface allows.
 */
export async function inPool<T>(
  items: readonly T[],
  width: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await task(item);
    }
  });
  await Promise.all(lanes);
}
