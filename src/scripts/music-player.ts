import { readPlayerPrefs, savePlayerPrefs } from './player-preferences';

const fmt = (s: number) => {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

export function initMusicPlayer() {
  const root = document.querySelector<HTMLElement>('[data-player]');
  if (!root || root.dataset.bound === 'true') return;

  const toggle = root.querySelector<HTMLButtonElement>('.player-toggle');
  const panel = root.querySelector<HTMLElement>('.player-panel');
  const close = root.querySelector<HTMLButtonElement>('.player-close');
  const audio = root.querySelector<HTMLAudioElement>('[data-audio]');
  const playBtn = root.querySelector<HTMLButtonElement>('[data-play]');
  const quick = root.querySelector<HTMLButtonElement>('[data-quick]');
  const prevBtn = root.querySelector<HTMLButtonElement>('[data-prev]');
  const list = root.querySelector<HTMLElement>('[data-list]');
  const nextBtn = root.querySelector<HTMLButtonElement>('[data-next]');
  const nowEl = root.querySelector<HTMLElement>('[data-now]');
  const timeEl = root.querySelector<HTMLElement>('[data-time]');
  const progress = root.querySelector<HTMLElement>('[data-progress]');
  const fill = root.querySelector<HTMLElement>('[data-progress-fill]');
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('.player-track')];
  const hint = root.querySelector<HTMLElement>('[data-hint]');
  const status = root.querySelector<HTMLElement>('[data-status]');
  if (!audio || !panel || !toggle || !hint || !status || !buttons.length) return;
  root.dataset.bound = 'true';

  const prefs = readPlayerPrefs(buttons.map((button) => button.dataset));
  let current = prefs.index;
  let autoplay = prefs.autoplay;
  let pendingTime: number | null = prefs.position || null;
  let lastSaved = prefs.position;
  const duration = () =>
    Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : Number(buttons[current].dataset.duration) || 0;
  const position = () => pendingTime ?? audio.currentTime;
  const save = () => {
    lastSaved = Math.floor(position());
    savePlayerPrefs(buttons[current].dataset.trackId, autoplay, lastSaved);
  };
  const saveIfChanged = () => {
    if (Math.floor(position()) !== lastSaved) save();
  };
  window.addEventListener('pagehide', saveIfChanged);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveIfChanged();
  });
  let request = 0;
  type PlayerState = 'idle' | 'blocked' | 'loading' | 'playing' | 'paused' | 'error';
  let state: PlayerState = 'idle';

  const paintMessage = () => {
    hint.hidden = !panel.hidden || (state !== 'blocked' && state !== 'error');
    status.hidden = panel.hidden || !status.textContent;
  };
  const setState = (next: PlayerState, message = '') => {
    state = next;
    root.dataset.state = state;
    root.classList.toggle('is-playing', state === 'playing');
    const action =
      state === 'playing' || state === 'loading' ? '暂停' : state === 'error' ? '重试播放' : '播放';
    playBtn?.setAttribute('aria-label', action);
    quick?.setAttribute('aria-label', state === 'loading' ? '正在缓冲，暂停音乐' : `${action}音乐`);
    hint.textContent = state === 'error' ? '加载失败，点唱片重试' : '点唱片开启音乐';
    status.textContent = message;
    paintMessage();
  };

  // 只滚动歌单自身，不能带动相册页或灯箱底页。
  const revealTrack = () => {
    if (!list || panel.hidden) return;
    const item = buttons[current];
    const offset = item.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (offset < 0 || offset + item.offsetHeight > list.clientHeight)
      list.scrollTop += offset - (list.clientHeight - item.offsetHeight) / 2;
  };

  const setOpen = (open: boolean) => {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '收起歌单' : '打开歌单');
    root.classList.toggle('is-open', open);
    paintMessage();
    if (open) revealTrack();
  };

  const paintActive = () => {
    buttons.forEach((b, i) => {
      const active = i === current;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-current', active ? 'true' : 'false');
    });
    const btn = buttons[current];
    if (btn && nowEl) nowEl.textContent = btn.dataset.title ?? '';
  };

  const failed = () => {
    setState(
      'error',
      audio.error?.code === MediaError.MEDIA_ERR_DECODE
        ? '解码失败，请重试或切换歌曲'
        : '加载失败，请重试或切换歌曲',
    );
  };
  // 切歌和暂停都使上一条未完成的 play() 失效，旧异常不能覆盖新曲目的状态。
  const play = (manual = false) => {
    const id = ++request;
    if (manual) {
      autoplay = true;
      save();
    }
    if (!audio.hasAttribute('src')) audio.src = buttons[current].dataset.src ?? '';
    else if (audio.error) {
      pendingTime = position();
      audio.load();
    }
    setState('loading', '正在加载音乐…');
    audio.play().catch((error: unknown) => {
      if (id !== request) return;
      if (audio.error) return failed();
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        setState('blocked', '点击播放开启音乐');
      } else if (error instanceof DOMException && error.name === 'AbortError') {
        if (audio.paused) setState('paused');
      } else failed();
    });
  };
  const togglePlayback = () => {
    if (audio.paused || state === 'error') return play(true);
    ++request;
    audio.pause();
    autoplay = false;
    save();
    setState('paused');
  };
  const changeTrack = (index: number, manual: boolean) => {
    current = index;
    pendingTime = null;
    audio.src = buttons[current].dataset.src ?? '';
    paintActive();
    revealTrack();
    paintProgress();
    if (!manual) save();
    play(manual);
  };

  // 触屏在松手后才产生激活。只接受首页背景的真实点击，按钮和链接各自处理操作。
  document.addEventListener('click', (event) => {
    if (
      state !== 'blocked' ||
      !event.isTrusted ||
      !event.detail ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !(event.target instanceof Element) ||
      !event.target.closest('.hero') ||
      event.target.closest(
        'a, button, input, select, textarea, [role="button"], [contenteditable]',
      ) ||
      !window.getSelection()?.isCollapsed
    )
      return;
    play(true);
  });

  toggle.addEventListener('click', () => {
    setOpen(Boolean(panel.hidden));
    if (!panel.hidden) toggle.focus({ preventScroll: true });
  });

  close?.addEventListener('click', () => {
    setOpen(false);
    toggle.focus({ preventScroll: true });
  });

  buttons.forEach((btn, i) => {
    btn.addEventListener('click', () => {
      if (i === current) togglePlayback();
      else changeTrack(i, true);
    });
  });
  quick?.addEventListener('click', togglePlayback);
  prevBtn?.addEventListener('click', () =>
    changeTrack((current + buttons.length - 1) % buttons.length, true),
  );
  playBtn?.addEventListener('click', togglePlayback);
  nextBtn?.addEventListener('click', () => changeTrack((current + 1) % buttons.length, true));

  // 媒体事件只反映实际状态，系统中断和切页不能改写用户偏好。
  audio.addEventListener('playing', () => {
    if (!audio.paused && !audio.error) setState('playing');
  });
  audio.addEventListener('waiting', () => {
    if (!audio.paused && !audio.error) setState('loading', '正在缓冲…');
  });
  audio.addEventListener('pause', () => {
    if (
      audio.paused &&
      !audio.ended &&
      !audio.error &&
      (state === 'playing' || state === 'loading')
    )
      setState('paused');
  });
  audio.addEventListener('error', () => {
    if (audio.error) failed();
  });
  audio.addEventListener('ended', () => {
    if (audio.ended) changeTrack((current + 1) % buttons.length, false);
  });

  const paintProgress = () => {
    const dur = duration();
    const time = position();
    const pct = dur ? Math.min(100, (time / dur) * 100) : 0;
    const label = `${fmt(time)} / ${fmt(dur)}`;
    if (fill) fill.style.width = `${pct}%`;
    root.style.setProperty('--played', String(pct));
    progress?.setAttribute('aria-valuenow', String(Math.round(pct)));
    progress?.setAttribute('aria-valuetext', label);
    if (timeEl) timeEl.textContent = label;
  };

  audio.addEventListener('timeupdate', () => {
    paintProgress();
    if (state === 'playing' && Math.abs(position() - lastSaved) >= 10) save();
  });
  audio.addEventListener('loadedmetadata', () => {
    if (audio.readyState < 1) return;
    if (pendingTime !== null) {
      audio.currentTime = Math.min(pendingTime, duration());
      pendingTime = null;
    }
    paintProgress();
  });

  // 未开始播放时也能预选进度，不设置 src，不产生网络请求。
  const seekTo = (seconds: number) => {
    const time = Math.max(0, Math.min(seconds, duration()));
    if (audio.readyState >= 1 && !audio.error) audio.currentTime = time;
    else pendingTime = time;
    paintProgress();
  };
  const seek = (clientX: number) => {
    if (!progress) return;
    const rect = progress.getBoundingClientRect();
    if (rect.width) seekTo(((clientX - rect.left) / rect.width) * duration());
  };
  progress?.addEventListener('pointerdown', (e) => {
    progress.setPointerCapture(e.pointerId);
    seek(e.clientX);
  });
  progress?.addEventListener('pointermove', (e) => {
    if (progress.hasPointerCapture(e.pointerId)) seek(e.clientX);
  });
  progress?.addEventListener('lostpointercapture', saveIfChanged);
  progress?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') seekTo(position() + 5);
    else if (e.key === 'ArrowLeft') seekTo(position() - 5);
    else if (e.key === 'Home') seekTo(0);
    else if (e.key === 'End') seekTo(duration());
    else return;
    e.preventDefault();
    saveIfChanged();
  });

  // WebKit 点播放后焦点可能已移到 body，不能依赖播放器自身的 focusout。
  document.addEventListener('focusin', ({ target }) => {
    if (!panel.hidden && target instanceof Element && target.closest('.pswp')) setOpen(false);
  });
  // 播放器在当日照片和灯箱上方，一次 Esc 只收起当前面板。
  document.addEventListener(
    'keydown',
    (e) => {
      if (
        e.key === 'Escape' &&
        !panel.hidden &&
        (window.pswp || (e.target instanceof Node && root.contains(e.target)))
      ) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        toggle.focus({ preventScroll: true });
      }
    },
    true,
  );

  // 点击面板外部收起
  document.addEventListener('pointerdown', (e) => {
    if (panel.hidden) return;
    if (e.target instanceof Node && root.contains(e.target)) return;
    setOpen(false);
  });

  // 只恢复同一首歌的进度和播放状态。切换期间的新操作优先。
  let swap: { request: number; playing: boolean; time: number } | undefined;
  document.addEventListener('astro:before-swap', () => {
    swap = { request, playing: !audio.paused, time: position() };
  });
  document.addEventListener('astro:after-swap', () => {
    const saved = swap;
    swap = undefined;
    if (!saved || saved.request !== request || audio.error) return;
    if (saved.time > position() + 0.25) seekTo(saved.time);
    if (saved.playing && audio.paused) play();
    paintProgress();
  });

  paintActive();
  paintProgress();
  setState(autoplay ? 'idle' : 'paused');
  if (autoplay) play();
}
