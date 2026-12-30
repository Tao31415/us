import { expect, test } from 'bun:test';
import { resolvePlayerPrefs } from '../src/scripts/player-preferences';

const tracks = [
  { trackId: 'coast', duration: '170' },
  { trackId: 'forest', duration: '180' },
];

test('歌单排序改变时按 ID 恢复，旧版仅有下标的偏好仍可用', () => {
  expect(
    resolvePlayerPrefs(tracks, { index: 0, trackId: 'forest', position: 60, autoplay: false }),
  ).toEqual({ index: 1, position: 60, autoplay: false });
  expect(resolvePlayerPrefs(tracks, { index: 1, position: 60 })).toEqual({
    index: 1,
    position: 0,
    autoplay: true,
  });
});

test('被移除的歌曲、无效的进度和最后 5 秒不会串到其他歌曲', () => {
  expect(
    resolvePlayerPrefs(tracks, { index: 1, trackId: 'lost', position: 60, autoplay: false }),
  ).toEqual({ index: 0, position: 0, autoplay: false });
  for (const position of [-1, NaN, Infinity, 175, 180, 500, '60']) {
    expect(resolvePlayerPrefs(tracks, { trackId: 'forest', position }).position).toBe(0);
  }
  for (const saved of [
    null,
    {},
    [],
    { index: -2 },
    { index: 999 },
    { index: 0.5 },
    { autoplay: 'false' },
  ]) {
    expect(resolvePlayerPrefs(tracks, saved)).toEqual({ index: 0, position: 0, autoplay: true });
  }
});
