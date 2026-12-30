import type PhotoSwipe from 'photoswipe';
import type { Point } from 'photoswipe';
import { registerPhotoShare } from './calendar-share.ts';
import { registerDesktopTools } from './lightbox-desktop.ts';
import { registerPhotoInfo } from './lightbox-info.ts';

// 触屏的单击、双击和拖动由 PhotoSwipe 区分。鼠标只派发单击，沿用同样的时间和距离。
function bindGestures(viewer: PhotoSwipe, toggle: () => void) {
  let pending: { point: Point; timer: number } | undefined;
  let lastTouch: PointerEvent | undefined;

  function cancel() {
    window.clearTimeout(pending?.timer);
    pending = undefined;
    lastTouch = undefined;
  }

  function click(point: Point) {
    const previous = pending?.point;
    cancel();
    if (previous && Math.hypot(point.x - previous.x, point.y - previous.y) < 25) {
      viewer.currSlide?.toggleZoom(point);
      return;
    }
    pending = {
      point: { ...point },
      timer: window.setTimeout(() => {
        pending = undefined;
        toggle();
      }, 300),
    };
  }

  viewer.options.imageClickAction = click;
  viewer.options.bgClickAction = click;
  // 工具栏和播放器有自己的点击行为，不能加入照片的双击判定。
  const onPhoto = (target: EventTarget | null) =>
    target instanceof Node && viewer.container?.contains(target);
  viewer.events.add(document, 'pointerdown', (event) => {
    if (!onPhoto(event.target)) cancel();
  });
  viewer.on('pointerDown', (event) => {
    if (!onPhoto(event.originalEvent.target)) event.preventDefault();
  });
  viewer.on('pointerMove', () => {
    if (pending && viewer.gestures.isDragging) cancel();
  });
  viewer.on('pointerUp', ({ originalEvent }) => {
    lastTouch = originalEvent;
  });
  viewer.options.tapAction = (_, event) => {
    // 等待双击判定时可能已改用键盘、翻页或退出。
    if (event === lastTouch) toggle();
  };
  viewer.on('change', cancel);
  viewer.on('beforeZoomTo', cancel);
  viewer.on('close', cancel);
  return cancel;
}

// 明确包含悬浮播放器。PhotoSwipe 默认只限制外部 focusin，反向 Tab 仍可能离开页面。
function moveFocus(root: HTMLElement, reverse: boolean) {
  const player = document.querySelector<HTMLElement>('[data-player]');
  const stops = [root, player]
    .flatMap((scope) =>
      Array.from(
        scope?.querySelectorAll<HTMLElement>(
          'button:enabled, input:enabled, a[href], [tabindex="0"]',
        ) ?? [],
      ),
    )
    .filter(
      (el) =>
        !el.closest('[inert]') &&
        el.getClientRects().length &&
        getComputedStyle(el).visibility === 'visible',
    );
  if (reverse) stops.reverse();
  const active = document.activeElement;
  const index = active instanceof HTMLElement ? stops.indexOf(active) : -1;
  const next = stops[index + 1] ?? stops[0];
  next?.focus();
}

// 视觉计数器跟随工具栏收起，读屏状态始终跟随当前照片。
function describePhotos(viewer: PhotoSwipe, root: HTMLElement) {
  viewer.scrollWrap?.setAttribute('aria-roledescription', '轮播');
  viewer.scrollWrap?.setAttribute('aria-label', '照片');
  for (const { el } of viewer.mainScroll.itemHolders)
    el.setAttribute('aria-roledescription', '照片');
  const keys: Record<string, string> = {
    back: 'Escape',
    zoom: 'Z',
    arrowPrev: 'ArrowLeft',
    arrowNext: 'ArrowRight',
  };
  viewer.addFilter('uiElement', (element, { name }) => {
    if (name && keys[name]) element.setAttribute('aria-keyshortcuts', keys[name]);
    return element;
  });
  const position = document.createElement('span');
  position.id = 'viewer-position';
  position.className = 'sr-only';
  position.setAttribute('role', 'status');
  root.setAttribute('aria-describedby', position.id);
  const caption = document.createElement('div');
  caption.className = 'pswp__caption pswp__hide-on-close';
  root.append(position, caption);
  viewer.on('change', () => {
    const link = viewer.currSlide?.data.element;
    position.textContent =
      link?.getAttribute('aria-label') ||
      `第 ${viewer.currIndex + 1} 张，共 ${viewer.getNumItems()} 张`;
    caption.textContent = link?.dataset.caption?.trim() ?? '';
    caption.hidden = !caption.textContent;
  });
}

function bindZoomLabel(viewer: PhotoSwipe, root: HTMLElement) {
  const zoom = root.querySelector<HTMLButtonElement>('.pswp__button--zoom');
  viewer.on('zoomPanUpdate', () => {
    const slide = viewer.currSlide;
    if (!zoom || !slide || !viewer.opener.isOpen) return;
    const label = slide.currZoomLevel === slide.zoomLevels.initial ? '放大照片' : '还原照片';
    if (zoom.title !== label) {
      zoom.title = label;
      zoom.setAttribute('aria-label', label);
    }
  });
}

export function registerLightboxControls(viewer: PhotoSwipe, day: boolean) {
  const { element: root, ui } = viewer;
  if (!root || !ui) return;
  const desktop = registerDesktopTools(viewer, root, () => {
    dismissInfo?.();
    dismissShare?.();
  });
  const dismissShare = registerPhotoShare(viewer, () => {
    desktop.dismissJump?.();
    dismissInfo?.();
  });
  const dismissInfo = registerPhotoInfo(viewer, day, requestExit, () => {
    desktop.dismissJump?.();
    dismissShare?.();
  });
  const destination = day ? '当日照片' : '相册';
  let exitRequested = false;
  function requestExit() {
    if (viewer.opener.isOpen) viewer.close();
    else exitRequested = true;
  }
  ui.registerElement({
    name: 'back',
    title: `返回${destination}`,
    order: 1,
    isButton: true,
    html: `<span aria-hidden="true">←</span> <span>返回<span class="pswp__destination">${destination}</span></span>`,
    onClick: requestExit,
  });

  root.setAttribute('aria-label', day ? '当日照片大图' : '相册大图');
  describePhotos(viewer, root);

  // 只接管本次打开前可交互的背景，保留日历自身的 inert 和独立播放器。
  const background = document.querySelectorAll<HTMLElement>(
    'body > :is(main, header, .skip-link, #day-dialog[open]):not([inert])',
  );
  viewer.on('destroy', () => {
    for (const node of background) node.inert = false;
  });

  viewer.on('firstUpdate', () => {
    for (const node of background) node.inert = true;
    root.querySelector('.pswp__counter')?.setAttribute('aria-hidden', 'true');
    const controls = root.querySelectorAll<HTMLElement>('.pswp__hide-on-close');
    bindZoomLabel(viewer, root);

    const show = (visible: boolean) => {
      if (!visible) {
        root.focus({ preventScroll: true });
        dismissShare?.();
        dismissInfo?.();
        desktop.dismissJump?.();
      }
      for (const control of controls) control.inert = !visible;
      root.classList.toggle('pswp--ui-visible', visible);
    };
    const cancelTap = bindGestures(viewer, () =>
      show(!root.classList.contains('pswp--ui-visible')),
    );

    // 独立弹窗和输入法保留自己的按键。WebKit 点击非输入控件后焦点可能在 body。
    function outside(event: KeyboardEvent) {
      const target = event.target;
      return (
        window.pswp !== viewer ||
        event.isComposing ||
        !!document.querySelector('dialog:modal') ||
        (target instanceof Element &&
          target !== document.body &&
          !target.closest('.pswp, [data-player]'))
      );
    }

    // PhotoSwipe 在开场结束才绑定键盘，也只允许动画结束后关闭。
    viewer.events.add(document, 'keydown', (event) => {
      if (!(event instanceof KeyboardEvent) || event.defaultPrevented || outside(event)) return;
      cancelTap();
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (
        event.key === 'Escape' &&
        (desktop.dismissJump?.(true) || dismissInfo?.(true) || desktop.exitFullscreen?.())
      ) {
        event.preventDefault();
      } else if (event.key === 'Escape' && !viewer.opener.isOpen) {
        event.preventDefault();
        requestExit();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        if (!root.classList.contains('pswp--ui-visible')) show(true);
        moveFocus(root, event.shiftKey);
      }
    });
    viewer.on('keydown', (event) => {
      const original = event.originalEvent;
      const { target, key, defaultPrevented } = original;
      if (
        defaultPrevented ||
        outside(original) ||
        original.altKey ||
        original.ctrlKey ||
        original.metaKey ||
        (target instanceof Element &&
          (target.closest('input, textarea, select, [contenteditable], .pswp__jump') ||
            ((key === 'ArrowUp' || key === 'ArrowDown') && target.closest('.pswp__info')) ||
            (key !== 'Escape' && target.closest('[data-player]'))))
      ) {
        event.preventDefault();
        return;
      }
      if (target === document.body && document.querySelector('.player-panel:not([hidden])')) {
        event.preventDefault();
        return;
      }
      if (!(target instanceof Element && target.closest('.pswp__info'))) desktop.shortcut(original);
    });
    viewer.on('openingAnimationEnd', () => {
      // 只在开场补一次显示标记。之后翻图、缩放和旋转都尊重主动收起。
      show(true);
      if (exitRequested) queueMicrotask(() => viewer.close());
      else if (!document.activeElement?.closest('.pswp, [data-player]'))
        root.focus({ preventScroll: true });
    });
  });
}
