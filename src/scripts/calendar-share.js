export function shareAddress(date, photo) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('date', date);
  if (photo) url.searchParams.set('photo', photo);
  return url;
}

// 复制和降级输入框都要留在 PhotoSwipe 的焦点范围内。
export function registerPhotoShare(viewer) {
  const panel = document.createElement('div');
  panel.className = 'calendar-share';
  panel.hidden = true;
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const input = document.createElement('input');
  input.readOnly = true;
  input.setAttribute('aria-label', '单张照片链接');
  panel.append(status, input);
  viewer.element.append(panel);
  let timer;
  let generation = 0;
  function reset() {
    generation++;
    clearTimeout(timer);
    panel.hidden = true;
  }
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    reset();
    viewer.element.querySelector('.pswp__button--copy-photo')?.focus();
  });
  viewer.on('change', reset);
  viewer.on('close', reset);
  viewer.ui.registerElement({
    name: 'copy-photo',
    title: '复制单张照片链接',
    ariaLabel: '复制单张照片链接',
    order: 10,
    isButton: true,
    html: '分享',
    async onClick() {
      reset();
      const id = generation;
      const photo = viewer.currSlide.data.element.dataset.photoId;
      const url = shareAddress(new URLSearchParams(location.search).get('date'), photo);
      try {
        await navigator.clipboard.writeText(url.href);
        if (id !== generation) return;
        panel.hidden = false;
        input.hidden = true;
        status.textContent = '已复制单张链接';
        timer = setTimeout(reset, 3500);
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
}
