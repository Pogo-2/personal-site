// The blog: chooses between the book view (the default) and the standard
// view in the side panel, and remembers the reader's choice.
//
// ?blog=normal or ?blog=book in the URL forces a view without remembering it,
// handy for sharing a link in a particular view.

import { renderStandard } from './standard.js';

const VIEW_KEY = 'blog-view';
const forced = new URLSearchParams(location.search).get('blog');

/** 'book' or 'normal'. */
export function preferredView() {
  if (forced === 'book' || forced === 'normal') return forced;
  try {
    return localStorage.getItem(VIEW_KEY) === 'normal' ? 'normal' : 'book';
  } catch {
    return 'book';
  }
}

function remember(view) {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Private mode etc.: the choice just isn't remembered.
  }
}

let bookModule = null; // loaded on first use, so the home page stays light
let bookCss = null;

/** The book's stylesheet, added on first use (it isn't needed until then, and
 * a <link> in the page would hold up the first paint of every visit). */
function loadBookCss() {
  bookCss ??= new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'css/book.css';
    link.onload = () => resolve();
    link.onerror = () => {
      bookCss = null; // let a later visit try again
      link.remove();
      reject(new Error('could not load css/book.css'));
    };
    document.head.append(link);
  });
  return bookCss;
}
let renderId = 0;
let ui = null;

/**
 * Show a blog route.
 * @param {{subject?: string, slug?: string}} route
 * @param {object} pageUi  from pages.js: showPanel(), hidePanel(), setBookOpen(open), setReading(on), setTitle(t), reroute()
 */
export async function openBlog(route, pageUi) {
  ui = pageUi;
  const id = ++renderId;
  const isCurrent = () => id === renderId;

  if (preferredView() === 'book') {
    try {
      // Script and stylesheet together, so the book never shows unstyled.
      [bookModule] = await Promise.all([bookModule ?? import('./book.js'), loadBookCss()]);
      if (!isCurrent()) return;
      ui.setReading(false);
      ui.hidePanel();
      bookModule.showBook(route, {
        setOpen: ui.setBookOpen,
        setTitle: ui.setTitle,
        switchToNormal,
        isCurrent,
      });
      return;
    } catch (e) {
      // If the book can't load, fall back to the standard view.
      console.warn('blog: book view unavailable, using the standard view', e);
    }
  }

  bookModule?.hideBook();
  ui.setReading(true);
  const body = ui.showPanel();
  await renderStandard(body, route, { readAsBook: switchToBook, isCurrent, setTitle: ui.setTitle });
}

/** Leaving the blog (another page, or home). */
export function closeBlog() {
  renderId++;
  bookModule?.hideBook();
  ui?.setReading(false);
}

function switchToBook() {
  remember('book');
  ui?.reroute();
}

function switchToNormal() {
  remember('normal');
  ui?.reroute();
}
