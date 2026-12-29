import { isCalendarDate } from './calendar.ts';

type Platform = 'bilibili' | 'douyin';
type Target = { platform: Platform; id: string; key: string; url: string };
export type Video = Target & {
  title: string;
  source: string;
  manual: boolean;
  album?: { slug: string; title: string };
  date?: string;
  place?: string;
  durationSec?: number;
  description?: string;
};
export type VideoImage = { src: string; width: number; height: number; digest: string };
export type VideoCover = {
  width: number;
  height: number;
  url: string;
  source: string;
  fingerprint: string;
  variants: VideoImage[];
  placeholder: VideoImage;
};
export type VideoManifest = {
  redirects: Record<string, string>;
  covers: Record<string, VideoCover>;
};

const bvPattern = /^BV[a-zA-Z0-9]{10}$/;
function bili(id: string, part = '1'): Target {
  if (!bvPattern.test(id) || !/^[1-9]\d{0,5}$/.test(part)) throw Error('无效 BVID 或分 P 编号');
  const split = part !== '1';
  return {
    platform: 'bilibili',
    id,
    key: `bilibili-${id}${split ? `-p${part}` : ''}`,
    url: `https://www.bilibili.com/video/${id}/${split ? `?p=${part}` : ''}`,
  };
}

function playbackUrl(raw: string) {
  const url = URL.parse(raw);
  if (
    !/^https:\/\/[^/]/i.test(raw) ||
    url?.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    /[\\\r\n\t]/.test(raw)
  )
    throw Error('请填写 HTTPS 作品链接');
  return url;
}

export function shortLink(raw: string) {
  const url = playbackUrl(raw);
  const platform =
    url.hostname === 'b23.tv' ? 'bilibili' : url.hostname === 'v.douyin.com' ? 'douyin' : null;
  if (!platform) return;
  const code = url.pathname.match(/^\/([a-zA-Z0-9_-]{1,128})\/?$/)?.[1];
  if (!code) throw Error('短链格式错误，请填写完整地址');
  const parts = platform === 'bilibili' ? url.searchParams.getAll('p') : [];
  if (parts.length > 1 || (parts.length && !/^[1-9]\d{0,5}$/.test(parts[0])))
    throw Error('无效分 P 编号');
  return {
    platform,
    href: `${url.origin}/${code}${platform === 'douyin' ? '/' : ''}`,
    part: parts[0],
  };
}

export function parseTarget(raw: string): Target {
  const url = playbackUrl(raw);
  if (['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'].includes(url.hostname)) {
    const match = url.pathname.match(/^\/video\/(BV[a-zA-Z0-9]{10})\/?$/);
    const parts = url.searchParams.getAll('p');
    if (match && parts.length <= 1) return bili(match[1], parts[0]);
  }
  if (
    url.hostname === 'www.iesdouyin.com' ||
    ['www.douyin.com', 'douyin.com'].includes(url.hostname)
  ) {
    const match = url.pathname.match(/^\/(?:share\/)?video\/([1-9]\d{0,19})\/?$/);
    if (match) {
      const id = match[1];
      return {
        platform: 'douyin',
        id,
        key: `douyin-${id}`,
        url: `https://www.douyin.com/video/${id}`,
      };
    }
  }
  throw Error('请使用 B 站或抖音的完整作品播放页链接');
}

function textField(value: unknown, name: string): string | undefined {
  if (value === undefined) return;
  if (typeof value !== 'string' || !value.trim()) throw Error(`${name} 不能为空`);
  return value.trim();
}

export function resolveVideos(
  entries: unknown,
  redirects: VideoManifest['redirects'] = {},
  albums: readonly { slug: string; title: string }[] = [],
): Video[] {
  if (!Array.isArray(entries)) throw Error('videos 须为数组');
  const seen = new Set<string>();
  return entries.map((item, index) => {
    try {
      if (!item || typeof item !== 'object') throw Error('缺少视频条目');
      const title = textField(item.title, 'title');
      const bvid = textField(item.bvid, 'bvid');
      const url = textField(item.url, 'url');
      if (!title || (!url && !bvid) || (url && bvid)) throw Error('请填写标题和 url 或旧版 bvid');
      const short = url ? shortLink(url) : undefined;
      if (short && !redirects[short.href])
        throw Error('短链未展开，请执行 make videos 或填写完整地址');
      const original = url ? parseTarget(short ? redirects[short.href] : url) : bili(bvid ?? '');
      if (short && original.platform !== short.platform)
        throw Error('短链平台不符，请填写完整地址');
      const target = short?.part ? bili(original.id, short.part) : original;
      if (seen.has(target.key)) throw Error(`重复作品 ${target.key}`);
      seen.add(target.key);
      const cover = textField(item.cover, 'cover');
      if (
        cover &&
        (!/^[^./\\][^/\\]*\.(?:jpeg|jpg|png|webp|avif)$/i.test(cover) || /[\p{Cc}:]/u.test(cover))
      )
        throw Error('cover 须为 src/media/covers/ 下的图片文件名');
      const albumSlug = textField(item.albumSlug, 'albumSlug');
      const album = albumSlug ? albums.find((entry) => entry.slug === albumSlug) : undefined;
      if (albumSlug && !album)
        throw Error(`albumSlug 找不到对应相册 ${albumSlug}，请检查 albums.json`);
      const date = textField(item.date, 'date');
      if (date && !isCalendarDate(date.length === 7 ? `${date}-01` : date))
        throw Error('date 须为有效年月或日期');
      const durationSec = item.durationSec;
      if (durationSec !== undefined && (!Number.isSafeInteger(durationSec) || durationSec <= 0))
        throw Error('durationSec 须为正整数');
      return {
        ...target,
        title,
        album: album && { slug: album.slug, title: album.title || album.slug },
        source: cover ?? `${target.id}.jpg`,
        manual: !!cover || target.platform === 'douyin',
        date,
        place: textField(item.place, 'place'),
        durationSec,
        description: textField(item.description, 'description'),
      };
    } catch (error) {
      throw Error(`videos[${index}] ${error instanceof Error ? error.message : '视频配置无效'}`);
    }
  });
}

export function withCovers(videos: Video[], manifest: VideoManifest) {
  return videos.map((video) => {
    const cover = manifest.covers[video.key];
    if (
      !cover?.variants?.length ||
      !cover.placeholder ||
      cover.url !== video.url ||
      cover.source !== video.source
    )
      throw new Error(`视频 ${video.key} 缺少封面或清单已过期，请执行 make videos`);
    return { ...video, cover };
  });
}
