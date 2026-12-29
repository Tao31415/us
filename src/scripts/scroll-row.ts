export function initScrollRow() {
  for (const row of document.querySelectorAll<HTMLElement>('[data-scroll-row]')) {
    if (row.dataset.dragBound) continue;
    row.dataset.dragBound = '1';

    let dragging = false;
    let moved = false;
    let startX = 0;
    let startLeft = 0;

    row.addEventListener('pointerdown', (event) => {
      // 在行外松手时，上一轮拖动的 click 不会经过这里。任何新的按下都要重置。
      moved = false;
      if (event.pointerType !== 'mouse' || event.button !== 0 || row.scrollWidth <= row.clientWidth)
        return;
      dragging = true;
      startX = event.clientX;
      startLeft = row.scrollLeft;
      row.classList.add('is-dragging');
    });

    row.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      const delta = event.clientX - startX;
      if (Math.abs(delta) > 4) moved = true;
      row.scrollLeft = startLeft - delta;
    });

    const stop = () => {
      dragging = false;
      row.classList.remove('is-dragging');
    };
    row.addEventListener('pointerup', stop);
    row.addEventListener('pointercancel', stop);
    row.addEventListener('pointerleave', stop);

    row.addEventListener(
      'click',
      (event) => {
        // 键盘和辅助技术触发的点击没有对应的 pointerdown。
        if (!moved || event.detail === 0) return;
        moved = false;
        event.preventDefault();
        event.stopPropagation();
      },
      true,
    );
  }
}
