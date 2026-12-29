/**
 * 每次完整加载（刷新）生成一个随机种子；Astro 视图切换期间同一运行时保持种子不变，
 * 因此 hero、各相册的照片排列和封面都由同一个种子确定。
 */
const seed = crypto.getRandomValues(new Uint32Array(1))[0];
/** 全局维护每个相册的封面照片 id，首页卡片与详情页首图共用 */
const coverBySlug = new Map<string, string>();

function hashKey(key: string) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 由种子派生稳定排列：同一 key 在同一页面会话内始终得到同一顺序 */
export function seededOrder<T>(key: string, items: readonly T[]): T[] {
  const rand = mulberry32(seed ^ hashKey(key));
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 相册照片的全局顺序 */
export function getAlbumOrder(slug: string, photoFiles: readonly string[]) {
  return seededOrder(`album:${slug}`, photoFiles);
}

/** 相册封面 = 种子顺序中第一张横图；结果写入全局封面表 */
export function getAlbumCover(
  slug: string,
  photoFiles: readonly string[],
  landscape: ReadonlySet<string>,
) {
  const cached = coverBySlug.get(slug);
  if (cached && photoFiles.includes(cached)) return cached;
  const order = getAlbumOrder(slug, photoFiles);
  const cover = order.find((file) => landscape.has(file)) ?? order[0] ?? '';
  coverBySlug.set(slug, cover);
  return cover;
}

/** 更新全局封面 id：详情页轮播切到新大图时同步更新，返回首页即用这张 */
export function setAlbumCover(slug: string, file: string) {
  if (slug && file) coverBySlug.set(slug, file);
}
