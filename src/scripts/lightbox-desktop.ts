import type PhotoSwipe from 'photoswipe';

// 输入的是本次查看顺序中的序号，跳转仍由 PhotoSwipe 通知历史、预加载和关闭定位。
function registerJump(viewer: PhotoSwipe, root: HTMLElement, dismissPanels: () => void) {
  const total = viewer.getNumItems();
  if (total < 2) return;
  const form = document.createElement('form');
  form.id = 'viewer-jump';
  form.className = 'pswp__jump';
  form.hidden = true;
  form.innerHTML = `<label>第 <input inputmode="numeric" autocomplete="off"
    aria-label="照片序号" aria-describedby="viewer-range"> 张</label>
    <span id="viewer-range">共 ${total} 张</span>
    <button type="submit">前往</button>
    <span role="alert" id="viewer-jump-error"></span>`;
  const input = form.querySelector('input');
  const error = form.querySelector('[role=alert]');
  if (!input || !error) return;
  root.append(form);

  let button: HTMLElement;
  const clearError = () => {
    error.textContent = '';
    input.removeAttribute('aria-invalid');
    input.setAttribute('aria-describedby', 'viewer-range');
  };
  function dismiss(restoreFocus = false) {
    if (form.hidden) return false;
    form.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (restoreFocus) button.focus({ preventScroll: true });
    return true;
  }

  viewer.ui?.registerElement({
    name: 'jump',
    title: '按序号跳转',
    order: 6,
    isButton: true,
    html: '跳转',
    onInit(el) {
      button = el;
      button.setAttribute('aria-controls', form.id);
      button.setAttribute('aria-expanded', 'false');
    },
    onClick() {
      if (dismiss(true) || !viewer.opener.isOpen) return;
      dismissPanels();
      clearError();
      input.value = String(viewer.currIndex + 1);
      form.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      input.focus({ preventScroll: true });
      input.select();
    },
  });
  input.addEventListener('input', clearError);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value.trim();
    const n = Number(value);
    if (!/^\d+$/.test(value) || n < 1 || n > total) {
      error.textContent = `请输入 1 到 ${total} 之间的整数`;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', error.id);
      input.focus({ preventScroll: true });
      input.select();
      return;
    }
    dismiss(true);
    viewer.goTo(n - 1);
  });
  viewer.on('change', () => dismiss(form.contains(document.activeElement)));
  viewer.on('close', () => dismiss());
  return dismiss;
}

// 以适应屏幕为 100%，保留 PhotoSwipe 的缩放中心、上限和减少动效设置。
function registerZoom(viewer: PhotoSwipe, wide: MediaQueryList) {
  let fit: HTMLElement;
  let minus: HTMLElement;
  let plus: HTMLElement;
  function zoom(step: -1 | 0 | 1) {
    const slide = viewer.currSlide;
    if (!slide?.isZoomable() || !viewer.opener.isOpen) return;
    const { initial, max } = slide.zoomLevels;
    const level = step ? slide.currZoomLevel * 1.25 ** step : initial;
    // 连续乘除可能差一个浮点尾数。Z 和双击依赖与 initial 严格相等。
    const target = level <= initial * (1 + 1e-9) ? initial : Math.min(max, level);
    if (target !== slide.currZoomLevel)
      slide.zoomTo(target, undefined, viewer.options.zoomAnimationDuration);
  }
  function setDisabled(button: HTMLElement, disabled: boolean) {
    if (button.getAttribute('aria-disabled') !== String(disabled))
      button.setAttribute('aria-disabled', String(disabled));
  }
  function update() {
    const slide = viewer.currSlide;
    if (!slide || !viewer.opener.isOpen || !wide.matches) return;
    const { initial, max } = slide.zoomLevels;
    const current = slide.currZoomLevel;
    const ratio = `${Math.round((current / initial) * 100)}%`;
    const disabled = !slide.isZoomable();
    // 平移也会逐帧触发 zoomPanUpdate。只在倍率或可用操作变化时更新工具栏。
    if (fit.textContent !== ratio) {
      fit.textContent = ratio;
      fit.setAttribute('aria-description', `当前倍率 ${ratio}`);
    }
    setDisabled(minus, disabled || current <= initial);
    setDisabled(plus, disabled || current >= max);
    setDisabled(fit, disabled || current === initial);
  }
  viewer.ui?.registerElement({
    name: 'zoom-steps',
    order: 9,
    html: `<button type="button" aria-label="逐级缩小" title="逐级缩小 (-)" aria-keyshortcuts="-">−</button>
      <button type="button" aria-label="适应屏幕" aria-description="当前倍率 100%" title="适应屏幕 (0)" aria-keyshortcuts="0">100%</button>
      <button type="button" aria-label="逐级放大" title="逐级放大 (+)" aria-keyshortcuts="Plus =">+</button>`,
    onInit(el) {
      [minus, fit, plus] = el.querySelectorAll('button');
      minus.onclick = () => zoom(-1);
      fit.onclick = () => zoom(0);
      plus.onclick = () => zoom(1);
    },
  });
  viewer.on('openingAnimationEnd', update);
  viewer.on('zoomPanUpdate', update);
  viewer.on('change', update);
  viewer.on('loadComplete', update);
  viewer.on('resize', () => {
    // PhotoSwipe 默认保留放大后的绝对比例，扩窗后可能小于新的适应屏幕值。
    const slide = viewer.currSlide;
    if (!wide.matches || !slide || !viewer.opener.isOpen) return;
    const { initial, max } = slide.zoomLevels;
    if (slide.currZoomLevel < initial) slide.zoomTo(initial);
    else if (slide.currZoomLevel > max) slide.zoomTo(max);
    update();
  });
  return zoom;
}

// 让播放器和灯箱一起进入全屏。已有的全屏由原请求方管理。
function registerFullscreen(viewer: PhotoSwipe, root: HTMLElement, wide: MediaQueryList) {
  const page = document.documentElement;
  if (
    !document.fullscreenEnabled ||
    !page.requestFullscreen ||
    !document.exitFullscreen ||
    document.fullscreenElement
  )
    return;
  let button: HTMLElement;
  let owned = false;
  let busy = false;
  const active = () => owned && document.fullscreenElement === page;

  function update() {
    const full = active();
    if (!full) owned = false;
    button.hidden = !!document.fullscreenElement && !full;
    button.textContent = full ? '退出全屏' : '全屏';
    const label = full ? '退出全屏' : '进入全屏';
    button.title = `${label} (F)`;
    button.setAttribute('aria-label', label);
    if (document.activeElement === document.body) root.focus({ preventScroll: true });
  }

  async function toggle() {
    if (busy || button.hidden || !viewer.opener.isOpen) return;
    busy = true;
    try {
      if (active()) await document.exitFullscreen();
      else if (!document.fullscreenElement) {
        owned = true;
        await page.requestFullscreen();
        // 授权结果可能晚于返回、后退或换页。
        if ((viewer.isDestroying || !wide.matches) && active()) await document.exitFullscreen();
      }
    } catch {
      if (!active()) {
        owned = false;
        button.hidden = true;
        if (viewer.isDestroying || !wide.matches) return;
        if (document.activeElement === button || document.activeElement === document.body)
          root.focus({ preventScroll: true });
        const notice = document.createElement('span');
        notice.className = 'pswp__fullscreen-notice';
        notice.setAttribute('role', 'status');
        button.after(notice);
        notice.textContent = '浏览器未允许全屏';
        const timer = window.setTimeout(() => notice.remove(), 3500);
        viewer.on('close', () => window.clearTimeout(timer));
      }
    } finally {
      busy = false;
    }
  }

  function exit() {
    if (!active()) return false;
    void toggle();
    return true;
  }

  viewer.ui?.registerElement({
    name: 'fullscreen',
    title: '进入全屏 (F)',
    ariaLabel: '进入全屏',
    order: 13,
    isButton: true,
    html: '全屏',
    onInit(el) {
      button = el;
      el.setAttribute('aria-keyshortcuts', 'F');
    },
    onClick: toggle,
  });
  viewer.events.add(document, 'fullscreenchange', update);
  viewer.on('close', exit);
  return { toggle, exit, available: () => !button.hidden };
}

export function registerDesktopTools(
  viewer: PhotoSwipe,
  root: HTMLElement,
  dismissPanels: () => void,
) {
  const wide = matchMedia('(width > 900px)');
  const dismissJump = registerJump(viewer, root, dismissPanels);
  const zoom = registerZoom(viewer, wide);
  const fullscreen = registerFullscreen(viewer, root, wide);
  function layout() {
    if (!wide.matches) {
      if (
        document.activeElement?.closest(
          '.pswp__jump, .pswp__button--jump, .pswp__zoom-steps, .pswp__button--fullscreen',
        )
      )
        root.focus({ preventScroll: true });
      dismissJump?.();
      fullscreen?.exit();
    }
    root.classList.toggle('pswp--desktop', wide.matches);
  }
  layout();
  wide.addEventListener('change', layout);
  viewer.on('close', () => wide.removeEventListener('change', layout));

  function shortcut(event: KeyboardEvent) {
    if (!wide.matches || (event.shiftKey && event.key !== '+')) return;
    const key = event.key.toLowerCase();
    if (key === 'f' && fullscreen?.available()) {
      if (!event.repeat) void fullscreen.toggle();
    } else if (key === '+' || key === '=') zoom(1);
    else if (key === '-') zoom(-1);
    else if (key === '0') zoom(0);
    else return;
    event.preventDefault();
  }
  return { dismissJump, exitFullscreen: fullscreen?.exit, shortcut };
}
