import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Album } from '../src/lib/albums.ts';

const textFields = ['title', 'description', 'no', 'date'] as const;
export type AlbumMetadata = Partial<Pick<Album, (typeof textFields)[number] | 'tags'>>;

/** 只返回允许覆盖的非空字段，避免把源文件中的路径、照片列表或未知属性写进站点。 */
function parseAlbumMetadata(value: unknown, label: string): AlbumMetadata {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    console.warn(`[albums] ${label} 需要 JSON 对象，已忽略`);
    return {};
  }
  const input = value as Record<string, unknown>;
  const fields: AlbumMetadata = {};
  const invalid: string[] = [];
  for (const key of textFields) {
    const text = input[key];
    if (text == null) continue;
    if (typeof text !== 'string') invalid.push(key);
    else if (text.trim()) fields[key] = text.trim();
  }
  const tags = input.tags;
  if (tags != null) {
    if (Array.isArray(tags) && tags.every((tag) => typeof tag === 'string')) {
      const cleaned = tags.map((tag) => tag.trim()).filter(Boolean);
      if (cleaned.length) fields.tags = cleaned;
    } else {
      invalid.push('tags');
    }
  }
  if (invalid.length) console.warn(`[albums] ${label} 忽略类型错误的字段 ${invalid.join('、')}`);
  return fields;
}

export async function readAlbumMetadata(photosDir: string, slug: string): Promise<AlbumMetadata> {
  const label = `photos/${slug}/index.json`;
  const file = join(photosDir, slug, 'index.json');
  try {
    if (!(await lstat(file)).isFile()) {
      console.warn(`[albums] ${label} 不是普通文件，已忽略`);
      return {};
    }
    const text = await readFile(file, 'utf8');
    return parseAlbumMetadata(JSON.parse(text.replace(/^\uFEFF/, '')), label);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      // JSON.parse 的错误可能包含文案片段，日志只给出相对路径和原因。
      const reason = err instanceof SyntaxError ? 'JSON 格式错误' : '读取失败';
      console.warn(`[albums] ${label} ${reason}，已忽略`);
    }
    return {};
  }
}

export function mergeAlbumMetadata<T extends AlbumMetadata>(base: T, fields: AlbumMetadata) {
  const changed = (Object.keys(fields) as (keyof AlbumMetadata)[]).filter(
    (key) => JSON.stringify(fields[key]) !== JSON.stringify(base[key]),
  );
  return { album: { ...base, ...fields }, changed };
}
