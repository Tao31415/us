import type { DayPhoto } from '../lib/calendar-data';
import { photoSrcset } from '../lib/photo-srcset';
import { trackDayPosition } from './day-position.ts';
import { photoPreviewObserver } from './photo-preview.ts';

// PhotoSwipe 在打开时枚举整组链接。先给所有照片预留正确比例和可访问的入口，
// 再逐帧补齐图片与图注。这样双列平衡和直达末张的位置都不随批次变化。
function createEntry(photo: DayPhoto, date: string, index: number, total: number) {
  const figure = document.createElement('figure');
  figure.className = 'day-photo';
  const link = document.createElement('a');
  link.href = photo.large;
  // 图片交给灯箱加载，避免 Astro 在触摸或恢复焦点时再按页面预取。
  link.dataset.astroPrefetch = 'false';
  link.setAttribute(
    'aria-label',
    [photo.album, photo.alt || photo.caption, `第 ${index + 1} 张，共 ${total} 张`]
      .filter(Boolean)
      .join('，'),
  );
  link.dataset.photoId = photo.id;
  link.dataset.album = photo.album;
  link.dataset.date = date;
  if (photo.alt) link.dataset.alt = photo.alt;
  link.dataset.pswp = '';
  link.dataset.pswpWidth = String(photo.width);
  link.dataset.pswpHeight = String(photo.height);
  link.dataset.caption = photo.caption;
  link.style.aspectRatio = `${photo.thumbWidth} / ${photo.thumbHeight}`;
  figure.append(link);
  return { figure, link };
}

function renderImage({ figure, link }: ReturnType<typeof createEntry>, photo: DayPhoto) {
  const img = new Image(photo.thumbWidth, photo.thumbHeight);
  img.dataset.src = photo.thumb;
  img.dataset.srcset = photoSrcset('', photo) ?? '';
  img.sizes = 'auto, (max-width: 900px) 100vw, 50vw';
  img.style.aspectRatio = link.style.aspectRatio;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.alt = photo.alt || photo.caption;
  img.dataset.preview = photo.placeholder;
  link.append(img);
  if (photo.caption) {
    const caption = document.createElement('figcaption');
    caption.textContent = photo.caption;
    figure.append(caption);
  }
  return img;
}

export function mountDayGrid(
  dialog: HTMLDialogElement,
  grid: HTMLElement,
  date: string,
  items: readonly DayPhoto[],
  updateProgress: (index: number) => void,
  photoId?: string,
) {
  const entries = items.map((photo, i) => createEntry(photo, date, i, items.length));
  const figures = entries.map(({ figure }) => figure);
  grid.replaceChildren(...figures);
  const position = trackDayPosition(dialog, grid, date, updateProgress);
  const previews = photoPreviewObserver(dialog);
  const batchSize = 16;
  let frame: number | undefined;
  let offset = 0;
  function hydrate(i: number) {
    const entry = entries[i];
    if (!entry || entry.link.childElementCount) return;
    previews.observe(renderImage(entry, items[i]));
  }
  function batch() {
    const end = Math.min(offset + batchSize, figures.length);
    while (offset < end) hydrate(offset++);
    if (offset < figures.length) frame = requestAnimationFrame(batch);
  }
  hydrate(items.findIndex((photo) => photo.id === photoId));
  const current = position.current();
  // 先补齐恢复位置的邻图和双列首屏，避免远端列等整张清单渲染。
  for (let i = Math.max(0, current - 2); i < Math.min(current + 4, items.length); i++) hydrate(i);
  if (getComputedStyle(grid).columnCount === '2') {
    const rect = grid.getBoundingClientRect();
    const y =
      (dialog.querySelector('.day-toolbar')?.getBoundingClientRect().bottom ?? rect.top) + 25;
    for (const x of [0.25, 0.75]) {
      const first = document.elementFromPoint(rect.left + rect.width * x, y)?.closest('figure');
      if (!first) continue;
      const start = figures.indexOf(first);
      if (start >= 0) for (let i = start; i < Math.min(start + 5, items.length); i++) hydrate(i);
    }
  }
  batch();
  return {
    viewing: position.viewing,
    returnToPhoto: position.returnToPhoto,
    destroy() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      previews.disconnect();
      position.destroy();
      grid.dispatchEvent(new Event('gallery:clear'));
      grid.replaceChildren();
    },
  };
}
