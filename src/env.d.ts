import type PhotoSwipe from 'photoswipe';

declare global {
  interface HTMLElementEventMap {
    'gallery:clear': Event;
    'lightbox:change': CustomEvent<number>;
    'lightbox:hero': CustomEvent<number>;
    'lightbox:close': Event;
    'lightbox:error': CustomEvent<number>;
  }

  interface DocumentEventMap {
    'hero:loop': CustomEvent<void>;
  }

  interface Window {
    __headerBound?: boolean;
    __transitionsBound?: boolean;
    pswp?: PhotoSwipe;
  }
}
