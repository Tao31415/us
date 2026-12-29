export function initScrollRow() {
  for (const row of document.querySelectorAll('[data-scroll-row]')) {
    if (row.dataset.dragBound) continue;
    row.dataset.dragBound = '1';

    let dragging = false;
    let moved = false;
    let startX = 0;
    let startLeft = 0;

    row.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'mouse' || event.button !== 0 || row.scrollWidth <= row.clientWidth)
        return;
      dragging = true;
      moved = false;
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
        if (moved) {
          event.preventDefault();
          event.stopPropagation();
          moved = false;
        }
      },
      true,
    );
  }
}
