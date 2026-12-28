import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { progressDone, progressItem, progressStart, StepTimer } from './progress.ts';

interface VideoItem {
  bvid: string;
  title?: string;
}

interface SiteConfig {
  videos?: VideoItem[];
}

interface BiliViewResponse {
  code: number;
  message?: string;
  data?: {
    pic?: string;
  };
}

const root = process.cwd();
const sitePath = path.join(root, 'src/data/site.json');
// 封面是脚本从 B 站拉取的，归仓库管：固定存 src/media/covers（会提交入库）
const coverDir = path.join(root, 'src/media/covers');
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS: Record<string, string> = { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' };
const RETRIES = 3;
const CONCURRENCY = 4;

const timer = new StepTimer();
timer.step('读取站点配置');
const site: SiteConfig = JSON.parse(await readFile(sitePath, 'utf8'));
// 忽略 bvid 为空/空白的占位条目，避免请求 B 站 API 报 -400
const videos = (site.videos ?? []).filter((v) => v.bvid?.trim());
if (videos.length === 0) {
  console.log('[covers] no videos configured, skip');
  timer.finish('covers');
  process.exit(0);
}

await mkdir(coverDir, { recursive: true });

async function exists(file: string): Promise<boolean> {
  try {
    return (await stat(file)).size > 0;
  } catch {
    return false;
  }
}

async function fetchWithRetry(url: string, init?: RequestInit): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 300 * attempt));
    }
  }
  throw lastError;
}

async function saveCover({ bvid }: VideoItem): Promise<void> {
  const target = path.join(coverDir, `${bvid}.jpg`);
  if (await exists(target)) return;

  try {
    const res = await fetchWithRetry(
      `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
      { headers: HEADERS },
    );
    const json = (await res.json()) as BiliViewResponse;
    if (json.code !== 0 || !json.data?.pic) {
      console.warn(`[covers] ${bvid}: API returned ${json.code} ${json.message ?? ''}, skip`);
      return;
    }
    const picRes = await fetchWithRetry(json.data.pic.replace(/^http:\/\//, 'https://'), {
      headers: HEADERS,
    });
    await writeFile(target, Buffer.from(await picRes.arrayBuffer()));
  } catch (err) {
    console.warn(
      `[covers] ${bvid}: ${err instanceof Error ? err.message : err}, using cache if available`,
    );
  }
}

timer.step('拉取封面');
const coverDirLabel = path.relative(root, coverDir);
const startedAt = progressStart('covers', coverDirLabel, videos.length, '个封面');
let done = 0;
const queue = [...videos];
await Promise.all(
  Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    while (queue.length > 0) {
      const video = queue.shift();
      if (!video) break;
      await saveCover(video);
      progressItem('covers', coverDirLabel, video.bvid, ++done, videos.length, '个封面');
    }
  }),
);
const coverBytes = (
  await Promise.all((await readdir(coverDir)).map((f) => stat(path.join(coverDir, f))))
).reduce((sum, info) => sum + info.size, 0);
progressDone('covers', coverDirLabel, videos.length, '个封面', startedAt, coverBytes);
timer.finish('covers');
