import os from 'node:os';

/** 并行任务数：留 2 核给系统与主进程，避免与 libvips / ffmpeg 内部线程争抢 */
export const WORKERS = Math.max(1, Math.min(8, os.availableParallelism() - 2));

/** 限定并发地处理 items；任一任务失败立即抛出 */
export async function runPool<T>(
  items: readonly T[],
  worker: (item: T, index: number) => Promise<void>,
  concurrency = WORKERS,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        await worker(items[index], index);
      }
    }),
  );
}
