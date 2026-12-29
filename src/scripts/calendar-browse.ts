import type { CalendarEntry } from '../lib/calendar-data';

// 时间线只使用每个拍摄日的封面和统计信息。
export function buildTimeline(list: HTMLElement, entries: readonly CalendarEntry[]) {
  const nodes = document.createDocumentFragment();
  let month: string | undefined;
  let group: HTMLElement | undefined;
  for (const row of entries) {
    const key = row.date.slice(0, 7);
    if (!group || key !== month) {
      month = key;
      group = document.createElement('section');
      const title = document.createElement('h3');
      title.textContent = `${key.replace('-', ' 年 ')} 月`;
      group.append(title);
      nodes.append(group);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.date = row.date;
    const image = new Image();
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.src = row.thumb;
    const label = document.createElement('span');
    label.textContent = row.album;
    const time = document.createElement('time');
    time.dateTime = row.date;
    time.textContent = `${row.date.slice(-2)} 日`;
    const count = document.createElement('small');
    count.textContent = `${row.count} 张`;
    button.append(image, time, label, count);
    group.append(button);
  }
  list.replaceChildren(nodes);
}

// 保留浏览器边缘返回、纵向滚动与双指缩放。真正的水平手势才消费 touchend。
export function enableCalendarSwipe(
  surface: HTMLElement,
  step: (direction: 1 | -1) => void,
  signal: AbortSignal,
) {
  let start: { x: number; y: number } | undefined;
  const passive = { signal, passive: true };
  surface.addEventListener(
    'touchstart',
    (event) => {
      const touch = event.touches[0];
      start = undefined;
      if (
        window.pswp ||
        event.touches.length !== 1 ||
        (window.visualViewport?.scale ?? 1) > 1 ||
        touch.clientX < 22 ||
        touch.clientX > window.innerWidth - 22
      )
        return;
      start = { x: touch.clientX, y: touch.clientY };
    },
    passive,
  );
  surface.addEventListener(
    'touchmove',
    (event) => {
      if (
        event.touches.length !== 1 ||
        (start && Math.abs(event.touches[0].clientY - start.y) > 36)
      )
        start = undefined;
    },
    passive,
  );
  surface.addEventListener(
    'touchcancel',
    () => {
      start = undefined;
    },
    passive,
  );
  surface.addEventListener(
    'touchend',
    (event) => {
      const first = start;
      start = undefined;
      if (
        !first ||
        event.touches.length ||
        window.pswp ||
        event.defaultPrevented ||
        !event.changedTouches.length
      )
        return;
      const touch = event.changedTouches[0];
      const dx = touch.clientX - first.x;
      const dy = touch.clientY - first.y;
      if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 2) return;
      if (event.cancelable) event.preventDefault();
      step(dx < 0 ? 1 : -1);
    },
    { signal, passive: false },
  );
}
