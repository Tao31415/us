import type { Album } from '../src/lib/albums.ts';

// Use the working site's albums, including when importing an isolated fixture.
export async function readVideoConfig() {
  const { videos } = await Bun.file('src/data/site.json').json();
  if (!Array.isArray(videos)) throw Error('videos 须为数组');
  const albums: Album[] = videos.some((item) => item?.albumSlug !== undefined)
    ? (await Bun.file('src/data/albums.json').json()).albums
    : [];
  return { videos, albums };
}
