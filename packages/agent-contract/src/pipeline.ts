// Each worker can inspect one item ahead while its current assessment runs.
// Claim indices synchronously, so even a slow inspection cannot reorder the report.
export async function pipeline<T, R>(count: number, concurrency: number,
  inspect: (index: number) => Promise<T>, assess: (index: number, inspection: T) => Promise<R | null>) {
  const results: R[] = [];
  let cursor = 0;
  let stopped = false;
  function take() {
    if (stopped || cursor >= count) return;
    const index = cursor++;
    return { index, pending: inspect(index) };
  }
  async function worker() {
    let next = take();
    while (next && !stopped) {
      const { index, pending } = next;
      const inspection = await pending;
      if (stopped) break;
      next = take();
      const result = await assess(index, inspection);
      if (result === null) stopped = true;
      else results[index] = result;
    }
  }
  await Promise.all(Array.from({ length: Math.min(count, concurrency) }, worker));
  return stopped ? null : results;
}
