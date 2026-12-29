import { historyFields, isRecord } from '../lib/client-data';

interface AlbumEntry {
  id: number;
  cover?: string;
  photo?: string;
  hero?: boolean;
}

function readEntry(state: unknown): AlbumEntry | undefined {
  if (!isRecord(state) || !isRecord(state.usAlbumViewer)) return;
  const { id, cover, photo, hero } = state.usAlbumViewer;
  if (typeof id !== 'number' || !Number.isSafeInteger(id)) return;
  if (cover !== undefined && typeof cover !== 'string') return;
  if (photo !== undefined && typeof photo !== 'string') return;
  if (hero !== undefined && typeof hero !== 'boolean') return;
  return { id, cover, photo, hero };
}

// 外部分享链接沿用 ?photo= 选择首图。刷新已打开的灯箱时，保留底下相册原本的封面。
export function requestedCover() {
  const query = new URLSearchParams(location.search);
  const file = query.get('photo');
  if (query.get('view') === '1') {
    const saved = readEntry(history.state);
    if (saved?.photo === file && saved.cover) return saved.cover;
  }
  return file;
}

export function albumPhotoAddress(file: string, url = new URL(location.pathname, location.origin)) {
  url.hash = '';
  url.searchParams.set('photo', file);
  url.searchParams.set('view', '1');
  return url;
}

// 和日历一样，在 ClientRouter 之前绑定，只有同一次相册访问的两层记录由这里接管。
let onAlbumPop: ((event: PopStateEvent) => void) | undefined;
export function listenForAlbumHistory() {
  window.addEventListener('popstate', (event) => onAlbumPop?.(event), true);
}

export function albumHistory(
  gallery: HTMLElement,
  restore: (index: number, hero: boolean) => void,
  dismiss: () => void,
) {
  const base = new URL(location.href);
  const saved = readEntry(history.state);
  const id = saved?.id ?? crypto.getRandomValues(new Uint32Array(1))[0];
  const cover = gallery.querySelector<HTMLElement>('.detail__hero-slide.is-active')?.dataset.photo;
  const parent = { id, cover };
  let current: AlbumEntry = saved ?? parent;
  let leaving = false;

  const indexOf = (file: string) =>
    [...gallery.querySelectorAll<HTMLElement>('a[data-pswp]')].findIndex(
      (link) => link.dataset.photo === file,
    );

  function write(entry: AlbumEntry, url: URL, replace: boolean) {
    current = entry;
    const state = { ...historyFields(), usAlbumViewer: entry };
    if (replace) history.replaceState(state, '', url);
    else history.pushState(state, '', url);
  }

  function photo(file: string, hero: boolean) {
    if (leaving || current.photo === file) return;
    const replace = !!current.photo;
    if (!replace && readEntry(history.state)?.id !== id)
      write(parent, new URL(location.href), true);
    write(
      { ...parent, photo: file, hero },
      albumPhotoAddress(file, new URL(location.href)),
      replace,
    );
  }

  function close() {
    if (!current.photo || leaving) return;
    leaving = true;
    history.back();
  }

  onAlbumPop = (event) => {
    const target = readEntry(event.state);
    if (target?.id !== id || location.pathname !== base.pathname) return;
    event.stopImmediatePropagation();
    current = target;
    leaving = false;
    if (!target.photo) return dismiss();
    const index = indexOf(target.photo);
    if (index < 0) return close();
    restore(index, !!target.hero);
  };

  if (base.searchParams.get('view') === '1') {
    const file = base.searchParams.get('photo');
    const index = file ? indexOf(file) : -1;
    base.searchParams.delete('view');
    if (!file || index < 0) {
      base.searchParams.delete('photo');
      write(parent, base, true);
    } else {
      // 直达先补相册层，等待动态模块时也可以后退。刷新或跨页前进不能再加一层。
      if (saved?.photo !== file) {
        write(parent, base, true);
        photo(file, file === cover);
      }
      restore(index, !!current.hero);
    }
  }

  return {
    photo,
    close,
    get viewing() {
      return !!current.photo && !leaving;
    },
    destroy() {
      onAlbumPop = undefined;
    },
  };
}
