import type PhotoSwipe from 'photoswipe';
import { albumPhotoAddress } from './album-history.ts';

export function shareAddress(date: string, photo?: string) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('date', date);
  if (photo) url.searchParams.set('photo', photo);
  return url;
}

// 复制和降级输入框都要留在 PhotoSwipe 的焦点范围内。
export function registerPhotoShare(viewer: PhotoSwipe, dismissInfo: () => void) {
  const { element, ui } = viewer;
  if (!element || !ui) return;
  const panel = document.createElement('div');
  panel.className = 'calendar-share';
  panel.hidden = true;
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const input = document.createElement('input');
  input.readOnly = true;
  input.setAttribute('aria-label', '单张照片链接');
  panel.append(status, input);
  element.append(panel);
  let timer: number | undefined;
  let generation = 0;
  function reset() {
    generation++;
    window.clearTimeout(timer);
    panel.hidden = true;
  }
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    reset();
    element.querySelector<HTMLButtonElement>('.pswp__button--copy-photo')?.focus();
  });
  viewer.on('change', reset);
  viewer.on('close', reset);
  ui.registerElement({
    name: 'copy-photo',
    title: '复制单张照片链接',
    ariaLabel: '复制单张照片链接',
    order: 11,
    isButton: true,
    html: '分享',
    async onClick() {
      dismissInfo();
      reset();
      const id = generation;
      const data = viewer.currSlide?.data.element?.dataset;
      const url = data?.photo
        ? albumPhotoAddress(data.photo)
        : data?.photoId && data.date
          ? shareAddress(data.date, data.photoId)
          : undefined;
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url.href);
        if (id !== generation) return;
        panel.hidden = false;
        input.hidden = true;
        status.textContent = '已复制单张链接';
        timer = window.setTimeout(reset, 3500);
      } catch {
        if (id !== generation) return;
        panel.hidden = false;
        input.hidden = false;
        status.textContent = '请复制下方链接';
        input.value = url.href;
        input.focus();
        input.select();
      }
    },
  });
  return reset;
}
