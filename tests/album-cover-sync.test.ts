import { afterEach, describe, expect, test } from 'bun:test';
import type { AlbumCoverPhoto } from '../src/lib/albums';
import { initAlbumHero, teardownAlbumHero } from '../src/scripts/album-hero.ts';
import { randomizeAlbumCovers } from '../src/scripts/randomize-album-covers.ts';
import {
  getAlbumCover,
  getAlbumOrder,
  seededOrder,
  setAlbumCover,
} from '../src/scripts/seed-order.ts';
import { shuffleAlbumGallery } from '../src/scripts/shuffle-album.ts';

// 轻量假 DOM：覆盖轮播/封面同步脚本用到的选择器与属性操作
interface SelectorPart {
  tag: string | null;
  id: string | null;
  classes: string[];
  attrs: { name: string; value?: string }[];
}

function parsePart(part: string) {
  let rest = part;
  const info: SelectorPart = { tag: null, id: null, classes: [], attrs: [] };
  const tagMatch = rest.match(/^[a-zA-Z][\w-]*/);
  if (tagMatch) {
    info.tag = tagMatch[0].toLowerCase();
    rest = rest.slice(tagMatch[0].length);
  }
  const tokenRe = /#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g;
  let consumed = 0;
  let m = tokenRe.exec(rest);
  while (m) {
    if (m.index !== consumed) throw new Error(`unsupported selector part: ${part}`);
    consumed = tokenRe.lastIndex;
    if (m[1]) info.id = m[1];
    else if (m[2]) info.classes.push(m[2]);
    else info.attrs.push({ name: m[3], value: m[4] });
    m = tokenRe.exec(rest);
  }
  if (consumed !== rest.length) throw new Error(`unsupported selector part: ${part}`);
  return info;
}

function matchesSimple(el: FakeElement, info: SelectorPart) {
  if (info.tag && el.tagName.toLowerCase() !== info.tag) return false;
  if (info.id && el.id !== info.id) return false;
  for (const c of info.classes) if (!el.classes.has(c)) return false;
  for (const { name, value } of info.attrs) {
    if (!el.hasAttribute(name)) return false;
    if (value !== undefined && el.getAttribute(name) !== value) return false;
  }
  return true;
}

interface ElementOptions {
  id?: string;
  classes?: string[];
  dataset?: Record<string, string>;
  attrs?: Record<string, string>;
}

let activeElement: FakeElement | null = null;

class FakeElement {
  readonly tagName: string;
  readonly id: string;
  readonly classes: Set<string>;
  readonly dataset: Record<string, string>;
  readonly attrs: Record<string, string>;
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  readonly style = {};
  readonly classList: Pick<DOMTokenList, 'contains' | 'add' | 'remove' | 'toggle'>;
  hidden = false;
  src = '';
  href = '';
  textContent = '';
  width = 0;
  height = 0;
  fetchPriority = 'auto';
  loading = '';

  constructor(
    tag: string,
    { id = '', classes = [], dataset = {}, attrs = {} }: ElementOptions = {},
  ) {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.classes = new Set(classes);
    this.dataset = { ...dataset };
    this.attrs = { ...attrs };
    this.classList = {
      contains: (c) => this.classes.has(c),
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
      toggle: (c, force) => {
        const next = force === undefined ? !this.classes.has(c) : force;
        if (next) this.classes.add(c);
        else this.classes.delete(c);
        return next;
      },
    };
  }

  hasAttribute(name: string) {
    if (name === 'href') return Boolean(this.href || this.attrs.href);
    if (name === 'src') return Boolean(this.src || this.attrs.src);
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      return Object.hasOwn(this.dataset, key) || Object.hasOwn(this.attrs, name);
    }
    return Object.hasOwn(this.attrs, name);
  }

  getAttribute(name: string): string | null {
    if (name === 'href') return this.href || this.attrs.href || null;
    if (name === 'src') return this.src || this.attrs.src || null;
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      return this.dataset[key] ?? this.attrs[name] ?? null;
    }
    return this.attrs[name] ?? null;
  }

  setAttribute(name: string, value: string) {
    if (name === 'href') this.href = String(value);
    else if (name === 'src') this.src = String(value);
    else if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[key] = String(value);
    } else this.attrs[name] = String(value);
  }

  removeAttribute(name: string) {
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      delete this.dataset[key];
    } else delete this.attrs[name];
  }

  appendChild(child: FakeElement) {
    if (child.parentElement) {
      child.parentElement.children = child.parentElement.children.filter((c) => c !== child);
    }
    this.children = this.children.filter((c) => c !== child);
    this.children.push(child);
    child.parentElement = this;
    return child;
  }

  append(...nodes: FakeElement[]) {
    for (const node of nodes) if (node) this.appendChild(node);
  }

  addEventListener() {}
  removeEventListener() {}

  getBoundingClientRect() {
    return { bottom: 800 };
  }

  focus() {
    activeElement = this;
  }

  matches(selector: string) {
    if (selector === ':focus-within') {
      for (let el = activeElement; el; el = el.parentElement) {
        if (el === this) return true;
      }
      return false;
    }
    const parts = selector.trim().split(/\s+/);
    if (!matchesSimple(this, parsePart(parts[parts.length - 1]))) return false;
    let ancestor = this.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
      const info = parsePart(parts[i]);
      while (ancestor && !matchesSimple(ancestor, info)) ancestor = ancestor.parentElement;
      if (!ancestor) return false;
      ancestor = ancestor.parentElement;
    }
    return true;
  }

  querySelectorAll(selector: string) {
    const out: FakeElement[] = [];
    const visit = (node: FakeElement) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  closest(selector: string) {
    let el: FakeElement | null = this;
    while (el) {
      if (el.matches(selector)) return el;
      el = el.parentElement;
    }
    return null;
  }
}

// 只替换被测路径依赖的浏览器接口。每个测试结束后还原属性（包括原来不存在的属性）。
const originals = new Map<string, PropertyDescriptor | undefined>();
function stubGlobal(name: keyof typeof globalThis, value: unknown) {
  if (!originals.has(name)) originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

function setupGlobals(root: FakeElement, { search = '' } = {}) {
  stubGlobal('document', root);
  stubGlobal('location', new URL(`http://localhost/us/${search}`));
  stubGlobal('matchMedia', () => ({ matches: false }));
}

/** 构建与真实 [slug].astro 一致的详情页 DOM 结构 */
function buildDetailDom(slug: string, files: string[], landscape: ReadonlySet<string>) {
  const root = new FakeElement('div');
  const gallery = new FakeElement('div', { id: 'album-gallery', dataset: { slug } });
  const hero = new FakeElement('section', {
    classes: ['detail__hero'],
    dataset: { albumHero: '', interval: '5000' },
  });
  const media = new FakeElement('div', { classes: ['detail__hero-media'] });
  const slides = files.map((file) => {
    const slide = new FakeElement('div', {
      classes: ['detail__hero-slide'],
      dataset: {
        photo: file,
        aspect: landscape.has(file) ? '1.5' : '0.7',
        large: `/us/media/photos/${slug}/${file}-large.webp`,
        caption: `caption-${file}`,
      },
    });
    slide.appendChild(new FakeElement('img', { dataset: { largeSrc: '' } }));
    media.appendChild(slide);
    return slide;
  });
  const caption = new FakeElement('figcaption', { dataset: { heroCaption: '' } });
  const open = new FakeElement('button', { classes: ['detail__open'] });
  hero.appendChild(media);
  hero.appendChild(open);
  hero.appendChild(caption);

  const grid = new FakeElement('div', { classes: ['detail__gallery'] });
  for (const file of files) {
    const link = new FakeElement('a', { dataset: { photo: file, pswp: '' } });
    const figure = new FakeElement('figure', { classes: ['detail__item'] });
    figure.appendChild(link);
    grid.appendChild(figure);
  }
  gallery.appendChild(hero);
  gallery.appendChild(grid);
  root.appendChild(gallery);
  return { root, gallery, hero, media, grid, caption, slides, open };
}

function buildHomeDom(slug: string, photos: AlbumCoverPhoto[]) {
  const root = new FakeElement('div');
  const card = new FakeElement('a', {
    classes: ['album-card'],
    dataset: { slug, photos: JSON.stringify(photos) },
    attrs: { href: `/us/albums/${slug}/` },
  });
  const cover = new FakeElement('div', { classes: ['album-card-cover'] });
  const img = new FakeElement('img');
  cover.appendChild(img);
  card.appendChild(cover);
  root.appendChild(card);
  return { root, card, img };
}

const FILES = ['p0.jpg', 'p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg', 'p5.jpg'];
const LANDSCAPE = new Set(['p1.jpg', 'p3.jpg', 'p5.jpg']);

const HOME_PHOTOS = FILES.map((file) => ({
  file,
  src: `/us/media/photos/home/${file}-thumb.webp`,
  placeholder: '',
  width: LANDSCAPE.has(file) ? 600 : 400,
  height: 400,
}));

afterEach(() => {
  teardownAlbumHero();
  activeElement = null;
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  originals.clear();
});

describe('种子顺序与全局封面', () => {
  test('seededOrder 对同一 key 稳定且保持元素集合不变', () => {
    const first = seededOrder('album:seed-a', FILES);
    const second = seededOrder('album:seed-a', FILES);
    expect(first).toEqual(second);
    expect([...first].sort()).toEqual([...FILES].sort());
  });

  test('初始封面取种子顺序中的第一张横图', () => {
    const order = getAlbumOrder('cover-a', FILES);
    const expected = order.find((file) => LANDSCAPE.has(file));
    if (!expected) throw new Error('Expected a landscape photo');
    expect(getAlbumCover('cover-a', FILES, LANDSCAPE)).toBe(expected);
  });

  test('整本相册没有横图时回退到种子顺序第一张', () => {
    const order = getAlbumOrder('cover-b', ['a.jpg', 'b.jpg']);
    expect(getAlbumCover('cover-b', ['a.jpg', 'b.jpg'], new Set())).toBe(order[0]);
  });

  test('setAlbumCover 可以把全局封面改为任意照片（含竖图）', () => {
    setAlbumCover('cover-c', 'p2.jpg');
    expect(getAlbumCover('cover-c', FILES, LANDSCAPE)).toBe('p2.jpg');
  });
});

describe('详情页封面与顺序', () => {
  test('首图使用全局封面，轮播/网格/看图库按同一随机顺序排列', () => {
    setAlbumCover('detail-a', 'p3.jpg');
    const dom = buildDetailDom('detail-a', FILES, LANDSCAPE);
    setupGlobals(dom.root);

    shuffleAlbumGallery();

    const order = getAlbumOrder('detail-a', FILES);
    expect(dom.media.children.map((s) => s.dataset.photo)).toEqual(order);
    expect(dom.gallery.querySelectorAll('a[data-pswp]').map((a) => a.dataset.photo)).toEqual(order);
    expect(
      dom.grid.children.map(
        (c) => c.querySelector('a[data-pswp]')?.dataset.photo ?? c.dataset.photo,
      ),
    ).toEqual(order);
    const active = dom.slides.find((s) => s.classList.contains('is-active'));
    expect(active?.dataset.photo).toBe('p3.jpg');
    expect(
      dom.grid.children.filter((item) => item.hidden).map((item) => item.children[0].dataset.photo),
    ).toEqual(['p3.jpg']);
    const image = active?.querySelector('img[data-large-src]');
    if (!active || !image) throw new Error('Missing active slide or image');
    expect(image.src).toBe(active.dataset.large);
    expect(image.fetchPriority).toBe('high');
    expect(image.loading).toBe('eager');
    expect(dom.caption.textContent).toBe('caption-p3.jpg');
  });

  test('照片链接与轮播未配对时不修改网格，补齐后可重新排序', () => {
    const dom = buildDetailDom('detail-incomplete', FILES, LANDSCAPE);
    setupGlobals(dom.root);
    const link = dom.grid.children[0].children[0];
    link.removeAttribute('data-photo');
    shuffleAlbumGallery();
    expect(dom.gallery.hasAttribute('data-ordered')).toBe(false);
    expect(dom.media.children.map((slide) => slide.dataset.photo)).toEqual(FILES);
    expect(dom.grid.children.some((item) => item.hidden)).toBe(false);
    link.setAttribute('data-photo', FILES[0]);
    shuffleAlbumGallery();
    expect(dom.gallery.dataset.ordered).toBe('1');
    expect(dom.grid.children.filter((item) => item.hidden)).toHaveLength(1);
  });

  test('URL ?photo= 指定的封面优先，并同步到全局封面供返回首页使用', () => {
    setAlbumCover('detail-b', 'p1.jpg');
    const dom = buildDetailDom('detail-b', FILES, LANDSCAPE);
    setupGlobals(dom.root, { search: '?photo=p4.jpg' });

    shuffleAlbumGallery();

    const active = dom.slides.find((s) => s.classList.contains('is-active'));
    expect(active?.dataset.photo).toBe('p4.jpg');
    expect(getAlbumCover('detail-b', FILES, LANDSCAPE)).toBe('p4.jpg');
  });
});

describe('首页封面与详情轮播同步', () => {
  test('封面字段损坏时仅跳过当前卡片，其他相册仍能初始化', () => {
    const invalid = buildHomeDom('home-invalid', HOME_PHOTOS);
    invalid.card.dataset.photos = '[null]';
    const valid = buildHomeDom('home-valid', HOME_PHOTOS);
    invalid.root.appendChild(valid.card);
    setupGlobals(invalid.root);
    randomizeAlbumCovers();
    expect(invalid.card.getAttribute('href')).toBe('/us/albums/home-invalid/');
    expect(invalid.img.src).toBe('');
    expect(valid.card.getAttribute('href')).toContain('?photo=');
    expect(valid.img.src).toContain('-thumb.webp');
  });

  test('首页卡片读取全局封面（竖图也能显示）', () => {
    const dom = buildHomeDom('home-a', HOME_PHOTOS);
    setupGlobals(dom.root);
    setAlbumCover('home-a', 'p2.jpg');

    randomizeAlbumCovers();

    expect(dom.img.src).toBe('/us/media/photos/home/p2.jpg-thumb.webp');
    expect(dom.img.width).toBe(400);
    expect(dom.card.getAttribute('href')).toBe('/us/albums/home-a/?photo=p2.jpg');
  });

  test('首次进入首页时封面由种子顺序的第一张横图决定', () => {
    const dom = buildHomeDom('home-b', HOME_PHOTOS);
    setupGlobals(dom.root);
    const expected = getAlbumOrder('home-b', FILES).find((file) => LANDSCAPE.has(file));

    randomizeAlbumCovers();

    expect(dom.card.getAttribute('href')).toBe(`/us/albums/home-b/?photo=${expected}`);
    expect(dom.img.src).toBe(`/us/media/photos/home/${expected}-thumb.webp`);
  });

  test('详情轮播切到下一张大图后，全局封面更新且返回首页卡片同步', () => {
    const slug = 'sync-e2e';
    const detail = buildDetailDom(slug, FILES, LANDSCAPE);
    setupGlobals(detail.root);

    shuffleAlbumGallery();
    const order = getAlbumOrder(slug, FILES);
    const activeBefore = detail.slides.find((s) => s.classList.contains('is-active'));
    if (!activeBefore) throw new Error('Missing initial cover');
    const beforeIndex = order.indexOf(activeBefore.dataset.photo);
    expect(beforeIndex).toBeGreaterThanOrEqual(0);
    const expectedNext = order[(beforeIndex + 1) % order.length];

    // 聚焦首图时保持当前封面，移出后才同步下一张。
    const intervalFns: Array<() => void> = [];
    stubGlobal('setInterval', (fn: () => void) => intervalFns.push(fn));
    stubGlobal('clearInterval', () => {});
    initAlbumHero();
    expect(intervalFns.length).toBe(1);
    detail.open.focus();
    intervalFns[0]();
    expect(getAlbumCover(slug, FILES, LANDSCAPE)).toBe(activeBefore.dataset.photo);
    detail.grid.focus();
    intervalFns[0]();

    expect(getAlbumCover(slug, FILES, LANDSCAPE)).toBe(expectedNext);

    // 模拟从详情返回首页：首页卡片应使用轮播后的这张照片作为封面
    const home = buildHomeDom(slug, HOME_PHOTOS);
    setupGlobals(home.root);
    randomizeAlbumCovers();
    expect(home.card.getAttribute('href')).toBe(`/us/albums/${slug}/?photo=${expectedNext}`);
    expect(home.img.src).toBe(`/us/media/photos/home/${expectedNext}-thumb.webp`);
  });
});
