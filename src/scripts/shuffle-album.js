import { getAlbumCover, getAlbumOrder, setAlbumCover } from './seed-order.js';

/** 按全局种子确定的顺序重排轮播/网格/看图库，并以全局封面 id 作为首图 */
export function shuffleAlbumGallery() {
  const gallery = document.querySelector('#album-gallery');
  const media = gallery?.querySelector('.detail__hero-media');
  const grid = gallery?.querySelector('.detail__gallery');
  if (!gallery || !media || !grid || gallery.dataset.ordered) return;

  const slides = [...media.querySelectorAll('.detail__hero-slide')];
  if (slides.length < 2) return;
  // 用 data-photo 配对，重复调用时也能保持轮播与看图库一一对应
  const pswpByPhoto = new Map(
    [...gallery.querySelectorAll('a[data-pswp]')].map((link) => [link.dataset.photo, link]),
  );
  const pairs = slides.map((slide) => {
    const link = pswpByPhoto.get(slide.dataset.photo);
    const container = link?.parentElement?.classList.contains('detail__item')
      ? link.parentElement
      : link;
    return { slide, container };
  });
  if (pairs.some(({ container }) => !container)) return;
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

  for (const { slide } of pairs) {
    const active = slide === initial;
    slide.classList.toggle('is-active', active);
    slide.setAttribute('aria-hidden', active ? 'false' : 'true');
  }
  const captionEl = gallery.querySelector('[data-hero-caption]');
  if (captionEl) captionEl.textContent = initial.dataset.caption ?? '';
  // 静态 HTML 优先加载的是默认封面。换成随机封面后，先沿用卡片缩略图，再由高清图覆盖。
  for (const img of initial.querySelectorAll('img[data-large-src]')) {
    img.loading = 'eager';
    img.fetchPriority = 'high';
    if (initial.dataset.thumb && img.classList.contains('detail__hero-img')) {
      img.style.backgroundImage = `url("${initial.dataset.thumb}")`;
    }
    if (initial.dataset.large && img.getAttribute('src') !== initial.dataset.large) {
      img.src = initial.dataset.large;
    }
  }

  for (const file of order) {
    const i = indexByPhoto.get(file);
    if (i === undefined) continue;
    media.appendChild(pairs[i].slide);
    grid.appendChild(pairs[i].container);
  }
}
