import sharp from 'sharp';
import { parseTarget, shortLink, type VideoManifest } from '../src/lib/videos.ts';

const timeout = 8000;
const maxImageBytes = 12 * 1024 * 1024;
const headers = { Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0' };

// Also bound chunked responses without a Content-Length.
async function readBody(response: Response, limit: number): Promise<Buffer> {
  if (!response.body || Number(response.headers.get('Content-Length')) > limit) {
    await response.body?.cancel();
    throw Error('响应为空或超过大小限制');
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > limit) throw Error('响应超过大小限制');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function request(url: URL, init: RequestInit = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, {
        ...init,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeout),
      });
      if (response.status < 500 || attempt >= 1) return response;
      await response.body?.cancel();
    } catch {
      if (attempt >= 1) throw Error('请求超时或连接失败');
    }
    await Bun.sleep(250);
  }
}

export async function downloadCover(bvid: string): Promise<Buffer> {
  const api = new URL('https://api.bilibili.com/x/web-interface/view');
  api.searchParams.set('bvid', bvid);
  const response = await request(api, { headers });
  if (!response.ok) throw Error(`稿件查询失败 HTTP ${response.status}`);
  const result = JSON.parse((await readBody(response, 1024 * 1024)).toString());
  if (result.code !== 0 || typeof result.data?.pic !== 'string') throw Error('无法获取稿件封面');
  const url = new URL(result.data.pic);
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !url.hostname.endsWith('.hdslb.com')
  )
    throw Error('无效的 B 站图片地址');
  const pic = await request(url, { headers });
  if (
    !pic.ok ||
    !/^image\/(jpeg|png|webp|avif)(;|$)/i.test(pic.headers.get('Content-Type') ?? '')
  ) {
    await pic.body?.cancel();
    throw Error('封面响应不是支持的图片');
  }
  const bytes = await readBody(pic, maxImageBytes);
  const image = sharp(bytes, { limitInputPixels: 40_000_000 });
  const { format } = await image.metadata();
  if (!['jpeg', 'webp', 'png', 'heif'].includes(format)) throw Error('封面格式不正确');
  // Complete the decode before replacing any existing JPEG. Strip metadata from remote images.
  return image.rotate().jpeg({ quality: 94 }).toBuffer();
}

// Follow only same-platform short hops. A final playback page is parsed, never fetched.
async function expand(short: NonNullable<ReturnType<typeof shortLink>>) {
  let href = short.href;
  for (let hop = 0; hop < 4; hop++) {
    const response = await request(new URL(href));
    await response.body?.cancel();
    const location = response.headers.get('Location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) break;
    const next = new URL(location, href).href;
    const link = shortLink(next);
    if (!link) {
      const target = parseTarget(next);
      if (target.platform === short.platform) return target.url;
      break;
    }
    if (link.platform !== short.platform || link.href === href) break;
    href = link.href;
  }
  throw Error('短链跳转无效');
}

export async function prepareRedirects(entries: unknown, previous: VideoManifest['redirects']) {
  const redirects: VideoManifest['redirects'] = {};
  if (!Array.isArray(entries)) throw Error('videos 须为数组');
  for (const [i, entry] of entries.entries()) {
    if (typeof entry?.url !== 'string') continue;
    try {
      const short = shortLink(entry.url.trim());
      // Different parts can use the same short URL. Resolve its default part just once.
      if (!short || redirects[short.href]) continue;
      const cached = previous[short.href];
      redirects[short.href] = cached ? parseTarget(cached).url : await expand(short);
    } catch {
      throw Error(`videos[${i}] 链接解析失败，请填写完整的 HTTPS 作品播放页地址`);
    }
  }
  return redirects;
}
