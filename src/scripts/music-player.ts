import { isRecord } from '../lib/client-data';

/**
 * 音乐播放器：悬浮按钮 + 可折叠面板，支持选曲、播放/暂停、下一首、拖动进度。
 * 状态在视图切换间保持（transition:persist），音频播放不中断。
 */
const PREF_KEY = 'us:player-prefs';

interface PlayerPreferences {
  index?: number;
  autoplay?: boolean;
  opened?: boolean;
}

function readPrefs(): PlayerPreferences {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}');
    if (!isRecord(saved)) return {};
    const prefs: PlayerPreferences = {};
    if (typeof saved.index === 'number' && Number.isInteger(saved.index)) prefs.index = saved.index;
    if (typeof saved.autoplay === 'boolean') prefs.autoplay = saved.autoplay;
    if (typeof saved.opened === 'boolean') prefs.opened = saved.opened;
    return prefs;
  } catch {
    return {};
  }
}

function writePrefs(patch: PlayerPreferences) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify({ ...readPrefs(), ...patch }));
  } catch {
    /* 隐私模式下忽略 */
  }
}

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
  const nextBtn = root.querySelector<HTMLButtonElement>('[data-next]');
  const nowEl = root.querySelector<HTMLElement>('[data-now]');
  const timeEl = root.querySelector<HTMLElement>('[data-time]');
  const progress = root.querySelector<HTMLElement>('[data-progress]');
  const fill = root.querySelector<HTMLElement>('[data-progress-fill]');
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('.player-track')];
  if (!audio || !panel || !toggle) return;
  root.dataset.bound = 'true';

  // 自动播放被浏览器拦截时的提示气泡（由脚本创建，避免无拦截时页面多出元素）
  let hint = root.querySelector<HTMLElement>('[data-hint]');
  if (!hint) {
    hint = document.createElement('div');
    hint.className = 'player-hint';
    hint.dataset.hint = '';
    hint.setAttribute('role', 'status');
    hint.textContent = '点击任意处开启音乐';
    hint.hidden = true;
    root.append(hint);
  }
  const setHint = (show: boolean) => {
    hint.hidden = !show;
  };

  const prefs = readPrefs();
  let current = prefs.index ?? -1;
  // 本页以内存记录用户意愿，即使浏览器禁用存储也要尊重手动暂停。
  let autoplayEnabled = prefs.autoplay !== false;
  let wantAutoplay = false;
  let suppressAutoplayPref = false;

  const setOpen = (open: boolean) => {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '收起音乐播放器' : '打开音乐播放器');
    root.classList.toggle('is-open', open);
    if (open) writePrefs({ opened: true });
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

  const paintPlayState = () => {
    const playing = !audio.paused;
    root.classList.toggle('is-playing', playing);
    playBtn?.setAttribute('aria-label', playing ? '暂停' : '播放');
  };

  const load = (index: number, autoplay = true) => {
    const btn = buttons[index];
    if (!btn?.dataset.src) return;
    current = index;
    audio.src = btn.dataset.src;
    suppressAutoplayPref = true;
    audio.load();
    paintActive();
    writePrefs({ index });
    suppressAutoplayPref = false;
    if (autoplay) wantAutoplay = true;
  };

  // 浏览器禁止无用户操作时自动播放带声音的音频：若用户的偏好是自动播放，
  // 则在刷新后首次交互（点按/按键）时自动恢复，而不必再专门去点播放按钮
  function clearAutoplayResume() {
    document.removeEventListener('pointerdown', resumeOnInteraction, true);
    document.removeEventListener('keydown', resumeOnInteraction, true);
    setHint(false);
  }
  function armAutoplayResume() {
    clearAutoplayResume();
    document.addEventListener('pointerdown', resumeOnInteraction, true);
    document.addEventListener('keydown', resumeOnInteraction, true);
    setHint(true);
  }
  function resumeOnInteraction() {
    clearAutoplayResume();
    play();
  }

  const play = () => {
    if (current < 0) {
      load(0, false);
    }
    audio.play().catch(() => {
      // 被自动播放策略拦截时保持暂停态；仅在用户意愿是自动播放时等首次交互恢复
      if (autoplayEnabled) armAutoplayResume();
      paintPlayState();
    });
  };

  const pause = () => {
    autoplayEnabled = false;
    wantAutoplay = false;
    audio.pause();
  };

  const next = () => {
    if (!buttons.length) return;
    load((current + 1) % buttons.length, true);
    play();
  };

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
      if (i === current) {
        audio.paused ? play() : pause();
        return;
      }
      load(i, true);
      play();
    });
  });

  playBtn?.addEventListener('click', () => (audio.paused ? play() : pause()));
  nextBtn?.addEventListener('click', next);

  audio.addEventListener('play', paintPlayState);
  audio.addEventListener('pause', paintPlayState);
  audio.addEventListener('ended', () => {
    suppressAutoplayPref = true;
    next();
    suppressAutoplayPref = false;
  });
  // 轮播循环不能覆盖用户手动暂停的选择。
  document.addEventListener('hero:loop', () => {
    if (autoplayEnabled && audio.paused && current >= 0 && audio.currentTime > 0) {
      play();
    }
  });

  audio.addEventListener('loadedmetadata', () => {
    if (wantAutoplay) {
      wantAutoplay = false;
      play();
    }
  });

  const paintProgress = () => {
    const dur = audio.duration;
    if (!Number.isFinite(dur) || dur <= 0) return;
    const pct = Math.min(100, (audio.currentTime / dur) * 100);
    if (fill) fill.style.width = `${pct}%`;
    if (progress) progress.setAttribute('aria-valuenow', String(Math.round(pct)));
    if (timeEl) timeEl.textContent = `${fmt(audio.currentTime)} / ${fmt(dur)}`;
  };

  audio.addEventListener('timeupdate', paintProgress);
  audio.addEventListener('loadedmetadata', paintProgress);

  const seek = (clientX: number) => {
    if (!progress) return;
    const rect = progress.getBoundingClientRect();
    if (!rect.width || !Number.isFinite(audio.duration)) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    audio.currentTime = ratio * audio.duration;
    paintProgress();
  };

  progress?.addEventListener('pointerdown', (e) => {
    progress.setPointerCapture(e.pointerId);
    seek(e.clientX);
  });
  progress?.addEventListener('pointermove', (e) => {
    if (progress.hasPointerCapture?.(e.pointerId)) seek(e.clientX);
  });
  progress?.addEventListener('keydown', (e) => {
    if (!Number.isFinite(audio.duration)) return;
    if (e.key === 'ArrowRight') audio.currentTime = Math.min(audio.duration, audio.currentTime + 5);
    else if (e.key === 'ArrowLeft') audio.currentTime = Math.max(0, audio.currentTime - 5);
    else return;
    e.preventDefault();
    paintProgress();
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

  // 进入页面：记住的偏好是「开」→ 尝试自动播放（首次默认开）；
  // 偏好是「关」（用户主动暂停过）→ 只选中不出声
  const startIndex = current >= 0 && buttons[current] ? current : 0;
  if (buttons[startIndex]) {
    load(startIndex, false);
    if (autoplayEnabled) play();
  }
  paintPlayState();

  // 用户的真实意图：点了播放 → 以后自动播；点了暂停 → 以后不自动播
  audio.addEventListener('play', () => {
    autoplayEnabled = true;
    clearAutoplayResume();
    writePrefs({ autoplay: true });
  });
  audio.addEventListener('pause', () => {
    // 排除切歌/播完时的内部暂停，只记用户手动的
    if (suppressAutoplayPref) return;
    autoplayEnabled = false;
    clearAutoplayResume();
    writePrefs({ autoplay: false });
  });

  // 视图切换会移动 transition:persist 节点；个别浏览器移动 <audio> 时会暂停播放或把进度重置到 0，
  // 记录切换前的播放状态与进度并在切换后恢复，避免音乐被打断或从头重播
  let wasPlayingBeforeSwap = false;
  let timeBeforeSwap = 0;
  document.addEventListener('astro:before-swap', () => {
    wasPlayingBeforeSwap = !audio.paused;
    timeBeforeSwap = audio.currentTime;
  });
  document.addEventListener('astro:after-swap', () => {
    const restore = () => {
      if (Number.isFinite(audio.duration) && timeBeforeSwap > audio.currentTime + 0.25) {
        audio.currentTime = Math.min(timeBeforeSwap, audio.duration);
      }
      if (wasPlayingBeforeSwap && audio.paused) {
        audio.play().catch(() => paintPlayState());
      }
      paintProgress();
      wasPlayingBeforeSwap = false;
      timeBeforeSwap = 0;
    };
    if (audio.readyState >= 1) restore();
    else audio.addEventListener('loadedmetadata', restore, { once: true });
  });
}
