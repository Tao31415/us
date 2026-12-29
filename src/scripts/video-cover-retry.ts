import { revealPhoto } from './photo-preview.ts';

function retryAddress(raw: string, count: number) {
  const url = new URL(raw, location.href);
  url.searchParams.set('cover-retry', String(count));
  return url.href;
}

export function initVideoCoverRetry(root: ParentNode = document) {
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-video-cover-retry]')) {
    if (button.dataset.bound) continue;
    const img = button
      .closest('.video-card')
      ?.querySelector<HTMLImageElement>('img[data-video-cover]');
    if (!img) continue;
    button.dataset.bound = '1';
    const ready = () => {
      button.hidden = true;
      button.disabled = false;
      button.textContent = '重新加载封面';
    };
    const failed = () => {
      button.hidden = false;
      button.disabled = false;
      button.textContent = '重新加载封面';
    };
    img.addEventListener('error', failed);
    button.addEventListener('click', () => {
      const raw = img.currentSrc || img.src || img.dataset.src;
      if (!raw) return failed();
      const count = Number(button.dataset.retries || 0) + 1;
      button.dataset.retries = String(count);
      button.hidden = true;
      button.disabled = true;
      button.textContent = '正在加载…';
      img.removeAttribute('srcset');
      img.addEventListener('load', ready, { once: true });
      img.addEventListener('error', failed, { once: true });
      revealPhoto(img);
      img.src = retryAddress(raw, count);
    });
  }
}
