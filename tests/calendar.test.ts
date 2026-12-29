import { expect, test } from 'bun:test';
import { isCalendarDate, monthGrid, moveCalendarDate, shiftMonth } from '../src/lib/calendar';

test('日历按真实年月日校验，跨年和世纪闰年不受本地时区影响', () => {
  for (const bad of [
    '0000-00-00',
    '2025-02-29',
    '1900-02-29',
    '2024-13-01',
    '2024-01-32',
    '2024-3-1',
    null,
  ])
    expect(isCalendarDate(bad)).toBe(false);
  expect(isCalendarDate('2000-02-29')).toBe(true);
  expect(shiftMonth('2023-12', 1)).toBe('2024-01');
  expect(shiftMonth('2024-01', -1)).toBe('2023-12');
  expect(monthGrid('2024-01').offset).toBe(0);
  expect(monthGrid('2024-02').dates.at(-1)).toBe('2024-02-29');
  expect(monthGrid('2025-02').dates).toHaveLength(28);
});

test('月历键盘跨周、跨年、月末和闰日', () => {
  expect(moveCalendarDate('2024-03-01', 'ArrowLeft')).toBe('2024-02-29');
  expect(moveCalendarDate('2024-12-29', 'ArrowDown')).toBe('2025-01-05');
  expect(moveCalendarDate('2024-03-31', 'PageUp')).toBe('2024-02-29');
  expect(moveCalendarDate('0001-01-01', 'ArrowLeft')).toBe('0001-01-01');
  expect(moveCalendarDate('9999-12-31', 'ArrowRight')).toBe('9999-12-31');
  expect(moveCalendarDate('2025-03-16', 'Home')).toBe('2025-03-10');
  expect(moveCalendarDate('2025-03-16', 'Tab')).toBeUndefined();
});
