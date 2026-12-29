import type PhotoSwipe from 'photoswipe';
import { isCalendarDate } from '../lib/calendar';

function renderInfo(panel: HTMLElement, link: HTMLElement, day: boolean, exit: () => void) {
  const { album, date, alt, caption, pswpWidth, pswpHeight } = link.dataset;
  const list = document.createElement('dl');
  function row(label: string, value: string | HTMLElement | undefined) {
    if (typeof value === 'string') value = value.trim();
    if (!value) return;
    const term = document.createElement('dt');
    term.textContent = label;
    const detail = document.createElement('dd');
    detail.append(value);
    list.append(term, detail);
  }

  row(
    '所属相册',
    album ?? link.closest('#album-gallery')?.querySelector('.detail__title')?.textContent,
  );
  if (isCalendarDate(date)) {
    const time = document.createElement('time');
    time.dateTime = date;
    time.textContent = date;
    row('拍摄日期', time);
  }
  // PhotoSwipe 使用处理后的大图。当前清单没有原文件尺寸。
  const width = Number(pswpWidth);
  const height = Number(pswpHeight);
  if ([width, height].every((value) => Number.isSafeInteger(value) && value > 0))
    row('展示尺寸', `${width} × ${height} 像素`);
  row('画面描述', alt);
  row('图注', caption);
  panel.replaceChildren(list);
  if (isCalendarDate(date)) {
    const action = document.createElement('a');
    action.href = `${import.meta.env.BASE_URL}?date=${date}`;
    action.textContent = '查看当日照片';
    // 当日网格就在灯箱下方。普通点击退回本层，保留新标签页打开的能力。
    if (day)
      action.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        exit();
      });
    panel.append(action);
  }
  panel.scrollTop = 0;
}

export function registerPhotoInfo(
  viewer: PhotoSwipe,
  day: boolean,
  exit: () => void,
  dismissShare: () => void,
) {
  const { element, ui } = viewer;
  if (!element || !ui) return;
  const panel = document.createElement('section');
  panel.id = 'viewer-info';
  panel.className = 'pswp__info';
  panel.setAttribute('aria-label', '照片信息');
  panel.tabIndex = 0;
  panel.hidden = true;
  // PhotoSwipe 在根节点拦截滚轮。长图注需要在信息区内独立滚动。
  panel.addEventListener('wheel', (event) => event.stopPropagation());
  element.append(panel);

  let button: HTMLElement;
  function dismiss(restoreFocus = false) {
    if (panel.hidden) return false;
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (restoreFocus) button.focus({ preventScroll: true });
    return true;
  }

  function update() {
    if (panel.hidden) return;
    const link = viewer.currSlide?.data.element;
    if (!link) return dismiss(true);
    const focused = panel.contains(document.activeElement);
    renderInfo(panel, link, day, exit);
    if (focused) panel.focus({ preventScroll: true });
  }

  ui.registerElement({
    name: 'info',
    title: '照片信息',
    order: 12,
    isButton: true,
    html: '信息',
    onInit(el) {
      button = el;
      button.setAttribute('aria-controls', panel.id);
      button.setAttribute('aria-expanded', 'false');
    },
    onClick() {
      if (dismiss(true)) return;
      dismissShare();
      button.setAttribute('aria-expanded', 'true');
      panel.hidden = false;
      update();
      panel.focus({ preventScroll: true });
    },
  });
  viewer.on('change', update);
  viewer.on('close', () => dismiss());
  return dismiss;
}
