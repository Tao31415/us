import { isCalendarDate } from '../lib/calendar';
import { historyFields, isRecord } from '../lib/client-data';

export interface CalendarState {
  id: number;
  month?: string;
  timeline?: boolean;
  selected?: string;
  date?: string;
  photo?: string;
}

function readCalendarState(state: unknown): CalendarState | undefined {
  if (!isRecord(state) || !isRecord(state.usCalendar)) return;
  const { id, month, date, selected, photo, timeline } = state.usCalendar;
  if (typeof id !== 'number' || !Number.isSafeInteger(id)) return;
  if (month !== undefined && (typeof month !== 'string' || !isCalendarDate(`${month}-01`))) return;
  if (date !== undefined && (!month || (date !== 'undated' && !isCalendarDate(date)))) return;
  if (selected !== undefined && selected !== 'undated' && !isCalendarDate(selected)) return;
  if (photo !== undefined && (!date || typeof photo !== 'string')) return;
  if (timeline !== undefined && typeof timeline !== 'boolean') return;
  return { id, month, date, selected, photo, timeline };
}

// BaseLayout 在 ClientRouter 之前只安装一次。没有日历的页面不接管事件。
let onCalendarPop: ((event: PopStateEvent) => void) | null = null;
window.addEventListener('popstate', (event) => onCalendarPop?.(event), true);

// 首页 → 月历 → 当日 → 灯箱。翻月、切日、灯箱翻图只替换本层。
// 保存 Astro 的其他状态字段；只接管同一个首页创建的日历记录。
export function calendarHistory(render: (state: CalendarState) => void) {
  const initial = new URL(location.href);
  const requested = initial.searchParams.get('date');
  const requestedPhoto = requested ? initial.searchParams.get('photo') : null;
  const saved = readCalendarState(history.state);
  const id = saved?.id ?? crypto.getRandomValues(new Uint32Array(1))[0];
  const base = new URL(initial);
  base.searchParams.delete('date');
  if (requested) base.searchParams.delete('photo');
  if (base.hash === '#calendar') base.hash = '';
  let current: CalendarState = saved ?? { id };
  let leaving = false;

  function write(state: Omit<CalendarState, 'id'>, replace = false) {
    const url = new URL(base);
    if (state.date) {
      url.hash = '';
      url.searchParams.set('date', state.date);
      if (state.photo != null) url.searchParams.set('photo', state.photo);
      else url.searchParams.delete('photo');
    } else if (state.month) url.hash = '#calendar';
    current = { ...state, id };
    const entry = { ...historyFields(), usCalendar: current };
    if (replace) history.replaceState(entry, '', url);
    else history.pushState(entry, '', url);
  }

  function back(all = false) {
    if (leaving || !current.month) return;
    leaving = true;
    const depth = current.photo != null ? 3 : current.date ? 2 : 1;
    history.go(all ? -depth : -1);
  }

  function onPop(event: PopStateEvent) {
    const target = readCalendarState(event.state);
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

  function open(month: string) {
    write({}, true);
    write({ month });
    render(current);
  }

  function init(latestMonth: () => string) {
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
    view(timeline: boolean) {
      write({ month: current.month, timeline, selected: current.selected }, true);
      render(current);
    },
    setMonth(month: string, selected?: string) {
      write({ month, selected }, true);
      render(current);
    },
    setDate(date: string) {
      write({ month: date === 'undated' ? current.month : date.slice(0, 7), date }, !!current.date);
      render(current);
    },
    photo(photo: string) {
      if (!current.date || leaving || current.photo === photo) return;
      write({ ...current, photo }, current.photo != null);
    },
    closePhoto() {
      if (current.photo != null) back();
    },
  };
}
