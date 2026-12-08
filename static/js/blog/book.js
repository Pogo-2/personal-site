// The book view of the blog: a book glides up over the landscape, its cover
// swings open, and posts are read as pages, turned with a 3D page flip.
//
// - The opening spread is the table of contents: one chapter per subject.
// - A post flows across the pages (CSS columns, one column per page).
// - Turn pages with the arrows below the book, ← →, swiping, or the page edges.
//   Past the last page of a post comes the next post; before the first, the
//   previous one.
// - On narrow screens the book shows one page at a time.
//
// Only the pages on screen (and the sheet being turned) are in the DOM, each
// a copy of the post laid out in columns and shifted to show its page.

import { loadSubjects, loadIndex, loadPost, formatDate, esc, safeColor, stars, NotFoundError, listedSubjects } from './data.js';
import { siteName } from '../pages.js';

const SINGLE_BELOW = 760; // px of viewport width: one page instead of a spread
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

let els = null; // the overlay's elements while the book is in the DOM
let hooks = null;
let layout = null;
let state = { doc: null, index: 0 }; // shown document and its first visible page
let opened = false; // cover open
let queue = Promise.resolve(); // book operations run one at a time, in order
let turning = false;
let goToEnd = false; // the next document opens at its last page (paging backwards)
let lastFocus = null;
let resizeTimer = 0;

// ---- Public -------------------------------------------------------------------

/**
 * Show a blog route in the book, opening the book if needed.
 * @param {{subject?: string, slug?: string}} route
 * @param {{setOpen: (open: boolean) => void, setTitle: (t: string) => void, switchToNormal: () => void, isCurrent: () => boolean}} bookHooks
 */
export function showBook(route, bookHooks) {
  hooks = bookHooks;
  const isCurrent = bookHooks.isCurrent;
  enqueue(async () => {
    if (!isCurrent()) return;
    if (!els) create();

    let target;
    try {
      target = await buildDoc(route);
    } catch (e) {
      if (!(e instanceof NotFoundError)) console.warn('blog:', e);
      target = messageDoc(e instanceof NotFoundError);
    }
    if (!isCurrent() || !els) return;
    await paginate(target);
    if (!isCurrent() || !els) return;

    let index = 0;
    if (goToEnd) index = target.pages - 1;
    else if (route.subject && !route.slug && target.anchors[`chapter-${route.subject}`] !== undefined) {
      index = target.anchors[`chapter-${route.subject}`];
    }
    goToEnd = false;
    index = firstOfView(index, target.pages);
    // A subject (#/blog/technology) opens the contents at its chapter: title
    // the tab after it, as the normal view does.
    const chapter = route.subject && !route.slug && target.chapterNames?.[route.subject];
    hooks.setTitle(chapter ? `${chapter} · Blog` : target.title);

    if (!opened) {
      state = { doc: target, index };
      await openAnimation();
      els.book.focus({ preventScroll: true });
    } else if (state.doc.key !== target.key || state.index !== index) {
      const dir = target.key === state.doc.key ? Math.sign(index - state.index) : Math.sign(target.order - state.doc.order) || 1;
      await turnTo(target, index, dir);
    }
    els.book.focus({ preventScroll: true });
  });
}

/** Close the book (animated) and remove it. Safe to call when it isn't open. */
export function hideBook() {
  enqueue(async () => {
    if (!els) return;
    await closeAnimation();
    destroy();
  });
}

// ---- Queue ----------------------------------------------------------------------

function enqueue(task) {
  queue = queue.then(task).catch((e) => console.warn('blog: book', e));
  return queue;
}

// ---- Documents ------------------------------------------------------------------
// A document is something flowed into pages: the contents, or one post.
//   { key, order, title, running, html, pages, anchors: {id: page} }

let data = null; // { subjects, posts, sequence }

async function loadData() {
  const [subjects, posts] = await Promise.all([loadSubjects(), loadIndex()]);
  // Reading order: subjects in order, each subject's posts newest first.
  const sequence = ['contents'];
  for (const s of subjects) {
    for (const p of posts) if (p.subject === s.slug) sequence.push(`${p.subject}/${p.slug}`);
  }
  data = { subjects, posts, sequence };
  return data;
}

async function buildDoc(route) {
  const { subjects, posts, sequence } = await loadData();
  if (route.subject && !subjects.some((s) => s.slug === route.subject)) throw new NotFoundError(route.subject);
  if (!route.slug) return contentsDoc(subjects, posts);

  const post = await loadPost(route.subject, route.slug);
  const subject = subjects.find((s) => s.slug === post.subject);
  const key = `${post.subject}/${post.slug}`;
  const book = post.book
    ? `<p class="bk-book-info"><em>${esc(post.book.title)}</em>${post.book.author ? ` by ${esc(post.book.author)}` : ''}${
        post.book.rating ? ` <span class="stars" role="img" aria-label="Rated ${post.book.rating} out of 5">${stars(post.book.rating)}</span>` : ''}</p>`
    : '';
  return {
    key,
    order: Math.max(0, sequence.indexOf(key)),
    title: post.title,
    running: subject?.name || 'Blog',
    color: safeColor(subject?.color),
    html: `
      <div class="bk-post-head">
        <p class="bk-meta">${esc(subject?.name || '')} · <time datetime="${esc(post.date)}">${esc(formatDate(post.date))}</time>${post.draft ? ' · <span class="draft">Draft</span>' : ''}</p>
        <h1>${esc(post.title)}</h1>
        ${book}
      </div>
      <div class="bk-body">${post.html}</div>
      <p class="bk-end" aria-hidden="true">❦</p>
      <p class="bk-author">Written by Ben Germany, a senior backend engineer available for contract work.
        <a href="mailto:germanyben64@gmail.com?subject=Contract%20enquiry" data-contact>Get in touch</a></p>${post.draft ? '' : `
      <p class="bk-share">Share this post: <a href="/blog/${esc(post.subject)}/${esc(post.slug)}/">bengermany.com/blog/${esc(post.subject)}/${esc(post.slug)}/</a></p>`}`,
  };
}

function contentsDoc(allSubjects, posts) {
  const subjects = listedSubjects(allSubjects);
  const chapters = subjects.map((s, n) => {
    const mine = posts.filter((p) => p.subject === s.slug);
    const items = mine.length
      ? `<ol class="bk-toc">${mine.map((p) => `
          <li><a href="#/blog/${esc(p.subject)}/${esc(p.slug)}">
            <span class="bk-toc-title">${esc(p.title)}${p.draft ? ' <span class="draft">Draft</span>' : ''}</span>
            <span class="bk-toc-date">${esc(formatDate(p.date))}</span>
          </a></li>`).join('')}</ol>`
      : '<p class="bk-empty">Nothing here yet.</p>';
    return `
      <section class="bk-chapter" id="chapter-${esc(s.slug)}" style="--subject: ${safeColor(s.color)}">
        <p class="bk-chapter-no">Chapter ${n + 1}</p>
        <h2>${esc(s.name)}</h2>
        <p class="bk-chapter-desc">${esc(s.description)}</p>
        ${items}
      </section>`;
  });
  return {
    key: 'contents',
    order: 0,
    title: 'Blog',
    chapterNames: Object.fromEntries(subjects.map((s) => [s.slug, s.name])),
    running: 'Contents',
    html: `
      <section class="bk-chapter bk-contents">
        <h1>Contents</h1>
        <ol class="bk-chapter-list">${subjects.map((s, n) => `
          <li><a href="#/blog/${esc(s.slug)}"><span>${n + 1}</span> ${esc(s.name)}</a></li>`).join('')}
        </ol>
        <p class="bk-hint">Turn the page, or choose a chapter.</p>
      </section>
      ${chapters.join('')}`,
  };
}

function messageDoc(notFound) {
  return {
    key: notFound ? 'not-found' : 'offline',
    order: 0,
    title: notFound ? 'Not found' : 'Offline',
    running: 'Blog',
    html: notFound
      ? `<h1>Not found</h1><p>This page of the blog doesn't exist, or has been unpublished.</p><p><a href="#/blog">Contents</a></p>`
      : `<h1>Offline</h1><p>Couldn't load the blog. Check your connection and try again.</p><p><a href="#/blog">Try again</a></p>`,
  };
}

// ---- Layout and pagination --------------------------------------------------------

function computeLayout() {
  const vw = innerWidth;
  const vh = innerHeight;
  const single = vw < SINGLE_BELOW;
  const availH = vh - (single ? 130 : 150); // toolbar above, controls below
  const availW = Math.min(vw * (single ? 0.94 : 0.92), 1280);
  const pw = Math.floor(Math.max(240, Math.min(single ? availW : availW / 2, availH * 0.72)));
  const ph = Math.floor(Math.min(availH, pw / 0.68));
  const padX = Math.round(pw * (single ? 0.08 : 0.1));
  const padTop = Math.round(ph * 0.085);
  const padBottom = Math.round(ph * 0.085);
  const cw = pw - 2 * padX;
  const ch = ph - padTop - padBottom;
  return {
    single, pw, ph, padX, padTop, padBottom, cw, ch,
    gap: 2 * padX,
    step: cw + 2 * padX,
    fontSize: Math.max(13, Math.min(17.5, pw / 27)),
  };
}

function applyLayout() {
  layout = computeLayout();
  const o = els.overlay;
  o.classList.toggle('single', layout.single);
  for (const [k, v] of Object.entries({
    '--pw': layout.pw, '--ph': layout.ph, '--pad-x': layout.padX, '--pad-top': layout.padTop,
    '--pad-bottom': layout.padBottom, '--cw': layout.cw, '--ch': layout.ch, '--gap': layout.gap, '--fs': layout.fontSize,
  })) o.style.setProperty(k, `${v}px`);
}

/** Lay `doc` out in the hidden measuring page: count pages, find anchors. */
async function paginate(doc) {
  const m = els.measure;
  m.innerHTML = `<div class="bk-viewport"><div class="bk-flow">${doc.html}</div></div>`;
  const viewport = m.firstElementChild;
  const flow = viewport.firstElementChild;
  await imagesSettled(flow);
  doc.pages = Math.max(1, Math.round((viewport.scrollWidth + layout.gap) / layout.step));
  doc.anchors = {};
  const origin = flow.getBoundingClientRect().left;
  for (const el of flow.querySelectorAll('[id]')) {
    const page = Math.floor((el.getBoundingClientRect().left - origin + 1) / layout.step);
    doc.anchors[el.id] = Math.min(doc.pages - 1, Math.max(0, page));
  }
  m.replaceChildren();
}

function imagesSettled(root) {
  const pending = [...root.querySelectorAll('img')].filter((img) => !img.complete);
  if (!pending.length) return Promise.resolve();
  const loads = pending.map((img) => new Promise((r) => {
    img.addEventListener('load', r, { once: true });
    img.addEventListener('error', r, { once: true });
  }));
  return Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, 4000))]);
}

/** Pages per view: 2 for a spread, 1 on narrow screens. */
const perView = () => (layout.single ? 1 : 2);

/** The first page of the view containing page `i` (spreads start on even pages). */
function firstOfView(i, pages) {
  const clamped = Math.max(0, Math.min(i, pages - 1));
  return clamped - (clamped % perView());
}

/** Render page `i` of `doc` into a page or sheet face. Out of range: blank paper. */
function fillPage(el, doc, i) {
  if (!doc || i < 0 || i >= doc.pages) {
    el.className = `${el.dataset.base} blank`;
    el.replaceChildren();
    return;
  }
  el.className = el.dataset.base;
  if (doc.color) el.style.setProperty('--subject', doc.color);
  el.innerHTML = `
    <div class="bk-running">${esc(i === 0 && doc.key !== 'contents' ? '' : doc.running)}</div>
    <div class="bk-viewport"><div class="bk-flow">${doc.html}</div></div>
    <div class="bk-folio">${i + 1}</div>`;
  el.querySelector('.bk-flow').style.transform = `translateX(${-i * layout.step}px)`;
}

function renderStatic() {
  const { doc, index } = state;
  if (layout.single) {
    fillPage(els.right, doc, index);
  } else {
    fillPage(els.left, doc, index);
    fillPage(els.right, doc, index + 1);
  }
  updateControls();
}

function updateControls() {
  const { doc, index } = state;
  if (!doc) return;
  const last = Math.min(doc.pages, index + perView());
  const label = layout.single || last === index + 1 ? `${index + 1}` : `${index + 1}–${last}`;
  els.pageLabel.textContent = `${label} of ${doc.pages}`;
  const at = data?.sequence.indexOf(doc.key) ?? -1;
  els.prev.disabled = index === 0 && at <= 0;
  els.next.disabled = last >= doc.pages && (at < 0 || at >= (data?.sequence.length ?? 0) - 1);
}

// ---- Turning pages -------------------------------------------------------------------

const EASE = 'cubic-bezier(0.45, 0.05, 0.3, 1)';
const ms = (n) => (reduceMotion.matches ? 0 : n);

function play(el, frames, duration, easing = EASE) {
  return el.animate(frames, { duration: ms(duration), easing, fill: 'forwards' }).finished;
}

function reset(el) {
  el.getAnimations().forEach((a) => a.cancel());
}

/** Turn from the current view to page `index` of `doc`, forwards (dir 1) or back (-1). */
async function turnTo(doc, index, dir) {
  const from = state;
  const sheet = els.sheet;
  const front = sheet.querySelector('.front');
  const back = sheet.querySelector('.back');
  reset(sheet);
  turning = true;

  let frames;
  if (layout.single) {
    sheet.dataset.slot = 'right';
    if (dir > 0) {
      // The current page lifts off to the left, showing the new one beneath.
      fillPage(front, from.doc, from.index);
      fillPage(back, null, 0);
      fillPage(els.right, doc, index);
      frames = [{ transform: 'rotateY(0deg)', opacity: 1 }, { transform: 'rotateY(-180deg)', opacity: 1, offset: 0.75 }, { transform: 'rotateY(-180deg)', opacity: 0 }];
    } else {
      // The previous page swings back in from the left and lands on top.
      fillPage(front, doc, index);
      fillPage(back, null, 0);
      frames = [{ transform: 'rotateY(-180deg)', opacity: 0 }, { transform: 'rotateY(-180deg)', opacity: 1, offset: 0.2 }, { transform: 'rotateY(0deg)', opacity: 1 }];
    }
  } else if (dir > 0) {
    // The right page turns over onto the left.
    sheet.dataset.slot = 'right';
    fillPage(front, from.doc, from.index + 1);
    fillPage(back, doc, index);
    fillPage(els.right, doc, index + 1);
    frames = [{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(-180deg)' }];
  } else {
    // The left page turns back over onto the right.
    sheet.dataset.slot = 'left';
    fillPage(front, from.doc, from.index);
    fillPage(back, doc, index + 1);
    fillPage(els.left, doc, index);
    frames = [{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(180deg)' }];
  }

  sheet.hidden = false;
  const shadeIn = [{ opacity: 0 }, { opacity: 0.35 }];
  const shadeOut = [{ opacity: 0.35 }, { opacity: 0 }];
  await Promise.all([
    play(sheet, frames, 750),
    play(front.parentElement.querySelector('.front-shade'), shadeIn, 750),
    play(back.parentElement.querySelector('.back-shade'), shadeOut, 750),
  ]);

  state = { doc, index };
  renderStatic();
  sheet.hidden = true;
  reset(sheet);
  turning = false;
}

/** Next or previous view: within the document, or on to the neighbouring one. */
function step(dir) {
  if (turning || !opened || !state.doc) return;
  const { doc, index } = state;
  const target = index + dir * perView();
  if (target >= 0 && target < doc.pages) {
    enqueue(() => turnTo(doc, target, dir));
    return;
  }
  // Off the end of this document: go to the next/previous one in reading order.
  const at = data?.sequence.indexOf(doc.key) ?? -1;
  const neighbour = data?.sequence[at + dir];
  if (at < 0 || !neighbour) return;
  goToEnd = dir < 0;
  location.hash = neighbour === 'contents' ? '#/blog' : `#/blog/${neighbour}`;
}

/** A link to an anchor inside the current document (e.g. a footnote): turn to its page. */
function followAnchor(id) {
  const page = state.doc?.anchors?.[id];
  if (page === undefined) return;
  const target = firstOfView(page, state.doc.pages);
  if (target !== state.index) enqueue(() => turnTo(state.doc, target, Math.sign(target - state.index)));
}

// ---- Opening and closing ----------------------------------------------------------------

async function openAnimation() {
  const { book, cover, stage, backdrop } = els;
  const coverBack = cover.querySelector('.back');
  renderStatic();
  // Closed: only the right half is there, with the cover over it, centred.
  if (!layout.single) fillPage(coverBack, state.doc, state.index);
  els.left.style.visibility = 'hidden';
  const shift = layout.single ? 0 : -layout.pw / 2;

  await Promise.all([
    play(backdrop, [{ opacity: 0 }, { opacity: 1 }], 600, 'ease-out'),
    play(stage, [
      { transform: 'translateY(75vh) rotateX(35deg) scale(0.8)', opacity: 0 },
      { transform: 'translateY(0) rotateX(0deg) scale(1)', opacity: 1, offset: 0.7 },
      { transform: 'none', opacity: 1 },
    ], 1000, 'cubic-bezier(0.2, 0.7, 0.2, 1)'),
    play(book, [{ transform: `translateX(${shift}px)` }, { transform: `translateX(${shift}px)` }], 1),
  ]);
  await new Promise((r) => setTimeout(r, ms(200)));

  const coverFrames = layout.single
    ? [{ transform: 'rotateY(0deg)', opacity: 1 }, { transform: 'rotateY(-160deg)', opacity: 0 }]
    : [{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(-180deg)' }];
  await Promise.all([
    play(cover, coverFrames, 1100),
    play(book, [{ transform: `translateX(${shift}px)` }, { transform: 'translateX(0)' }], 1100),
  ]);
  els.left.style.visibility = '';
  cover.hidden = true;
  opened = true;
  updateControls();
}

async function closeAnimation() {
  const { book, cover, stage, backdrop } = els;
  if (opened) {
    const shift = layout.single ? 0 : -layout.pw / 2;
    if (!layout.single) fillPage(cover.querySelector('.back'), state.doc, state.index);
    reset(cover);
    cover.hidden = false;
    els.left.style.visibility = 'hidden';
    const coverFrames = layout.single
      ? [{ transform: 'rotateY(-160deg)', opacity: 0 }, { transform: 'rotateY(0deg)', opacity: 1 }]
      : [{ transform: 'rotateY(-180deg)' }, { transform: 'rotateY(0deg)' }];
    await Promise.all([
      play(cover, coverFrames, 800),
      play(book, [{ transform: 'translateX(0)' }, { transform: `translateX(${shift}px)` }], 800),
    ]);
  }
  await Promise.all([
    play(stage, [{ transform: 'none', opacity: 1 }, { transform: 'translateY(60vh) rotateX(25deg) scale(0.85)', opacity: 0 }], 650, 'cubic-bezier(0.5, 0, 0.75, 0)'),
    play(backdrop, [{ opacity: 1 }, { opacity: 0 }], 650, 'ease-in'),
  ]);
}

// ---- DOM ---------------------------------------------------------------------------------

function sheetHtml(cls) {
  return `
    <div class="bk-sheet ${cls}" aria-hidden="true">
      <div class="bk-face front-wrap"><div class="front" data-base="front bk-page"></div><div class="bk-shade front-shade"></div></div>
      <div class="bk-face back-wrap"><div class="back" data-base="back bk-page"></div><div class="bk-shade back-shade"></div></div>
    </div>`;
}

function create() {
  const site = siteName();
  const overlay = document.createElement('div');
  overlay.className = 'book-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Blog');
  overlay.innerHTML = `
    <div class="book-backdrop"></div>
    <div class="book-toolbar">
      <button class="bk-btn" type="button" data-action="normal" title="Show the blog as a plain list">Normal view</button>
      <button class="bk-btn bk-close" type="button" data-action="close" aria-label="Close the blog">&times;</button>
    </div>
    <div class="book-stage">
      <div class="book" tabindex="-1">
        <div class="bk-page bk-left" data-base="bk-page bk-left"></div>
        <div class="bk-page bk-right" data-base="bk-page bk-right"></div>
        <button class="bk-edge prev" type="button" data-action="prev" aria-label="Previous page" tabindex="-1"></button>
        <button class="bk-edge next" type="button" data-action="next" aria-label="Next page" tabindex="-1"></button>
        ${sheetHtml('bk-turn')}
        <div class="bk-sheet bk-cover" aria-hidden="true">
          <div class="bk-face front-wrap"><div class="bk-cover-art">
            <p class="bk-cover-title">${esc(site)}</p>
            <p class="bk-cover-sub">Collected writing</p>
            <span class="bk-cover-orn" aria-hidden="true">❦</span>
          </div></div>
          <div class="bk-face back-wrap"><div class="back" data-base="back bk-page"></div></div>
        </div>
      </div>
      <nav class="bk-controls" aria-label="Pages">
        <button class="bk-btn bk-arrow" type="button" data-action="prev" aria-label="Previous page">‹</button>
        <span class="bk-page-label" aria-live="polite"></span>
        <button class="bk-btn bk-arrow" type="button" data-action="next" aria-label="Next page">›</button>
      </nav>
    </div>
    <div class="bk-page bk-measure" aria-hidden="true"></div>`;

  els = {
    overlay,
    backdrop: overlay.querySelector('.book-backdrop'),
    stage: overlay.querySelector('.book-stage'),
    book: overlay.querySelector('.book'),
    left: overlay.querySelector('.bk-left'),
    right: overlay.querySelector('.bk-right'),
    sheet: overlay.querySelector('.bk-turn'),
    cover: overlay.querySelector('.bk-cover'),
    measure: overlay.querySelector('.bk-measure'),
    pageLabel: overlay.querySelector('.bk-page-label'),
    prev: overlay.querySelector('.bk-controls [data-action="prev"]'),
    next: overlay.querySelector('.bk-controls [data-action="next"]'),
  };
  els.sheet.hidden = true;

  overlay.addEventListener('click', onClick);
  overlay.addEventListener('keydown', onKey);
  overlay.addEventListener('pointerdown', onPointerDown);
  overlay.addEventListener('pointerup', onPointerUp);
  addEventListener('resize', onResize);

  lastFocus = document.activeElement;
  document.body.append(overlay);
  applyLayout();
  hooks.setOpen(true);
}

function destroy() {
  removeEventListener('resize', onResize);
  clearTimeout(resizeTimer);
  els.overlay.remove();
  els = null;
  opened = false;
  turning = false;
  state = { doc: null, index: 0 };
  hooks?.setOpen(false);
  // Hand focus back, unless the reader has already moved on (e.g. to the panel).
  if (lastFocus?.isConnected && (document.activeElement === document.body || !document.activeElement)) {
    lastFocus.focus?.({ preventScroll: true });
  }
  lastFocus = null;
}

// ---- Input ---------------------------------------------------------------------------------

function onClick(e) {
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (action === 'prev') return step(-1);
  if (action === 'next') return step(1);
  if (action === 'close') return closeToHome();
  if (action === 'normal') return hooks?.switchToNormal();
  if (e.target === els.backdrop) return closeToHome();

  const link = e.target.closest('a[href^="#"]');
  if (link && !link.getAttribute('href').startsWith('#/')) {
    // In-post anchors (footnotes): turn to them instead of changing the route.
    e.preventDefault();
    followAnchor(decodeURIComponent(link.getAttribute('href').slice(1)));
  }
}

function closeToHome() {
  history.pushState(null, '', location.pathname + location.search);
  dispatchEvent(new HashChangeEvent('hashchange'));
}

function onKey(e) {
  if (e.target.closest('input, textarea')) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); step(1); }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); step(-1); }
}

let swipe = null;
function onPointerDown(e) {
  if (e.pointerType === 'mouse' || !e.target.closest('.book')) return;
  swipe = { x: e.clientX, y: e.clientY, t: performance.now() };
}
function onPointerUp(e) {
  if (!swipe) return;
  const dx = e.clientX - swipe.x;
  const dy = e.clientY - swipe.y;
  const quick = performance.now() - swipe.t < 800;
  swipe = null;
  if (quick && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
}

function onResize() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => enqueue(async () => {
    if (!els || !state.doc) return;
    // Keep roughly the same place in the document at the new page size.
    const fraction = state.index / Math.max(1, state.doc.pages);
    applyLayout();
    await paginate(state.doc);
    state.index = firstOfView(Math.round(fraction * state.doc.pages), state.doc.pages);
    if (opened) renderStatic();
  }), 200);
}
