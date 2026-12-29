import { revealPhoto } from './photo-preview.js';
import { getAlbumCover } from './seed-order.js';

/** 按全局封面 id 设置卡片封面（初始由种子顺序中第一张横图决定，详情轮播切换后会更新） */
export function randomizeAlbumCovers() {
  for (const card of document.querySelectorAll('.album-card[data-photos]')) {
    let photos = [];
    try {
      photos = JSON.parse(card.getAttribute('data-photos') || '[]');
    } catch {
      continue;
    }
    const slug = card.dataset.slug ?? '';
    const files = photos.map((p) => p.file);
    const byFile = new Map(photos.map((p) => [p.file, p]));
    const landscape = new Set(photos.filter((p) => p.width > p.height).map((p) => p.file));
    const coverFile = getAlbumCover(slug, files, landscape);
    const pick = byFile.get(coverFile);
    if (!pick) continue;
    const img = card.querySelector('.album-card-cover img');
    if (!img) continue;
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
