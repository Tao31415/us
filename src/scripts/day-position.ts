// 仅在当前页面会话中记住照片标识，不持有已关闭弹窗的 DOM。
const bookmarks = new Map<string, string>();

export function trackDayPosition(
  dialog: HTMLDialogElement,
  grid: HTMLElement,
  date: string,
  onPosition: (index: number) => void,
) {
  const toolbar = dialog.querySelector('.day-toolbar');
  const links = [...grid.querySelectorAll<HTMLAnchorElement>('a[data-pswp]')];
  const key = (link: HTMLAnchorElement) => link.dataset.photoId || link.href;
  let index = links.findIndex((link) => key(link) === bookmarks.get(date));
  let frame: number | undefined;
  let preferredScroll: number | undefined;
  let width = window.innerWidth;
  let height = window.innerHeight;
  let suspended = false;
  const bounds = () => {
    const top = toolbar?.getBoundingClientRect().bottom ?? dialog.getBoundingClientRect().top;
    const bottom = dialog.getBoundingClientRect().bottom;
    return { top, bottom, center: (top + bottom) / 2 };
  };
  function select(i: number) {
    if (!links[i]) return;
    index = i;
    bookmarks.set(date, key(links[i]));
    onPosition(i);
  }
  function update() {
    frame = undefined;
    if (suspended || !links.length || !dialog.open) return;
    if (width !== window.innerWidth || height !== window.innerHeight) {
      resize();
      return;
    }
    if (preferredScroll != null && Math.abs(preferredScroll - dialog.scrollTop) < 1) return;
    preferredScroll = undefined;
    if (dialog.scrollTop <= 1) return select(0);
    if (dialog.scrollTop + dialog.clientHeight >= dialog.scrollHeight - 1)
      return select(links.length - 1);
    const { center } = bounds();
    // CSS 分栏的 DOM 顺序为先下后右。按屏幕中线取样，避免每帧扫描长列表。
    const rect = grid.getBoundingClientRect();
    const right = links[index]?.getBoundingClientRect().left > rect.left + rect.width / 2;
    for (const x of right ? [0.75, 0.25] : [0.25, 0.75]) {
      for (const y of [center, center + 12, center - 12]) {
        const hit = document
          .elementFromPoint(rect.left + rect.width * x, y)
          ?.closest<HTMLAnchorElement>('a[data-pswp]');
        if (hit && grid.contains(hit)) {
          if (links[index] !== hit) select(links.indexOf(hit));
          return;
        }
      }
    }
  }
  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    if (!suspended && dialog.open) restore(index, false);
  }
  function schedule() {
    if (frame == null) frame = requestAnimationFrame(update);
  }
  function restore(i: number, focus: boolean) {
    const link = links[i];
    if (!link) return;
    suspended = false;
    select(i);
    const { top, bottom, center } = bounds();
    const r = link.getBoundingClientRect();
    if (
      r.bottom <= top ||
      r.top >= bottom ||
      (r.height <= bottom - top && (r.top < top || r.bottom > bottom))
    ) {
      dialog.scrollBy({ top: r.top + r.height / 2 - center, behavior: 'instant' });
    }
    preferredScroll = dialog.scrollTop;
    if (focus) link.focus({ preventScroll: true });
  }
  if (index >= 0) restore(index, false);
  else select(0);
  window.addEventListener('resize', resize);
  dialog.addEventListener('scroll', schedule, { passive: true });
  return {
    current: () => index,
    viewing(i: number) {
      suspended = true;
      select(i);
    },
    returnToPhoto() {
      if (suspended) restore(index, true);
    },
    destroy() {
      window.removeEventListener('resize', resize);
      dialog.removeEventListener('scroll', schedule);
      if (frame != null) {
        cancelAnimationFrame(frame);
        update();
      }
    },
  };
}
