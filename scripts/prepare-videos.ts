import { join } from 'node:path';
import {
  resolveVideos,
  type Video,
  type VideoCover,
  type VideoManifest,
} from '../src/lib/videos.ts';
import { readVideoConfig } from './video-config.ts';
import { makeCover, publish, readManifest, readSource, sourceDir } from './video-covers.ts';
import { downloadCover, prepareRedirects } from './video-remote.ts';

const refresh = process.argv.includes('--refresh');
const site = await readVideoConfig();
const previous = await readManifest({ allowMissing: true });
const redirects = await prepareRedirects(site.videos, previous.redirects);
const manifest: VideoManifest = { redirects, covers: {} };
const videos = resolveVideos(site.videos, redirects, site.albums);
// Explicit choices also protect a file used by another entry as an automatic cache.
const manual = new Set(videos.filter((v) => v.manual).map((v) => v.source.toLowerCase()));
const pending = new Map<string, Buffer>();

async function prepare(video: Video) {
  const { source, key, id } = video;
  const localOnly = manual.has(source.toLowerCase());
  if (refresh && !localOnly) {
    const refreshed = await fetchCover(video);
    if (refreshed) return refreshed;
    console.warn(`[videos] ${key} 刷新失败，尝试沿用本地封面`);
  }
  try {
    return await makeCover(video, await readSource(source), pending);
  } catch {
    if (localOnly)
      throw Error(`视频 ${key} 无法读取手选封面 src/media/covers/${source}，请检查 cover`);
    if (!refresh) {
      const fetched = await fetchCover(video);
      if (fetched) return fetched;
    }
    throw Error(`${id} 无可用封面，请指定本地 cover 后执行 make videos`);
  }
}

async function fetchCover(video: Video) {
  try {
    const bytes = await downloadCover(video.id);
    const cover = await makeCover(video, bytes, pending);
    pending.set(join(sourceDir, video.source), bytes);
    return cover;
  } catch {
    return undefined;
  }
}

// Different parts of a Bilibili video can share one source, including during a refresh.
const prepared = new Map<string, VideoCover>();
for (const video of videos) {
  const cover = prepared.get(video.source) ?? (await prepare(video));
  prepared.set(video.source, cover);
  manifest.covers[video.key] = { ...cover, url: video.url };
}
await publish(previous, manifest, pending);
console.log(`[videos] 已准备 ${videos.length} 条视频`);
