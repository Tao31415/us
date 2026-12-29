import { requestedCover } from './album-history.ts';
import { loadSlide } from './photo-preview.ts';
import { getAlbumCover, getAlbumOrder, setAlbumCover } from './seed-order.ts';

/** 按全局种子确定的顺序重排轮播/网格/看图库，并以全局封面 id 作为首图 */
export function shuffleAlbumGallery() {
  const gallery = document.querySelector<HTMLElement>('#album-gallery');
  const media = gallery?.querySelector('.detail__hero-media');
  const grid = gallery?.querySelector('.detail__gallery');
  if (!gallery || !media || !grid || gallery.dataset.ordered) return;

  const slides = [...media.querySelectorAll<HTMLElement>('.detail__hero-slide')];
  if (!slides.length) return;
  // 用 data-photo 配对，重复调用时也能保持轮播与看图库一一对应
  const links = new Map<string, HTMLAnchorElement>();
  for (const link of grid.querySelectorAll<HTMLAnchorElement>('a[data-pswp]')) {
    if (link.dataset.photo) links.set(link.dataset.photo, link);
  }
  const items = new Map<
    string,
    { slide: HTMLElement; item: HTMLElement; link: HTMLAnchorElement }
  >();
  const landscape = new Set<string>();
  for (const slide of slides) {
    const file = slide.dataset.photo;
    if (!file || items.has(file)) return;
    const link = links.get(file);
    if (!link?.parentElement) return;
    items.set(file, { slide, item: link.parentElement, link });
    if (Number(slide.dataset.aspect) > 1) landscape.add(file);
  }
  gallery.dataset.ordered = '1';

  const slug = gallery.dataset.slug ?? '';
  const photoFiles = [...items.keys()];
  const wanted = requestedCover();
  const cover =
    (wanted && photoFiles.includes(wanted) ? wanted : undefined) ??
    getAlbumCover(slug, photoFiles, landscape);
  setAlbumCover(slug, cover);
  const order = getAlbumOrder(slug, photoFiles);
  const initial = items.get(cover)?.slide ?? slides[0];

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
    const entry = items.get(file);
    if (!entry) continue;
    const { slide, item, link } = entry;
    item.hidden = file === cover;
    const description = link.querySelector('img')?.alt || link.dataset.caption;
    const label = [title, description, `第 ${position + 1} 张，共 ${order.length} 张`]
      .filter(Boolean)
      .join('，');
    link.setAttribute('aria-label', label);
    slide.dataset.label = label;
    media.appendChild(slide);
    grid.appendChild(item);
  }
}
