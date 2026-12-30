import { isRecord } from '../lib/client-data';

const PREF_KEY = 'us:player-prefs';

interface Track {
  trackId?: string;
  duration?: string;
}

// 优先使用稳定 ID。只有没有 ID 的旧偏好才回退到下标，不能将已删除歌曲的时间用于另一首。
export function resolvePlayerPrefs(tracks: Track[], saved: unknown) {
  const prefs = isRecord(saved) ? saved : {};
  const index =
    typeof prefs.trackId === 'string'
      ? tracks.findIndex((t) => t.trackId === prefs.trackId)
      : typeof prefs.index === 'number' && Number.isInteger(prefs.index)
        ? prefs.index
        : 0;
  const track = tracks[index];
  const position =
    typeof prefs.position === 'number' &&
    prefs.position > 0 &&
    track?.trackId &&
    track.trackId === prefs.trackId &&
    prefs.position < Number(track.duration) - 5
      ? prefs.position
      : 0;
  return { index: track ? index : 0, position, autoplay: prefs.autoplay !== false };
}

export function readPlayerPrefs(tracks: Track[]) {
  try {
    return resolvePlayerPrefs(tracks, JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}'));
  } catch {
    return resolvePlayerPrefs(tracks, null);
  }
}

export function savePlayerPrefs(trackId: string | undefined, autoplay: boolean, position: number) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify({ trackId, autoplay, position }));
  } catch {
    // 存储受限时，播放器仍在本页保留状态。
  }
}
