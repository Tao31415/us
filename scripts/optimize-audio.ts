/**
 * 音频预处理：统一转成 AAC (m4a) 并压缩体积，输出到 public/audio/。
 * 源文件（mp3/flac/ogg…）只读，不移动、不删除、不复制进仓库。
 *
 * 输出文件名一律使用 ASCII 英文 slug（由歌单里的 name 生成，或手写 id 指定），
 * 中文/日文/希腊文歌名只作为显示标题，避免 URL 和部署脚本处理非 ASCII 路径。
 *
 * 用法：
 *   AUDIO_DIR=/path/to/music bun scripts/optimize-audio.ts
 *   AUDIO_DIR=/path/to/music bun scripts/optimize-audio.ts "额外的歌名.mp3"
 *
 * 产物：
 *   public/audio/<id>.m4a         需提交（CI 无 ffmpeg，也不会带源文件）
 *   src/data/audio-manifest.json  需提交
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { runPool } from './pool.ts';
import { formatSize, progressDone, progressItem, progressStart, StepTimer } from './progress.ts';

const pexec = promisify(execFile);

const SRC_DIR = process.env.AUDIO_DIR ?? '';
const OUT_DIR = path.resolve('public/audio');
const MANIFEST = path.resolve('src/data/audio-manifest.json');
const BITRATE = process.env.AUDIO_BITRATE ?? '64k';

interface PlaylistEntry {
  /** 播放器显示的歌名（可以写中文/日文等） */
  name: string;
  /** AUDIO_DIR 下的源文件名（含扩展名），只读 */
  file: string;
  /** 输出文件名（ASCII 小写 slug）；不写则由 name 生成，name 含非 ASCII 字符时必须手写 */
  id?: string;
  /** 艺术家；不写则从 name 的 "Artist - Title" 解析 */
  artist?: string;
}

// 歌单：按曲目顺序，写显示歌名 + 源文件名（file），输出文件名为 ASCII 英文 slug
const PLAYLIST: PlaylistEntry[] = [
  { name: '朝', file: '朝.mp3', id: 'morning' },
  { name: '春蝉', file: '春蝉.mp3', id: 'spring-cicada' },
  { name: '浮光', file: '浮光.mp3', id: 'floating-light' },
  { name: '深呼吸', file: '深呼吸.mp3', id: 'deep-breath' },
  { name: '哈尔的移动城堡', file: '哈尔的移动城堡.flac', id: 'howls-moving-castle' },
  { name: 'a thousand years', file: 'a thousand years.flac' },
  { name: 'all time low', file: 'all time low.mp3' },
  { name: "boy's heart", file: "boy's heart.flac" },
  { name: 'demons', file: 'demons.mp3' },
  { name: 'Everglow', file: 'Everglow.mp3' },
  { name: 'everything', file: 'everything.mp3' },
  { name: 'felicity', file: 'felicity.mp3' },
  { name: 'go solo', file: 'go solo.mp3' },
  { name: 'head in the clouds', file: 'head in the clouds.mp3' },
  { name: 'payphone', file: 'payphone.flac' },
  { name: 'rain(言叶之庭)', file: 'rain(言叶之庭).flac', id: 'rain' },
  { name: 'revolution', file: 'revolution.mp3' },
  { name: 'Sacred Play Secret Place', file: 'Sacred Play Secret Place .mp3' },
  { name: 'solo dance', file: 'solo dance.flac' },
  { name: 'Something Just Like This', file: 'Something Just Like This.mp3' },
  { name: 'stay alive', file: 'stay alive.mp3' },
  { name: "Travelers' encore", file: "Travelers' encore.mp3" },
  { name: 'viva la vida', file: 'viva la vida.mp3' },
  { name: 'when you say nothing at all', file: 'when you say nothing at all.mp3' },
  { name: 'Wonderful U', file: 'Wonderful U.mp3' },
  { name: 'Yellow-Coldplay', file: 'Yellow-Coldplay.mp3' },
  { name: 'η', file: 'η.mp3', id: 'eta' },
  { name: 'κ', file: 'κ.mp3', id: 'kappa' },
  { name: 'μ¹', file: 'μ¹.mp3', id: 'mu-1' },
  {
    name: '朝 (short version)',
    file: 'ゴンチチ - 朝 -short version-.ogg',
    id: 'asa-short-version',
    artist: 'ゴンチチ',
  },
];

const AUDIO_EXT = /\.(mp3|flac|ogg|wav|m4a|aac|opus|webm)$/i;
const norm = (s: string) => s.normalize('NFC').trim();
const stem = (file: string) => norm(file.replace(AUDIO_EXT, ''));

interface Track {
  id: string;
  title: string;
  artist: string;
  src: string;
  duration: number;
  size: number;
  source: string;
}

function slugify(name: string): string {
  // 输出名只用 ASCII 英文/数字，非 ASCII 字符的歌名需在歌单里手写 id
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug || `track-${createHash('sha1').update(name, 'utf8').digest('hex').slice(0, 8)}`;
}

const ASCII_ID = /^[a-z0-9][a-z0-9-]*$/;

/** 把 "Artist - Title" 拆成艺术家与标题 */
function parseTitle(name: string): { artist: string; title: string } {
  const isShortVersion = /\s*-\s*short\s*version\s*-?$/i.test(name);
  const clean = name.replace(/\s*-\s*short\s*version\s*-?$/i, '').trim();
  const m = clean.match(/^(.+?)\s+-\s+(.+)$/);
  const base = m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: '', title: clean };
  if (isShortVersion) base.title += ' (short version)';
  return base;
}

async function probe(file: string): Promise<number> {
  const { stdout } = await pexec('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    path.join(SRC_DIR, file),
  ]);
  const seconds = Number.parseFloat(stdout.trim());
  return Number.isFinite(seconds) ? Math.round(seconds) : 0;
}

/** 同名多格式时优先级 mp3 > flac > ogg > 其它 */
const PRIORITY: Record<string, number> = { '.mp3': 0, '.flac': 1, '.ogg': 2 };

// 输出格式：AAC (m4a)，64k 音质优于同码率 mp3，全浏览器兼容
const CONTAINER = 'ipod';
const EXT = 'm4a';

async function transcode(srcFile: string, outFile: string): Promise<void> {
  await pexec('ffmpeg', [
    '-y',
    '-i',
    path.join(SRC_DIR, srcFile),
    '-vn',
    '-codec:a',
    'aac',
    '-b:a',
    BITRATE,
    '-ar',
    '44100',
    '-ac',
    '2',
    // 按曲目并行转码，每首只占 1 个 ffmpeg 线程，避免争抢 CPU
    '-threads',
    '1',
    '-map_metadata',
    '-1',
    '-f',
    CONTAINER,
    path.join(OUT_DIR, outFile),
  ]);
}

async function main(): Promise<void> {
  if (!process.env.AUDIO_DIR) {
    console.error(
      '请设置 AUDIO_DIR 指向音频源目录（仓库外），例如：\n  AUDIO_DIR="/Users/mac/Pictures/us/audio" bun scripts/optimize-audio.ts',
    );
    process.exit(1);
  }

  const timer = new StepTimer();
  timer.step('扫描音频源目录');
  const available = new Map<string, string>();
  const availableByFile = new Map<string, string>();
  // 跳过 macOS 的 ._ AppleDouble 资源叉文件（同样带音频扩展名）
  for (const f of (await readdir(SRC_DIR)).filter((f) => !f.startsWith('.') && AUDIO_EXT.test(f))) {
    availableByFile.set(norm(f), f);
    const key = stem(f);
    const prev = available.get(key);
    // 同名多格式时按优先级挑（mp3 > flac > ogg > 其它）
    if (
      !prev ||
      (PRIORITY[path.extname(f).toLowerCase()] ?? 9) <
        (PRIORITY[path.extname(prev).toLowerCase()] ?? 9)
    ) {
      available.set(key, f);
    }
  }
  await mkdir(OUT_DIR, { recursive: true });

  // 命令行追加的曲目只有歌名，源文件按同名任意格式自动挑选
  const wanted: PlaylistEntry[] = [
    ...PLAYLIST,
    ...process.argv.slice(2).map((arg) => ({ name: stem(arg), file: '' })),
  ];
  const playlist: Track[] = [];
  const seen = new Set<string>();
  const resolved: { entry: PlaylistEntry; srcFile: string; id: string; outFile: string }[] = [];

  timer.step('解析歌单');
  // 先解析出本次实际要转码的曲目，才能准确报出目录总量与剩余数
  for (const entry of wanted) {
    const srcFile = entry.file
      ? availableByFile.get(norm(entry.file))
      : available.get(norm(entry.name));
    if (!srcFile) {
      console.warn(`找不到源文件，已跳过：${entry.file || entry.name}`);
      continue;
    }
    const id = entry.id ?? slugify(entry.name);
    if (!ASCII_ID.test(id)) {
      console.error(`歌单 id 只能用小写英文/数字/连字符：${entry.name} → ${id}`);
      process.exit(1);
    }
    if (seen.has(id)) continue;
    seen.add(id);
    resolved.push({ entry, srcFile, id, outFile: `${id}.${EXT}` });
  }

  if (resolved.length === 0) {
    throw new Error('未匹配到任何曲目，请检查 AUDIO_DIR 和歌单。已保留原有音频和清单。');
  }

  timer.step('转码与探测');
  const audioDir = path.resolve(SRC_DIR);
  const startedAt = progressStart('audio', audioDir, resolved.length, '首');
  let done = 0;
  let audioBytes = 0;
  await runPool(resolved, async ({ entry, srcFile, id, outFile }, index) => {
    const { artist, title } = parseTitle(entry.name);
    await transcode(srcFile, outFile);
    const { size } = await stat(path.join(OUT_DIR, outFile));
    audioBytes += size;
    // 按原歌单顺序写入 manifest，不因并发完成顺序打乱播放器曲目顺序
    playlist[index] = {
      id,
      title,
      artist: entry.artist ?? artist,
      src: `audio/${outFile}`,
      duration: await probe(srcFile),
      size,
      source: srcFile,
    };
    progressItem('audio', audioDir, `${srcFile} → ${outFile}`, ++done, resolved.length, '首');
  });
  progressDone('audio', audioDir, resolved.length, '首', startedAt, audioBytes);

  timer.step('清理旧产物');
  // 清理不在本次歌单里的旧产物（改 id 或删歌后不留孤儿 m4a）
  const keep = new Set(playlist.map((t) => `${t.id}.${EXT}`));
  for (const f of await readdir(OUT_DIR)) {
    if (f.endsWith(`.${EXT}`) && !keep.has(f)) {
      await rm(path.join(OUT_DIR, f), { force: true });
      console.log(`清理旧产物：public/audio/${f}`);
    }
  }

  timer.step('写入 manifest');
  await writeFile(
    MANIFEST,
    `${JSON.stringify({ generatedAt: new Date().toISOString(), bitrate: BITRATE, tracks: playlist }, null, 2)}\n`,
    'utf8',
  );

  console.log(`\n${playlist.length} 首，共 ${formatSize(audioBytes)} → public/audio/`);
  timer.finish('audio');
}

main().catch((err) => {
  const e = err as { stderr?: string };
  console.error(e.stderr?.toString?.() ?? err);
  process.exit(1);
});
