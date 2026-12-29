export function initFilter() {
  for (const list of document.querySelectorAll<HTMLElement>('[data-filter-target]')) {
    if (list.dataset.bound) continue;
    list.dataset.bound = '1';
    const target = document.getElementById(list.dataset.filterTarget ?? '');
    if (!target) continue;

    list.addEventListener('click', (event) => {
      const button =
        event.target instanceof Element
          ? event.target.closest<HTMLButtonElement>('.filter-btn')
          : null;
      if (!button) return;
      const tag = button.dataset.filter ?? '';
      list.querySelectorAll('.filter-btn').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn === button));
      });
      target.querySelectorAll<HTMLElement>('[data-tags]').forEach((card) => {
        const tags = (card.dataset.tags ?? '').split(',').filter(Boolean);
        card.hidden = Boolean(tag) && !tags.includes(tag);
      });
    });
  }
}
