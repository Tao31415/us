import { loadSlide } from './photo-preview.js';
import { getAlbumCover, getAlbumOrder, setAlbumCover } from './seed-order.js';

/** 按全局种子确定的顺序重排轮播/网格/看图库，并以全局封面 id 作为首图 */
export function shuffleAlbumGallery() {
  const gallery = document.querySelector('#album-gallery');
  const media = gallery?.querySelector('.detail__hero-media');
  const grid = gallery?.querySelector('.detail__gallery');
  if (!gallery || !media || !grid || gallery.dataset.ordered) return;

  const slides = [...media.querySelectorAll('.detail__hero-slide')];
  if (!slides.length) return;
  // 用 data-photo 配对，重复调用时也能保持轮播与看图库一一对应
  const items = new Map(
    [...grid.querySelectorAll('a[data-pswp]')].map((link) => [
      link.dataset.photo,
      link.parentElement,
    ]),
  );
  if (slides.some((slide) => !items.get(slide.dataset.photo))) return;
  gallery.dataset.ordered = '1';

  const slug = gallery.dataset.slug ?? '';
  const photoFiles = slides.map((s) => s.dataset.photo);
  const landscape = new Set(
    slides.filter((s) => Number(s.dataset.aspect) > 1).map((s) => s.dataset.photo),
  );
  const wanted = new URLSearchParams(location.search).get('photo');
  const cover =
    (wanted && photoFiles.includes(wanted) ? wanted : undefined) ??
    getAlbumCover(slug, photoFiles, landscape);
  setAlbumCover(slug, cover);
  const order = getAlbumOrder(slug, photoFiles);
  const indexByPhoto = new Map(photoFiles.map((file, i) => [file, i]));
  const initial = slides[indexByPhoto.get(cover) ?? 0];

  for (const slide of slides) {
    const active = slide === initial;
    slide.classList.toggle('is-active', active);
    slide.setAttribute('aria-hidden', active ? 'false' : 'true');
  }
  const captionEl = gallery.querySelector('[data-hero-caption]');
  if (captionEl) captionEl.textContent = initial.dataset.caption ?? '';
  // 共享封面转场抓取新页面前就沿用卡片缩略图，下层仍保留模糊占位图。
  if (wanted === cover && initial.dataset.thumb) {
    initial.style.setProperty('--cover-thumb', `url("${initial.dataset.thumb}")`);
  }
  loadSlide(initial);

  const title = gallery.querySelector('.detail__title')?.textContent.trim();
  for (const [position, file] of order.entries()) {
    const i = indexByPhoto.get(file);
    if (i === undefined) continue;
    const item = items.get(file);
    item.hidden = file === cover;
    const link = item.querySelector('a[data-pswp]');
    const description = link.querySelector('img')?.alt || link.dataset.caption;
    const label = [title, description, `第 ${position + 1} 张，共 ${order.length} 张`]
      .filter(Boolean)
      .join('，');
    link.setAttribute('aria-label', label);
    slides[i].dataset.label = label;
    media.appendChild(slides[i]);
    grid.appendChild(item);
  }
}
