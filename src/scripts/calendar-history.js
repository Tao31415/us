import { isCalendarDate } from '../lib/calendar';

// BaseLayout 在 ClientRouter 之前只安装一次。没有日历的页面不接管事件。
let onCalendarPop;
window.addEventListener('popstate', (event) => onCalendarPop?.(event), true);

// 首页 → 月历 → 当日 → 灯箱。翻月、切日、灯箱翻图只替换本层。
// 保存 Astro 的其他状态字段；只接管同一个首页创建的日历记录。
export function calendarHistory(render) {
  const initial = new URL(location.href);
  const requested = initial.searchParams.get('date');
  const requestedPhoto = requested ? initial.searchParams.get('photo') : null;
  const saved = history.state?.usCalendar;
  const id = saved?.id ?? crypto.getRandomValues(new Uint32Array(1))[0];
  const base = new URL(initial);
  base.searchParams.delete('date');
  if (requested) base.searchParams.delete('photo');
  if (base.hash === '#calendar') base.hash = '';
  let current = saved ?? { id };
  let leaving = false;

  function write(state, replace = false) {
    const url = new URL(base);
    if (state.date) {
      url.hash = '';
      url.searchParams.set('date', state.date);
      if (state.photo != null) url.searchParams.set('photo', state.photo);
      else url.searchParams.delete('photo');
    } else if (state.month) url.hash = '#calendar';
    current = { id, ...state };
    const entry = { ...history.state, usCalendar: current };
    if (replace) history.replaceState(entry, '', url);
    else history.pushState(entry, '', url);
  }

  function back(all = false) {
    if (leaving || !current.month) return;
    leaving = true;
    const depth = current.photo != null ? 3 : current.date ? 2 : 1;
    history.go(all ? -depth : -1);
  }

  function onPop(event) {
    const target = event.state?.usCalendar;
    if (target?.id !== id || location.pathname !== base.pathname) return;
    event.stopImmediatePropagation();
    leaving = false;
    const previous = current;
    current = target;
    // 跨月翻到另一天后，返回的月历也应跟随拍摄日期。
    if (previous.date && target.month && !target.date) {
      write({ month: previous.month, timeline: target.timeline, selected: previous.date }, true);
    }
    render(current);
  }

  function open(month) {
    write({}, true);
    write({ month });
    render(current);
  }

  function init(latestMonth) {
    onCalendarPop = onPop;
    if (saved && (saved.date ?? null) === requested && (saved.photo ?? null) === requestedPhoto) {
      if (saved.month) render(saved);
      return;
    }
    // 直达分享页也有完整的返回路径。刷新时沿用已有记录，避免叠加。
    if (isCalendarDate(requested) || requested === 'undated') {
      const month = requested === 'undated' ? latestMonth() : requested.slice(0, 7);
      write({}, true);
      write({ month, selected: requested });
      write({ month, date: requested });
      if (requestedPhoto) write({ month, date: requested, photo: requestedPhoto });
      render(current);
    } else if (initial.hash === '#calendar') open(latestMonth());
    else if (requested !== null) write({}, true);
  }

  return {
    init,
    open,
    back,
    destroy() {
      onCalendarPop = null;
    },
    view(timeline) {
      write({ month: current.month, timeline, selected: current.selected }, true);
      render(current);
    },
    setMonth(month, selected) {
      write({ month, selected }, true);
      render(current);
    },
    setDate(date) {
      write({ month: date === 'undated' ? current.month : date.slice(0, 7), date }, !!current.date);
      render(current);
    },
    photo(photo) {
      if (!current.date || leaving || current.photo === photo) return;
      write({ ...current, photo }, current.photo != null);
    },
    closePhoto() {
      if (current.photo != null) back();
    },
  };
}
