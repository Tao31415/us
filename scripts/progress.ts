/** 预处理脚本的目录级实时进度与步骤耗时输出 */

const isTTY = Boolean(process.stdout.isTTY);
const CLEAR_LINE = '\r\x1b[K';

/** 原地刷新当前行；按终端宽度截断，避免长文件名换行后残留旧内容 */
function overwrite(text: string): void {
  const cols = process.stdout.columns ?? 80;
  const clipped = text.length > cols - 1 ? `${text.slice(0, cols - 2)}…` : text;
  process.stdout.write(`${CLEAR_LINE}${clipped}`);
}

/** 毫秒耗时格式化：<1s 用 ms，否则用 s（两位小数） */
export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

/** 字节数格式化：B / KB / MB / GB */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/** 进入某个目录时调用，先报出本目录待处理总数，并返回起始时间戳供 progressDone 使用 */
export function progressStart(tag: string, dir: string, total: number, unit = '张'): number {
  console.log(`[${tag}] 目录 ${dir}/ · 共 ${total} ${unit}待处理`);
  if (isTTY) overwrite(`[${tag}] 目录 ${dir}/ · 0/${total} · 剩余 ${total} ${unit}`);
  return performance.now();
}

/** 每完成一项后调用（并发时按完成顺序）；TTY 下原地刷新，非 TTY 下不逐条输出 */
export function progressItem(
  tag: string,
  dir: string,
  item: string,
  done: number,
  total: number,
  unit = '张',
): void {
  if (!isTTY) return;
  overwrite(`[${tag}] 目录 ${dir}/ · ${done}/${total} · 剩余 ${total - done} ${unit} · ${item}`);
}

/** 目录处理完毕，覆盖原地进度行并输出本目录汇总 */
export function progressDone(
  tag: string,
  dir: string,
  total: number,
  unit = '张',
  startedAt?: number,
  bytes?: number,
): void {
  const elapsed =
    startedAt === undefined ? '' : ` · 耗时 ${formatMs(performance.now() - startedAt)}`;
  const size = bytes === undefined ? '' : ` · 体积 ${formatSize(bytes)}`;
  if (isTTY) process.stdout.write(CLEAR_LINE);
  console.log(`[${tag}] 目录 ${dir}/ · 完成 ${total}/${total} ${unit}${elapsed}${size}`);
}

/** 步骤计时器：切换步骤时自动结算上一步，结束时统一输出各步骤耗时 */
export class StepTimer {
  private readonly startedAt = performance.now();
  private lastAt = this.startedAt;
  private current: string | undefined;
  private readonly records: { name: string; ms: number }[] = [];

  step(name: string): void {
    const now = performance.now();
    if (this.current) this.records.push({ name: this.current, ms: now - this.lastAt });
    this.current = name;
    this.lastAt = now;
  }

  finish(tag: string): void {
    this.step('');
    const total = performance.now() - this.startedAt;
    if (isTTY) process.stdout.write(CLEAR_LINE);
    console.log(`[${tag}] 耗时汇总：总计 ${formatMs(total)}`);
    for (const { name, ms } of this.records) {
      const pct = total > 0 ? ((ms / total) * 100).toFixed(1) : '0.0';
      console.log(`[${tag}]   ${name}：${formatMs(ms)} (${pct}%)`);
    }
  }
}
