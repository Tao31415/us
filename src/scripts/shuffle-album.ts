import { requestedCover } from './album-history.ts';
import { loadSlide } from './photo-preview.ts';
import { getAlbumCover, getAlbumOrder, setAlbumCover } from './seed-order.ts';

/** 按全局种子确定的顺序重排网格/看图库，并记录 hero 的当前封面。 */
export function shuffleAlbumGallery() {
  const gallery = document.querySelector<HTMLElement>('#album-gallery');
  const media = gallery?.querySelector('.detail__hero-media');
  const grid = gallery?.querySelector('.detail__gallery');
  if (!gallery || !media || !grid || gallery.dataset.ordered) return;

  // 保留旧清单/测试夹具的行为。正式页面的链接带有 PhotoSwipe 尺寸，
  // 只有这类页面才使用有限 hero 节点池。
  const legacySlides = [...media.querySelectorAll<HTMLElement>('.detail__hero-slide')];
  if (!grid.querySelector('a[data-pswp-width]')) {
    const links = new Map<string, HTMLAnchorElement>();
    for (const link of grid.querySelectorAll<HTMLAnchorElement>('a[data-pswp]')) {
      if (link.dataset.photo) links.set(link.dataset.photo, link);
    }
    const items = new Map<
      string,
      { slide: HTMLElement; item: HTMLElement; link: HTMLAnchorElement }
    >();
    const landscape = new Set<string>();
    for (const slide of legacySlides) {
      const file = slide.dataset.photo;
      if (!file || items.has(file)) return;
      const link = links.get(file);
      if (!link?.parentElement) return;
      items.set(file, { slide, item: link.parentElement, link });
      if (Number(slide.dataset.aspect) > 1) landscape.add(file);
    }
    if (items.size !== links.size || items.size !== legacySlides.length) return;
    gallery.dataset.ordered = '1';
    const slug = gallery.dataset.slug ?? '';
    const photoFiles = [...items.keys()];
    const wanted = requestedCover();
    const cover =
      (wanted && photoFiles.includes(wanted) ? wanted : undefined) ??
      getAlbumCover(slug, photoFiles, landscape);
    setAlbumCover(slug, cover);
    const order = getAlbumOrder(slug, photoFiles);
    const initial = items.get(cover)?.slide ?? legacySlides[0];
    for (const slide of legacySlides) {
      const active = slide === initial;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', active ? 'false' : 'true');
    }
    const captionEl = gallery.querySelector('[data-hero-caption]');
    if (captionEl) captionEl.textContent = initial.dataset.caption ?? '';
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
    return;
  }

  // 用 data-photo 配对，重复调用时也能保持网格与灯箱一一对应。
  const links = new Map<string, HTMLAnchorElement>();
  for (const link of grid.querySelectorAll<HTMLAnchorElement>('a[data-pswp]')) {
    if (link.dataset.photo) links.set(link.dataset.photo, link);
  }
  const items = new Map<string, { item: HTMLElement; link: HTMLAnchorElement }>();
  const landscape = new Set<string>();
  for (const [file, link] of links) {
    if (!link?.parentElement) continue;
    items.set(file, { item: link.parentElement, link });
    if (Number(link.dataset.pswpWidth) > Number(link.dataset.pswpHeight)) landscape.add(file);
  }
  if (!items.size) return;
  gallery.dataset.ordered = '1';

  const slug = gallery.dataset.slug ?? '';
  const photoFiles = [...items.keys()];
  const wanted = requestedCover();
  const cover =
    (wanted && photoFiles.includes(wanted) ? wanted : undefined) ??
    getAlbumCover(slug, photoFiles, landscape);
  setAlbumCover(slug, cover);
  const order = getAlbumOrder(slug, photoFiles);
  gallery.dataset.heroCover = cover;
  gallery.dataset.heroRequested = String(wanted === cover);

  const title = gallery.querySelector('.detail__title')?.textContent.trim();
  for (const [position, file] of order.entries()) {
    const entry = items.get(file);
    if (!entry) continue;
    const { item, link } = entry;
    item.hidden = file === cover;
    const description = link.querySelector('img')?.alt || link.dataset.caption;
    const label = [title, description, `第 ${position + 1} 张，共 ${order.length} 张`]
      .filter(Boolean)
      .join('，');
    link.setAttribute('aria-label', label);
    grid.appendChild(item);
  }
}
