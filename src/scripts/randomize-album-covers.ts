import type { AlbumCoverPhoto } from '../lib/albums';
import { isRecord, readDataList } from '../lib/client-data';
import { revealPhoto } from './photo-preview.ts';
import { getAlbumCover } from './seed-order.ts';

function isAlbumCoverPhoto(value: unknown): value is AlbumCoverPhoto {
  return (
    isRecord(value) &&
    typeof value.file === 'string' &&
    typeof value.src === 'string' &&
    typeof value.placeholder === 'string' &&
    typeof value.width === 'number' &&
    typeof value.height === 'number'
  );
}

/** 按全局封面 id 设置卡片封面（初始由种子顺序中第一张横图决定，详情轮播切换后会更新） */
export function randomizeAlbumCovers() {
  for (const card of document.querySelectorAll<HTMLAnchorElement>('.album-card[data-photos]')) {
    const photos = readDataList(card.dataset.photos, isAlbumCoverPhoto);
    if (!photos.length) continue;
    const slug = card.dataset.slug ?? '';
    const files = photos.map((p) => p.file);
    const byFile = new Map(photos.map((p) => [p.file, p]));
    const landscape = new Set(photos.filter((p) => p.width > p.height).map((p) => p.file));
    const coverFile = getAlbumCover(slug, files, landscape);
    const pick = byFile.get(coverFile);
    if (!pick) continue;
    const img = card.querySelector<HTMLImageElement>('.album-card-cover img');
    if (!img?.parentElement) continue;
    if (img.getAttribute('src') !== pick.src) img.src = pick.src;
    if (pick.width) img.width = pick.width;
    if (pick.height) img.height = pick.height;
    img.parentElement.style.backgroundImage = pick.placeholder ? `url("${pick.placeholder}")` : '';
    revealPhoto(img);
    const href = new URL(card.getAttribute('href') || location.href, location.origin);
    href.searchParams.set('photo', coverFile);
    card.href = href.pathname + href.search;
  }
}
