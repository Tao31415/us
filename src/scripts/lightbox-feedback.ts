import type PhotoSwipe from 'photoswipe';

function action(label: string, run: () => void, signal?: AbortSignal) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', run, { signal });
  return button;
}

// 错误图层会取代缩放容器的内容。沿用已有预览，把重试按钮放在容器外，
// 避免按钮跟着照片缩放，或相邻照片加载失败时抢占当前照片的操作。
export function registerPhotoRetry(viewer: PhotoSwipe) {
  const retries = new Map<number, number>();
  viewer.addFilter('isKeepingPlaceholder', (keep, content) => keep || content.isError());
  viewer.addFilter(
    'contentErrorElement',
    (message, content) => content.placeholder?.element ?? message,
  );
  // PhotoSwipe 重新激活失败的照片时默认又发一次请求。统一由按钮显式重试。
  viewer.on('contentLoad', (event) => {
    if (event.content.isError()) event.preventDefault();
  });
  viewer.addFilter('itemData', (data, index) => {
    const attempt = retries.get(index);
    if (!attempt || !data.src) return data;
    const url = new URL(data.src, location.href);
    url.searchParams.set('photo-retry', String(attempt));
    return { ...data, src: url.href };
  });
  const panel = document.createElement('div');
  panel.className = 'lightbox-notice';
  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  panel.append(
    message,
    action('重新加载这张照片', () => {
      if (viewer.isDestroying || !viewer.currSlide?.content.isError()) return;
      const index = viewer.currIndex;
      retries.set(index, (retries.get(index) ?? 0) + 1);
      viewer.element?.focus({ preventScroll: true });
      viewer.refreshSlideContent(index);
    }),
  );
  function update() {
    if (viewer.isDestroying || !viewer.opener.isOpen || !viewer.currSlide?.content.isError()) {
      panel.remove();
    } else if (!panel.isConnected) {
      viewer.element?.append(panel);
      message.textContent = '大图加载失败';
    }
  }
  viewer.on('openingAnimationEnd', update);
  viewer.on('change', update);
  viewer.on('loadComplete', update);
  viewer.on('close', update);
}

// 模块通常已在缓存中。Esc 从点击时起生效，只有明显的等待才显示提示。
export function showOpening(signal: AbortSignal, cancel: () => void) {
  const panel = document.createElement('div');
  panel.className = 'lightbox-notice';
  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  const button = action('取消打开', cancel, signal);
  panel.append(message, button);
  const timer = window.setTimeout(() => {
    document.body.append(panel);
    message.textContent = '正在打开照片…';
  }, 300);
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      cancel();
    },
    { capture: true, signal },
  );
  signal.addEventListener('abort', () => {
    window.clearTimeout(timer);
    panel.remove();
  });
  return (retry: () => void) => {
    window.clearTimeout(timer);
    const close = action('×', cancel, signal);
    close.setAttribute('aria-label', '关闭提示');
    button.replaceWith(action('重试打开', retry, signal), close);
    if (!panel.isConnected) document.body.append(panel);
    message.textContent = '照片查看器加载失败';
  };
}
