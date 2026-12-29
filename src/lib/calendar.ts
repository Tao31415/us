/** 相机记录的是本地拍摄日，日历运算一律用 UTC，避免时区和夏令时改变日期。 */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-'))
    return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function shiftMonth(month: string, step: number) {
  const date = new Date(`${month}-01`);
  date.setUTCMonth(date.getUTCMonth() + step);
  if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return month;
  return date.toISOString().slice(0, 7);
}

export function monthGrid(month: string) {
  const date = new Date(`${month}-01`);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  const dates = Array.from(
    { length: date.getUTCDate() },
    (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`,
  );
  return { offset, dates };
}

/** 月历焦点的移动按拍摄日计算，不受本机时区影响。 */
export function moveCalendarDate(value: string, key: string) {
  const date = new Date(value);
  const weekday = (date.getUTCDay() + 6) % 7;
  const offsets: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -7,
    ArrowDown: 7,
    Home: -weekday,
    End: 6 - weekday,
  };
  if (key === 'PageUp' || key === 'PageDown') {
    const month = shiftMonth(value.slice(0, 7), key === 'PageUp' ? -1 : 1);
    const cells = monthGrid(month).dates;
    return cells[Math.min(date.getUTCDate(), cells.length) - 1];
  }
  if (!Object.hasOwn(offsets, key)) return;
  date.setUTCDate(date.getUTCDate() + offsets[key]);
  return date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999
    ? value
    : date.toISOString().slice(0, 10);
}
