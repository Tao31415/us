import { monthGrid, moveCalendarDate, shiftMonth } from '../lib/calendar';
import { buildTimeline, enableCalendarSwipe } from './calendar-browse.js';
import { calendarHistory } from './calendar-history.js';
import { shareAddress } from './calendar-share.js';
import { mountDayGrid } from './day-grid.js';
import { cancelDayViewer, restoreDayViewer, waitForLightbox } from './lightbox.js';

let teardown = null;

export function initCalendarDialog() {
  teardownCalendarDialog();

  const trigger = document.querySelector('[data-calendar-open]');
  const calendar = document.getElementById('calendar-dialog');
  const dialog = document.getElementById('day-dialog');
  const backdrop = document.getElementById('day-backdrop');
  const photos = document.getElementById('day-photos');
  if (!trigger || !calendar || !dialog || !backdrop || !photos) return;

  const grid = document.getElementById('calendar-days');
  const timeline = calendar.querySelector('.calendar-timeline');
  const monthPanel = calendar.querySelector('.calendar-body');
  const undated = calendar.querySelector('[data-undated]');
  const latest = calendar.querySelector('[data-latest-day]');
  let timelineScroll = 0;
  const picker = calendar.querySelector('[data-month-picker]');
  const title = document.getElementById('calendar-month-title');
  const status = document.getElementById('day-status');
  const share = document.getElementById('day-share');
  const background = document.querySelectorAll('body > :is(main, header, .skip-link):not([inert])');
  const controller = new AbortController();
  const listen = (el, type, fn) => el.addEventListener(type, fn, { signal: controller.signal });
  const navigation = calendarHistory(render);
  let days;
  let dates;
  let months;
  let month = calendar.dataset.latestMonth ?? new Date().toISOString().slice(0, 7);
  let activeDate;
  let position;
  let request;
  let retryState;
  let noticeTimer;
  let renderId = 0;

  function configureIndex(rows) {
    days = new Map(rows.map((row) => [row.date, row]));
    dates = [...days.keys()].filter((d) => d !== 'undated').sort();
    latest.disabled = !dates.length;
    if (days.has('undated')) {
      undated.hidden = false;
      undated.textContent = `未标记日期 · ${days.get('undated').count} 张`;
    }
    months = [...new Set(dates.map((date) => date.slice(0, 7)))];
    const counts = new Map();
    for (const date of dates) {
      const key = date.slice(0, 7);
      counts.set(key, (counts.get(key) ?? 0) + days.get(date).count);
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

  function setJump(button, target) {
    button.disabled = !target;
    button.dataset.target = target ?? '';
    button.title = target ?? '';
  }

  function browse(state) {
    const inTimeline = !!state.timeline;
    timeline.hidden = !inTimeline;
    monthPanel.hidden = inTimeline;
    for (const button of calendar.querySelectorAll('[data-calendar-view]')) {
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
          [...dates].reverse().map((date) => days.get(date)),
        );
        if (!dates.length) timeline.textContent = '暂无已标记日期的照片';
      }
      if (!calendar.open) calendar.showModal();
      calendar.scrollTop = timelineScroll;
      const selected = timeline.querySelector(`[data-date="${state.selected}"]`);
      if (selected) {
        selected.focus({ preventScroll: true });
        const rect = selected.getBoundingClientRect();
        if (
          rect.top < calendar.querySelector('.calendar-tools').getBoundingClientRect().bottom ||
          rect.bottom > calendar.getBoundingClientRect().bottom
        )
          selected.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    }
    if (state.selected === 'undated' && !undated.hidden) undated.focus();
  }

  function renderMonth(selected) {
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
    document.getElementById('calendar-count').textContent = total ? `共 ${total} 张` : '暂无照片';
    grid.replaceChildren();
    for (let i = 0; i < offset; i++) {
      const empty = document.createElement('span');
      empty.className = 'calendar-day calendar-day--empty';
      empty.setAttribute('aria-hidden', 'true');
      grid.append(empty);
    }
    const tabStop = selected ?? cells.findLast((iso) => days.has(iso)) ?? cells[0];
    for (const iso of cells) {
      const count = days.get(iso)?.count;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'calendar-day';
      button.dataset.date = iso;
      button.tabIndex = iso === tabStop ? 0 : -1;
      button.textContent = String(Number(iso.slice(-2)));
      button.setAttribute('aria-label', `${iso}，${count ? `${count} 张照片` : '无照片'}`);
      if (count) {
        button.classList.add('calendar-day--has');
        const preview = document.createElement('img');
        preview.alt = '';
        preview.loading = 'lazy';
        preview.decoding = 'async';
        preview.src = days.get(iso).thumb;
        button.prepend(preview);
        const badge = document.createElement('small');
        badge.setAttribute('aria-hidden', 'true');
        badge.textContent = String(count);
        button.append(badge);
      }
      grid.append(button);
    }
    if (!calendar.open) calendar.showModal();
    if (selected) grid.querySelector(`[data-date="${selected}"]`)?.focus();
  }

  function notice(text) {
    clearTimeout(noticeTimer);
    status.textContent = text;
    if (text) noticeTimer = setTimeout(() => (status.textContent = ''), 3500);
  }

  function releaseGrid() {
    cancelDayViewer();
    position?.destroy();
    position = undefined;
    activeDate = undefined;
    photos.replaceChildren();
    notice('');
    share.hidden = true;
    dialog.querySelector('[data-day-album]').removeAttribute('href');
  }

  function closeDay() {
    releaseGrid();
    dialog.close();
    backdrop.hidden = true;
    for (const node of background) node.inert = false;
  }

  function setLoadState(root, mode) {
    const panel = root.querySelector('.calendar-loading');
    const waiting = mode === 'loading';
    root.setAttribute('aria-busy', String(waiting));
    panel.hidden = mode === 'ready';
    panel.querySelector('span').textContent =
      mode === 'ready' ? '' : waiting ? '正在加载…' : '加载失败，请重试';
    panel.querySelector('button').hidden = waiting;
    if (root === calendar) {
      calendar.querySelector('.calendar-tabs').hidden = mode !== 'ready';
      calendar.querySelector('.calendar-shortcuts').hidden = mode !== 'ready';
    }
  }

  async function fetchRows(root, url, state, id, count) {
    request = new AbortController();
    setLoadState(root, 'loading');
    try {
      const response = await fetch(url, { signal: request.signal });
      if (!response.ok) throw Error('Calendar response failed');
      const rows = await response.json();
      if (!Array.isArray(rows) || (count != null && rows.length !== count))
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

  async function render(state) {
    request?.abort();
    retryState = undefined;
    const id = ++renderId;
    if (!state.month) {
      closeDay();
      calendar.close();
      trigger.focus({ preventScroll: true });
      return;
    }
    if (!days) {
      monthPanel.hidden = true;
      timeline.hidden = true;
      if (!calendar.open) calendar.showModal();
      const rows = await fetchRows(calendar, calendar.dataset.calendarIndex, state, id);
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
      const date = meta.querySelector('time');
      if (dateKey === 'undated') {
        date.removeAttribute('datetime');
        date.textContent = '未标记日期';
      } else {
        date.dateTime = dateKey;
        date.textContent = dateKey;
      }
      const progress = meta.querySelector('[data-day-progress]');
      const album = meta.querySelector('[data-day-album]');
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
        dialog.querySelector('[data-open-calendar]').focus();
      dialog.scrollTop = 0;
      const items = entry ? await fetchRows(dialog, entry.url, state, id, entry.count) : [];
      if (!items || id !== renderId || controller.signal.aborted) return;
      activeDate = dateKey;
      if (!entry) setLoadState(dialog, 'ready');
      if (!items.length) photos.innerHTML = '<p class="day-empty">这一天没有照片</p>';
      album.hidden = !items.length;
      const updateProgress = (i) => {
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
    const date = dialog.querySelector('time').getAttribute('datetime') || 'undated';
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
    if (!event.target.dataset.date) return;
    const old = grid.querySelector('button[tabindex="0"]');
    if (old) old.tabIndex = -1;
    event.target.tabIndex = 0;
  });
  listen(grid, 'keydown', (event) => {
    const date = event.target.dataset.date;
    if (!date || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = moveCalendarDate(date, event.key);
    if (!next) return;
    event.preventDefault();
    if (next.startsWith(month)) grid.querySelector(`[data-date="${next}"]`).focus();
    else navigation.setMonth(next.slice(0, 7), next);
  });
  listen(picker, 'change', () => navigation.setMonth(picker.value));
  listen(calendar, 'click', (event) => {
    const button = event.target.closest('button');
    if (button?.dataset.calendarView) {
      if (!timeline.hidden) timelineScroll = calendar.scrollTop;
      calendar.scrollTop = 0;
      navigation.view(button.dataset.calendarView === 'timeline');
    } else if (button === latest && dates.length) navigation.setDate(dates.at(-1));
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
    const button = event.target.closest('button');
    if (button?.dataset.target) navigation.setDate(button.dataset.target);
    else if (button?.hasAttribute('data-copy-day')) copyDay();
    else if (button?.hasAttribute('data-open-calendar')) navigation.back();
    else if (button?.hasAttribute('data-close-dialog')) navigation.back(true);
  });
  listen(backdrop, 'click', () => navigation.back(true));
  listen(document, 'keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented && dialog.open && !window.pswp) {
      event.preventDefault();
      navigation.back(true);
    }
  });
  listen(photos, 'lightbox:change', (event) => {
    position?.viewing(event.detail);
    const id = photos.querySelectorAll('a')[event.detail]?.dataset.photoId;
    if (id) navigation.photo(id);
  });
  listen(photos, 'lightbox:close', () => navigation.closePhoto());
  listen(photos, 'lightbox:error', () => {
    navigation.closePhoto();
    notice('大图加载失败，请稍后重试');
  });
  enableCalendarSwipe(
    grid,
    (step) => navigation.setMonth(shiftMonth(month, step)),
    controller.signal,
  );
  enableCalendarSwipe(
    photos,
    (step) => {
      const target = dialog.querySelector(step < 0 ? '[data-day-prev]' : '[data-day-next]').dataset
        .target;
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
