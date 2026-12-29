import { initPhotoPreviews } from './photo-preview.js';

const escapeHtml = (value = '') =>
  String(value).replace(
    /[&<>"']/g,
    (ch) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[ch],
  );

const pad = (n) => String(n).padStart(2, '0');

let teardown = null;

export function initCalendarDialog() {
  // 每次视图切换 body 都会整体替换，监听器挂在 document 上必须自己清理，否则会越积越多
  teardownCalendarDialog();

  const calendarDialog = document.getElementById('calendar-dialog');
  const dayDialog = document.getElementById('day-dialog');
  const dayBackdrop = document.getElementById('day-backdrop');
  const dayPhotos = document.getElementById('day-photos');
  const dayMeta = document.getElementById('day-dialog-meta');
  const dataEl = document.getElementById('calendar-data');
  const body = document.querySelector('.calendar-body');
  if (!calendarDialog || !dayDialog || !dayBackdrop || !dayPhotos || !dayMeta || !dataEl || !body)
    return;

  let days;
  let stopPreviews;
  let year = Number(body.dataset.year);
  let month = Number(body.dataset.month);

  const title = document.getElementById('calendar-month-title');
  const grid = document.getElementById('calendar-days');

  function renderMonth() {
    body.dataset.year = String(year);
    body.dataset.month = String(month);
    if (title) title.innerHTML = `${year}<span>/ ${pad(month)}</span>`;
    if (!grid) return;

    const first = new Date(Date.UTC(year, month - 1, 1));
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const offset = (first.getUTCDay() + 6) % 7;
    const cells = [
      ...Array.from(
        { length: offset },
        () => '<span class="calendar-day calendar-day--empty" aria-hidden="true"></span>',
      ),
      ...Array.from({ length: daysInMonth }, (_, i) => {
        const day = i + 1;
        const iso = `${year}-${pad(month)}-${pad(day)}`;
        const has = days.has(iso);
        return `<button class="calendar-day${has ? ' calendar-day--has' : ''}" type="button" data-date="${iso}" aria-label="${iso}，${has ? '有照片' : '无照片'}">${day}${has ? '<span class="calendar-day-dot" aria-hidden="true"></span>' : ''}</button>`;
      }),
    ];
    grid.innerHTML = cells.join('');
  }

  function openDayDialog() {
    dayBackdrop.hidden = false;
    dayDialog.show();
    dayDialog.scrollTop = 0;
  }

  function closeDayDialog() {
    stopPreviews?.();
    dayDialog.close();
    dayBackdrop.hidden = true;
  }

  const onClick = (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    if (el.closest('[data-month-prev]')) {
      month -= 1;
      if (month < 1) {
        month = 12;
        year -= 1;
      }
      renderMonth();
      return;
    }
    if (el.closest('[data-month-next]')) {
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
      renderMonth();
      return;
    }
    if (el.closest('[data-open-calendar]')) {
      event.preventDefault();
      closeDayDialog();
      calendarDialog.showModal();
      return;
    }
    if (el.closest('[data-calendar-open]')) {
      event.preventDefault();
      days ??= new Map(JSON.parse(dataEl.textContent || '[]').map((entry) => [entry.date, entry]));
      calendarDialog.showModal();
      return;
    }
    if (el.closest('[data-close-dialog]')) {
      const dialog = el.closest('dialog');
      if (dialog === dayDialog) closeDayDialog();
      else dialog?.close();
      return;
    }
    if (el === dayBackdrop) {
      closeDayDialog();
      return;
    }

    const dateBtn = el.closest('[data-date]');
    if (dateBtn) {
      const date = dateBtn.getAttribute('data-date');
      const day = days.get(date);
      calendarDialog.close();
      renderDay(day ?? { date, photos: [] });
      openDayDialog();
    }
  };

  const onKeydown = (event) => {
    if (event.key === 'Escape' && dayDialog.open && !window.pswp) {
      closeDayDialog();
    }
  };

  const onDialogClick = (event) => {
    if (event.target === calendarDialog) calendarDialog.close();
  };

  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKeydown);
  calendarDialog.addEventListener('click', onDialogClick);

  teardown = () => {
    stopPreviews?.();
    document.removeEventListener('click', onClick);
    document.removeEventListener('keydown', onKeydown);
    calendarDialog.removeEventListener('click', onDialogClick);
  };

  function renderDay(day) {
    stopPreviews?.();
    const photos = day.photos ?? [];
    dayMeta.innerHTML = `<span>${escapeHtml(day.date)}</span> — ${photos.length} 张照片`;
    if (photos.length === 0) {
      dayPhotos.innerHTML = '<p class="day-empty">这一天没有照片</p>';
      return;
    }
    dayPhotos.innerHTML = photos
      .map(
        (photo, index) => `
        <figure class="day-photo">
          <a
            href="${escapeHtml(photo.large)}"
            aria-label="${escapeHtml(photo.alt || photo.caption || day.date)}，第 ${index + 1} 张，共 ${photos.length} 张"
            data-pswp
            data-pswp-width="${photo.width}"
            data-pswp-height="${photo.height}"
            data-caption="${escapeHtml(photo.caption)}"
          >
            <img
              data-src="${escapeHtml(photo.thumb)}"
              data-srcset="${escapeHtml(photo.srcset)}"
              sizes="auto, (max-width: 900px) 100vw, 50vw"
              width="${photo.thumbWidth}"
              height="${photo.thumbHeight}"
              loading="lazy"
              decoding="async"
              alt="${escapeHtml(photo.alt)}"
              data-preview="${escapeHtml(photo.placeholder)}"
            >
          </a>
          ${photo.caption ? `<figcaption>${escapeHtml(photo.caption)}</figcaption>` : ''}
        </figure>
      `,
      )
      .join('');
    stopPreviews = initPhotoPreviews(dayPhotos);
  }
}

export function teardownCalendarDialog() {
  teardown?.();
  teardown = null;
}
