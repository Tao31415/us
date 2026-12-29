import { isCalendarDate, monthGrid, moveCalendarDate, shiftMonth } from '../lib/calendar';
import type { CalendarEntry, DayPhoto } from '../lib/calendar-data';
import { isRecord } from '../lib/client-data';
import { buildTimeline, enableCalendarSwipe } from './calendar-browse.ts';
import { type CalendarState, calendarHistory } from './calendar-history.ts';
import { shareAddress } from './calendar-share.ts';
import { mountDayGrid } from './day-grid.ts';
import { cancelDayViewer, restoreDayViewer, waitForLightbox } from './lightbox.ts';

let teardown: (() => void) | null = null;

function isCalendarEntry(row: unknown): row is CalendarEntry {
  return (
    isRecord(row) &&
    (row.date === 'undated' || isCalendarDate(row.date)) &&
    typeof row.count === 'number' &&
    Number.isSafeInteger(row.count) &&
    row.count > 0 &&
    typeof row.thumb === 'string' &&
    typeof row.album === 'string' &&
    typeof row.url === 'string'
  );
}

function isDayPhoto(row: unknown): row is DayPhoto {
  if (!isRecord(row)) return false;
  const text = ['id', 'album', 'href', 'alt', 'caption', 'thumb', 'large', 'placeholder'];
  const dimensions = [row.width, row.height, row.thumbWidth, row.thumbHeight];
  return (
    text.every((key) => typeof row[key] === 'string') &&
    dimensions.every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0)
  );
}

function calendarElements() {
  const trigger = document.querySelector<HTMLElement>('[data-calendar-open]');
  const calendar = document.querySelector<HTMLDialogElement>('#calendar-dialog');
  const dialog = document.querySelector<HTMLDialogElement>('#day-dialog');
  const backdrop = document.getElementById('day-backdrop');
  const photos = document.getElementById('day-photos');
  if (!trigger || !calendar || !dialog || !backdrop || !photos) return;

  const grid = document.getElementById('calendar-days');
  const timeline = calendar.querySelector<HTMLElement>('.calendar-timeline');
  const monthPanel = calendar.querySelector<HTMLElement>('.calendar-body');
  const undated = calendar.querySelector<HTMLButtonElement>('[data-undated]');
  const latest = calendar.querySelector<HTMLButtonElement>('[data-latest-day]');
  const picker = calendar.querySelector<HTMLSelectElement>('[data-month-picker]');
  const title = document.getElementById('calendar-month-title');
  const status = document.getElementById('day-status');
  const share = document.querySelector<HTMLInputElement>('#day-share');
  const indexUrl = calendar.dataset.calendarIndex;
  if (
    !grid ||
    !timeline ||
    !monthPanel ||
    !undated ||
    !latest ||
    !picker ||
    !title ||
    !status ||
    !share ||
    !indexUrl
  )
    return;
  return {
    trigger,
    calendar,
    dialog,
    backdrop,
    photos,
    grid,
    timeline,
    monthPanel,
    undated,
    latest,
    picker,
    title,
    status,
    share,
    indexUrl,
  };
}

export function initCalendarDialog() {
  teardownCalendarDialog();
  const elements = calendarElements();
  if (!elements) return;
  const {
    trigger,
    calendar,
    dialog,
    backdrop,
    photos,
    grid,
    timeline,
    monthPanel,
    undated,
    latest,
    picker,
    title,
    status,
    share,
    indexUrl,
  } = elements;
  const background = document.querySelectorAll<HTMLElement>(
    'body > :is(main, header, .skip-link):not([inert])',
  );
  const controller = new AbortController();
  function listen<K extends keyof HTMLElementEventMap>(
    el: HTMLElement | null,
    type: K,
    fn: (event: HTMLElementEventMap[K]) => void,
  ) {
    el?.addEventListener(type, fn, { signal: controller.signal });
  }
  const navigation = calendarHistory(render);
  let timelineScroll = 0;
  let indexLoaded = false;
  let days = new Map<string, CalendarEntry>();
  let dates: string[] = [];
  let months: string[] = [];
  let month = calendar.dataset.latestMonth ?? new Date().toISOString().slice(0, 7);
  let activeDate: string | undefined;
  let position: ReturnType<typeof mountDayGrid> | undefined;
  let request: AbortController | undefined;
  let retryState: CalendarState | undefined;
  let noticeTimer: number | undefined;
  let renderId = 0;

  function configureIndex(rows: CalendarEntry[]) {
    indexLoaded = true;
    days = new Map(rows.map((row) => [row.date, row]));
    dates = [...days.keys()].filter((d) => d !== 'undated').sort();
    latest.disabled = !dates.length;
    const unmarked = days.get('undated');
    if (unmarked) {
      undated.hidden = false;
      undated.textContent = `未标记日期 · ${unmarked.count} 张`;
    }
    months = [...new Set(dates.map((date) => date.slice(0, 7)))];
    const counts = new Map<string, number>();
    for (const date of dates) {
      const key = date.slice(0, 7);
      counts.set(key, (counts.get(key) ?? 0) + (days.get(date)?.count ?? 0));
    }
    picker.add(new Option('选择有照片的月份', ''));
    picker.options[0].disabled = true;
    for (const key of [...months].reverse()) {
      picker.add(new Option(`${key.replace('-', ' 年 ')} 月 · ${counts.get(key)} 张`, key));
    }
    picker.disabled = !months.length;
  }

  function currentMonth() {
    return month;
  }

  function setJump(button: HTMLButtonElement | null, target: string | null | undefined) {
    if (!button) return;
    button.disabled = !target;
    button.dataset.target = target ?? '';
    button.title = target ?? '';
  }

  function browse(state: CalendarState) {
    const inTimeline = !!state.timeline;
    timeline.hidden = !inTimeline;
    monthPanel.hidden = inTimeline;
    for (const button of calendar.querySelectorAll<HTMLButtonElement>('[data-calendar-view]')) {
      button.setAttribute(
        'aria-pressed',
        String((button.dataset.calendarView === 'timeline') === inTimeline),
      );
    }
    if (!inTimeline) {
      renderMonth(state.selected === 'undated' ? null : state.selected);
    } else {
      if (!timeline.childElementCount) {
        buildTimeline(
          timeline,
          [...dates]
            .reverse()
            .map((date) => days.get(date))
            .filter((entry) => entry !== undefined),
        );
        if (!dates.length) timeline.textContent = '暂无已标记日期的照片';
      }
      if (!calendar.open) calendar.showModal();
      calendar.scrollTop = timelineScroll;
      const selected = timeline.querySelector<HTMLButtonElement>(`[data-date="${state.selected}"]`);
      if (selected) {
        selected.focus({ preventScroll: true });
        const rect = selected.getBoundingClientRect();
        if (
          rect.top <
            (calendar.querySelector('.calendar-tools')?.getBoundingClientRect().bottom ?? 0) ||
          rect.bottom > calendar.getBoundingClientRect().bottom
        )
          selected.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    }
    if (state.selected === 'undated' && !undated.hidden) undated.focus();
  }

  function renderMonth(selected?: string | null) {
    const [year, number] = month.split('-');
    title.innerHTML = `${year}<span>/ ${number}</span>`;
    picker.value = months.includes(month) ? month : '';
    setJump(
      calendar.querySelector('[data-photo-month-prev]'),
      months.findLast((item) => item < month),
    );
    setJump(
      calendar.querySelector('[data-photo-month-next]'),
      months.find((item) => item > month),
    );
    const { offset, dates: cells } = monthGrid(month);
    const total = cells.reduce((count, key) => count + (days.get(key)?.count ?? 0), 0);
    const countLabel = document.getElementById('calendar-count');
    if (countLabel) countLabel.textContent = total ? `共 ${total} 张` : '暂无照片';
    grid.replaceChildren();
    for (let i = 0; i < offset; i++) {
      const empty = document.createElement('span');
      empty.className = 'calendar-day calendar-day--empty';
      empty.setAttribute('aria-hidden', 'true');
      grid.append(empty);
    }
    const tabStop = selected ?? cells.findLast((iso) => days.has(iso)) ?? cells[0];
    for (const iso of cells) {
      const entry = days.get(iso);
      const count = entry?.count;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'calendar-day';
      button.dataset.date = iso;
      button.tabIndex = iso === tabStop ? 0 : -1;
      button.textContent = String(Number(iso.slice(-2)));
      button.setAttribute('aria-label', `${iso}，${count ? `${count} 张照片` : '无照片'}`);
      if (entry && count) {
        button.classList.add('calendar-day--has');
        const preview = document.createElement('img');
        preview.alt = '';
        preview.loading = 'lazy';
        preview.decoding = 'async';
        preview.src = entry.thumb;
        button.prepend(preview);
        const badge = document.createElement('small');
        badge.setAttribute('aria-hidden', 'true');
        badge.textContent = String(count);
        button.append(badge);
      }
      grid.append(button);
    }
    if (!calendar.open) calendar.showModal();
    if (selected) grid.querySelector<HTMLButtonElement>(`[data-date="${selected}"]`)?.focus();
  }

  function notice(text: string) {
    window.clearTimeout(noticeTimer);
    status.textContent = text;
    if (text) noticeTimer = window.setTimeout(() => (status.textContent = ''), 3500);
  }

  function releaseGrid() {
    cancelDayViewer();
    position?.destroy();
    position = undefined;
    activeDate = undefined;
    photos.replaceChildren();
    notice('');
    share.hidden = true;
    dialog.querySelector('[data-day-album]')?.removeAttribute('href');
  }

  function closeDay() {
    releaseGrid();
    dialog.close();
    backdrop.hidden = true;
    for (const node of background) node.inert = false;
  }

  function setLoadState(root: HTMLDialogElement, mode: 'loading' | 'ready' | 'error') {
    const panel = root.querySelector<HTMLElement>('.calendar-loading');
    const waiting = mode === 'loading';
    root.setAttribute('aria-busy', String(waiting));
    if (panel) {
      panel.hidden = mode === 'ready';
      const message = panel.querySelector('span');
      const retry = panel.querySelector('button');
      if (message)
        message.textContent = mode === 'ready' ? '' : waiting ? '正在加载…' : '加载失败，请重试';
      if (retry) retry.hidden = waiting;
    }
    if (root === calendar) {
      for (const controls of calendar.querySelectorAll<HTMLElement>(
        '.calendar-tabs, .calendar-shortcuts',
      ))
        controls.hidden = mode !== 'ready';
    }
  }

  async function fetchRows<T>(
    root: HTMLDialogElement,
    url: string,
    state: CalendarState,
    id: number,
    isRow: (value: unknown) => value is T,
    count?: number,
  ): Promise<T[] | undefined> {
    request = new AbortController();
    setLoadState(root, 'loading');
    try {
      const response = await fetch(url, { signal: request.signal });
      if (!response.ok) throw Error('Calendar response failed');
      const rows: unknown = await response.json();
      if (!Array.isArray(rows) || (count != null && rows.length !== count) || !rows.every(isRow))
        throw Error('Invalid calendar data');
      if (id !== renderId || controller.signal.aborted) return;
      setLoadState(root, 'ready');
      return rows;
    } catch {
      if (id === renderId && !controller.signal.aborted) {
        retryState = state;
        setLoadState(root, 'error');
      }
    } finally {
      if (id === renderId) request = undefined;
    }
  }

  async function render(state: CalendarState) {
    request?.abort();
    retryState = undefined;
    const id = ++renderId;
    if (!state.month) {
      closeDay();
      calendar.close();
      trigger.focus({ preventScroll: true });
      return;
    }
    if (!indexLoaded) {
      monthPanel.hidden = true;
      timeline.hidden = true;
      if (!calendar.open) calendar.showModal();
      const rows = await fetchRows(calendar, indexUrl, state, id, isCalendarEntry);
      if (!rows || id !== renderId || controller.signal.aborted) return;
      configureIndex(rows);
    }
    month = state.month;
    if (!state.date) {
      closeDay();
      browse(state);
      return;
    }
    if (activeDate !== state.date) {
      if (calendar.open && !timeline.hidden) {
        timelineScroll = calendar.scrollTop;
      }
      calendar.close();
      releaseGrid();
      const entry = days.get(state.date);
      const dateKey = state.date;
      const meta = document.getElementById('day-dialog-meta');
      const date = meta?.querySelector('time');
      const progress = meta?.querySelector<HTMLElement>('[data-day-progress]');
      const album = meta?.querySelector<HTMLAnchorElement>('[data-day-album]');
      if (!date || !progress || !album) return;
      if (dateKey === 'undated') {
        date.removeAttribute('datetime');
        date.textContent = '未标记日期';
      } else {
        date.dateTime = dateKey;
        date.textContent = dateKey;
      }
      progress.textContent = entry ? '' : '0 张照片';
      album.hidden = true;
      setJump(
        dialog.querySelector('[data-day-prev]'),
        dateKey === 'undated' ? null : dates.findLast((d) => d < dateKey),
      );
      setJump(
        dialog.querySelector('[data-day-next]'),
        dateKey === 'undated' ? null : dates.find((d) => d > dateKey),
      );
      for (const node of background) node.inert = true;
      backdrop.hidden = false;
      if (!dialog.open) dialog.show();
      else if (!dialog.contains(document.activeElement))
        dialog.querySelector<HTMLButtonElement>('[data-open-calendar]')?.focus();
      dialog.scrollTop = 0;
      const items = entry
        ? await fetchRows(dialog, entry.url, state, id, isDayPhoto, entry.count)
        : [];
      if (!items || id !== renderId || controller.signal.aborted) return;
      activeDate = dateKey;
      if (!entry) setLoadState(dialog, 'ready');
      if (!items.length) photos.innerHTML = '<p class="day-empty">这一天没有照片</p>';
      album.hidden = !items.length;
      const updateProgress = (i: number) => {
        const item = items[i];
        progress.textContent = `${i + 1} / ${items.length}`;
        album.textContent = item.album;
        album.href = item.href;
        album.setAttribute('aria-label', `在相册「${item.album}」中查看第 ${i + 1} 张照片`);
      };
      if (items.length)
        position = mountDayGrid(dialog, photos, activeDate, items, updateProgress, state.photo);
    }
    if (state.photo == null) {
      cancelDayViewer();
      Promise.resolve(waitForLightbox()).then(() => {
        if (id === renderId && !controller.signal.aborted) position?.returnToPhoto();
      });
    } else {
      // 用户可能在灯箱的关闭动效结束前立刻前进。
      Promise.resolve(waitForLightbox()).then(() => {
        if (id !== renderId || controller.signal.aborted) return;
        const links = [...photos.querySelectorAll('a')];
        const index = links.findIndex((el) => el.dataset.photoId === state.photo);
        const link = links[index];
        if (!link) return navigation.closePhoto();
        link.focus({ preventScroll: true });
        link.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        restoreDayViewer(index);
      });
    }
  }

  async function copyDay() {
    const id = renderId;
    const date = dialog.querySelector('time')?.getAttribute('datetime') || 'undated';
    const url = shareAddress(date);
    try {
      await navigator.clipboard.writeText(url.href);
      if (id === renderId && !controller.signal.aborted) notice('已复制当日链接');
    } catch {
      if (id !== renderId || controller.signal.aborted) return;
      share.value = url.href;
      share.hidden = false;
      share.focus();
      share.select();
      notice('请复制下方链接');
    }
  }

  // 在入口自身处理，早于 Astro 在 document 上绑定的站内导航。
  for (const root of [calendar, dialog]) {
    listen(root.querySelector('[data-retry]'), 'click', () => {
      if (retryState) render(retryState);
    });
  }
  listen(trigger, 'click', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    navigation.open(currentMonth());
  });
  listen(grid, 'focusin', (event) => {
    if (!(event.target instanceof HTMLButtonElement) || !event.target.dataset.date) return;
    const old = grid.querySelector<HTMLButtonElement>('button[tabindex="0"]');
    if (old) old.tabIndex = -1;
    event.target.tabIndex = 0;
  });
  listen(grid, 'keydown', (event) => {
    if (!(event.target instanceof HTMLButtonElement)) return;
    const date = event.target.dataset.date;
    if (!date || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = moveCalendarDate(date, event.key);
    if (!next) return;
    event.preventDefault();
    if (next.startsWith(month))
      grid.querySelector<HTMLButtonElement>(`[data-date="${next}"]`)?.focus();
    else navigation.setMonth(next.slice(0, 7), next);
  });
  listen(picker, 'change', () => navigation.setMonth(picker.value));
  listen(calendar, 'click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (button?.dataset.calendarView) {
      if (!timeline.hidden) timelineScroll = calendar.scrollTop;
      calendar.scrollTop = 0;
      navigation.view(button.dataset.calendarView === 'timeline');
    } else if (button === latest && dates.length) navigation.setDate(dates[dates.length - 1]);
    else if (button === undated) navigation.setDate('undated');
    else if (button?.hasAttribute('data-month-prev')) navigation.setMonth(shiftMonth(month, -1));
    else if (button?.hasAttribute('data-month-next')) navigation.setMonth(shiftMonth(month, 1));
    else if (button?.dataset.target) navigation.setMonth(button.dataset.target);
    else if (button?.dataset.date) navigation.setDate(button.dataset.date);
    else if (button?.hasAttribute('data-close-dialog')) navigation.back();
    else if (event.target === calendar) {
      const rect = calendar.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
        navigation.back();
    }
  });
  listen(calendar, 'cancel', (event) => {
    event.preventDefault();
    navigation.back();
  });
  listen(dialog, 'click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (button?.dataset.target) navigation.setDate(button.dataset.target);
    else if (button?.hasAttribute('data-copy-day')) copyDay();
    else if (button?.hasAttribute('data-open-calendar')) navigation.back();
    else if (button?.hasAttribute('data-close-dialog')) navigation.back(true);
  });
  listen(backdrop, 'click', () => navigation.back(true));
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented && dialog.open && !window.pswp) {
        event.preventDefault();
        navigation.back(true);
      }
    },
    { signal: controller.signal },
  );
  listen(photos, 'lightbox:change', (event) => {
    if (status.querySelector('button')) notice('');
    position?.viewing(event.detail);
    const id = photos.querySelectorAll('a')[event.detail]?.dataset.photoId;
    if (id) navigation.photo(id);
  });
  listen(photos, 'lightbox:close', () => navigation.closePhoto());
  listen(photos, 'lightbox:error', (event) => {
    navigation.closePhoto();
    notice('');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = '重试打开';
    retry.onclick = () => {
      notice('');
      restoreDayViewer(event.detail);
    };
    status.append('照片查看器加载失败', retry);
  });
  enableCalendarSwipe(
    grid,
    (step) => navigation.setMonth(shiftMonth(month, step)),
    controller.signal,
  );
  enableCalendarSwipe(
    photos,
    (step) => {
      const target = dialog.querySelector<HTMLButtonElement>(
        step < 0 ? '[data-day-prev]' : '[data-day-next]',
      )?.dataset.target;
      if (target) navigation.setDate(target);
    },
    controller.signal,
  );
  navigation.init(currentMonth);

  teardown = () => {
    controller.abort();
    request?.abort();
    navigation.destroy();
    closeDay();
    calendar.close();
  };
}

export function teardownCalendarDialog() {
  teardown?.();
  teardown = null;
}
