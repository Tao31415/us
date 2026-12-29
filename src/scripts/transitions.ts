import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import { historyFields, isRecord } from '../lib/client-data';
import { cancelPendingViewer, prepareLightboxNavigation, waitForLightbox } from './lightbox.ts';

const SCROLL_KEY = 'us:home-scroll';
interface HomeScroll {
  top: number;
  left: number;
  video?: string;
  videoLeft?: number;
}

let homeScroll: HomeScroll | undefined;

function parseHomeScroll(value: unknown): HomeScroll | undefined {
  if (!isRecord(value)) return;
  const { top, left, video, videoLeft } = value;
  if (typeof top !== 'number' || !Number.isFinite(top)) return;
  if (typeof left !== 'number' || !Number.isFinite(left)) return;
  return {
    top,
    left,
    video: typeof video === 'string' ? video : undefined,
    videoLeft: typeof videoLeft === 'number' && Number.isFinite(videoLeft) ? videoLeft : undefined,
  };
}

function saveHomeScroll(row: HTMLElement, source?: Element) {
  const video = source?.closest('.video-card');
  homeScroll = {
    top: window.scrollY,
    left: row.scrollLeft,
    video: video?.id,
    videoLeft: video?.closest('.video-grid')?.scrollLeft,
  };
  // 同一锚点可能多次入栈，每次离开首页时的位置只属于当前历史记录。
  history.replaceState({ ...historyFields(), [SCROLL_KEY]: homeScroll }, '');
  try {
    sessionStorage.setItem(SCROLL_KEY, JSON.stringify(homeScroll));
  } catch {
    // 禁用存储时，同一次页面会话仍可从内存恢复位置。
  }
}

function readHomeScroll() {
  if (!homeScroll) {
    try {
      const saved = sessionStorage.getItem(SCROLL_KEY);
      if (saved) homeScroll = parseHomeScroll(JSON.parse(saved));
    } catch {
      // 没有可用的历史位置，保留路由器的默认位置。
    }
  }
  return homeScroll;
}

function restoreHomeScroll(row: HTMLElement, saved: HomeScroll | undefined) {
  if (!saved) return;
  row.dataset.returning = '';
  window.scrollTo({ top: saved.top, behavior: 'instant' });
  row.scrollTo({ left: saved.left, behavior: 'instant' });
  if (saved.video) {
    const card = document.getElementById(saved.video);
    const grid = card?.closest('.video-grid');
    if (grid) grid.scrollTo({ left: saved.videoLeft, behavior: 'instant' });
    card?.querySelector<HTMLAnchorElement>('.video-album')?.focus({ preventScroll: true });
    return;
  }
  // 经「下一个相册」抵达的相册可能原先不在可视区域内。
  const card = row.querySelector('[data-shared-cover]');
  if (!card) return;
  const bounds = card.getBoundingClientRect();
  const area = row.getBoundingClientRect();
  if (bounds.left < area.left - 1 || bounds.right > area.right + 1) {
    row.scrollBy({ left: bounds.left - area.left, behavior: 'instant' });
  }
}

function prepareAlbumTransition(event: TransitionBeforePreparationEvent) {
  const entering = document.querySelector<HTMLElement>('#album-grid');
  const entry =
    event.navigationType === 'traverse' ? parseHomeScroll(historyFields()[SCROLL_KEY]) : null;
  const saved = entry ?? (entering ? homeScroll : readHomeScroll());
  if (saved?.video || (!entry && event.to.hash.startsWith('#video-'))) return;
  const home = entering ? document : event.newDocument;
  const detail = entering ? event.newDocument : document;
  const gallery = detail.querySelector<HTMLElement>('#album-gallery');
  if (!gallery || !home.querySelector('#album-grid')) return;

  const card = [...home.querySelectorAll<HTMLAnchorElement>('.album-card')].find(
    (el) => el.dataset.slug === gallery.dataset.slug,
  );
  const media = gallery.querySelector('.detail__hero-media');
  if (!card || !media) return;
  home.querySelector('[data-shared-cover]')?.removeAttribute('data-shared-cover');
  card.dataset.sharedCover = '';
  const source = entering ? card : media;
  const rect = source.getBoundingClientRect();
  // 从网格深处返回时没有可见的首图，使用页面淡入淡出。
  if (rect.bottom <= 0 || rect.top >= window.innerHeight || window.pswp) return;
  if (!entering && !saved) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  event.direction = entering ? 'album-in' : 'album-out';
}

export function initTransitions() {
  if (window.__transitionsBound) return;
  window.__transitionsBound = true;

  window.addEventListener('pagehide', cancelPendingViewer);
  document.addEventListener('astro:before-preparation', (event) => {
    prepareLightboxNavigation(event.signal);
    const row = document.querySelector<HTMLElement>('#album-grid');
    // 前进或后退时 history.state 已经属于目的页，不能用离开页的位置覆盖。
    if (row && event.navigationType !== 'traverse') saveHomeScroll(row, event.sourceElement);
    if (event.sourceElement?.closest('[data-transition="next"]')) event.direction = 'next';

    const load = event.loader;
    event.loader = async () => {
      await load();
      if (event.signal.aborted || event.defaultPrevented) return;
      // PhotoSwipe 开场期间不接受 close/destroy。只在页面已经就绪时等剩余动画。
      await waitForLightbox();
      if (!event.signal.aborted) prepareAlbumTransition(event);
    };
  });

  // Astro 已在此时完成自身的滚动恢复，浏览器尚未抓取新页面快照。
  document.addEventListener('astro:after-swap', () => {
    const row = document.querySelector<HTMLElement>('#album-grid');
    if (!row) return;
    const saved = parseHomeScroll(historyFields()[SCROLL_KEY]);
    if (saved) return restoreHomeScroll(row, saved);
    const target =
      location.hash.startsWith('#video-') && document.getElementById(location.hash.slice(1));
    if (target) {
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      target.querySelector<HTMLAnchorElement>('.video-watch')?.focus({ preventScroll: true });
      return;
    }
    restoreHomeScroll(row, readHomeScroll());
  });
}
