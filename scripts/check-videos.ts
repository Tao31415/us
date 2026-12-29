import { resolveVideos, shortLink, withCovers } from '../src/lib/videos.ts';
import { readVideoConfig } from './video-config.ts';
import { checkCover, readManifest } from './video-covers.ts';

const site = await readVideoConfig();
const manifest = await readManifest();
const videos = withCovers(resolveVideos(site.videos, manifest.redirects, site.albums), manifest);
const links = new Set<string>();
for (const item of site.videos) {
  const short = item.url && shortLink(item.url.trim());
  if (short) links.add(short.href);
}
if (
  videos.length !== Object.keys(manifest.covers).length ||
  links.size !== Object.keys(manifest.redirects).length
)
  throw Error('视频清单有多余条目，请执行 make videos');
for (const video of videos) {
  try {
    await checkCover(video.cover);
  } catch {
    throw Error(`${video.key} 封面 ${video.source} 或其产物缺失、损坏或已过期，请执行 make videos`);
  }
}
console.log(`[videos] 离线校验通过，共 ${videos.length} 条视频`);
