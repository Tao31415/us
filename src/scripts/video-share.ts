function absoluteAddress(value: string) {
  return new URL(value, location.origin).href;
}

export function initVideoShare(root: ParentNode = document) {
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-video-share]')) {
    if (button.dataset.bound) continue;
    button.dataset.bound = '1';
    const body = button.closest('.video-card-body');
    const input = body?.querySelector<HTMLInputElement>('[data-video-share-input]');
    const status = body?.querySelector('[data-video-share-status]');
    let timer: number | undefined;
    let generation = 0;
    const reset = () => {
      generation++;
      window.clearTimeout(timer);
      if (input) input.hidden = true;
      if (status) status.textContent = '';
    };
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const raw = button.dataset.videoShareUrl;
      if (!raw) return;
      reset();
      const id = generation;
      const url = absoluteAddress(raw);
      try {
        await navigator.clipboard.writeText(url);
        if (id !== generation) return;
        if (status) status.textContent = '已复制影像链接';
        timer = window.setTimeout(reset, 3500);
      } catch {
        if (id !== generation || !input) return;
        input.hidden = false;
        input.value = url;
        if (status) status.textContent = '请复制下方链接';
        input.focus();
        input.select();
      }
    });
  }
}
