// Site pages, shown over the landscape.
//
// Most pages are plain HTML fragments in static/pages/<name>.html,
// shown in the frosted side panel. The Blog is dynamic (js/blog/): its posts
// are published separately and shown either as a book or in the panel.
//
// Navigation uses the URL hash (#/about, #/blog/philosophy/some-post), so
// links can be shared and the back button works, and the scene behind never
// has to reload.
//
// To add a page: create static/pages/<name>.html, add it to PAGES below and
// to MENU_ITEMS in main.js (and the header nav in index.html).

import { openBlog, closeBlog } from './blog/blog.js';

export const PAGES = {
  experience: 'Experience',
  projects: 'Projects',
  services: 'Hire me',
  about: 'About',
  blog: 'Blog',
  resume: 'Resume',
};

const listeners = [];
const cache = new Map();
let siteTitle = document.title;
let current = null; // the page shown, or null on the home view
let requestId = 0;
let overlayOpen = false; // panel or book: the scene drops resolution behind it

/** Register `fn(isOpen)`, called whenever the panel or book opens or closes. */
export function onPanelChange(fn) {
  listeners.push(fn);
}

/** The page currently open, or null on the home view. */
export function currentPage() {
  return current;
}

/**
 * Go to a page by name (plus optional sub-path, e.g. navigate('blog', 'philosophy')),
 * or home (closing everything) with an empty name.
 */
export function navigate(name, ...rest) {
  if (name && name in PAGES) {
    const hash = '#/' + [name, ...rest].join('/');
    if (location.hash !== hash) location.hash = hash;
  } else if (location.hash) {
    history.pushState(null, '', location.pathname + location.search);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }
}

export function initPages() {
  siteTitle = document.title;
  const panel = document.getElementById('panel');
  const body = panel.querySelector('.panel-body');
  const navLinks = [...document.querySelectorAll('[data-page]')];

  let panelOpen = false;
  let bookOpen = false;
  const update = () => {
    const open = panelOpen || bookOpen;
    if (open !== overlayOpen) {
      overlayOpen = open;
      listeners.forEach((fn) => fn(open));
    }
  };

  function showPanel() {
    panel.classList.add('open');
    panel.removeAttribute('aria-hidden');
    panel.inert = false;
    document.body.classList.add('panel-open');
    panelOpen = true;
    update();
    return body;
  }

  function hidePanel() {
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    panel.inert = true;
    document.body.classList.remove('panel-open');
    panelOpen = false;
    update();
  }

  function setTitle(title) {
    document.title = title ? `${title} · ${siteTitle}` : siteTitle;
  }

  function setCurrent(name) {
    current = name;
    navLinks.forEach((a) => a.toggleAttribute('aria-current', a.dataset.page === name));
  }

  // What the blog module uses to show itself.
  const blogUi = {
    showPanel,
    hidePanel,
    setTitle,
    setBookOpen(open) {
      bookOpen = open;
      document.body.classList.toggle('book-open', open);
      update();
    },
    reroute: () => route(),
  };

  async function openFragment(name) {
    const id = ++requestId;
    let html = cache.get(name);
    if (html === undefined) {
      try {
        const response = await fetch(`pages/${name}.html`);
        html = response.ok ? await response.text() : `<h1>Not found</h1><p>This page doesn't exist yet.</p>`;
      } catch {
        html = `<h1>Offline</h1><p>Couldn't load this page. Check your connection and try again.</p>`;
      }
      cache.set(name, html);
    }
    if (id !== requestId) return; // a newer navigation started meanwhile

    body.innerHTML = html;
    panel.scrollTop = 0;
    setTitle(PAGES[name]);
    showPanel();
    body.querySelector('h1')?.focus({ preventScroll: true });
  }

  function route() {
    // #/name, optionally followed by /segments (only the blog uses them).
    const m = location.hash.match(/^#\/([a-z0-9-]+)((?:\/[a-z0-9-]+)*)\/?$/);
    const name = m?.[1];
    const rest = m ? m[2].split('/').filter(Boolean) : [];

    if (!name || !(name in PAGES)) {
      requestId++;
      closeBlog();
      hidePanel();
      setCurrent(null);
      setTitle('');
      return;
    }
    setCurrent(name);
    if (name === 'blog') {
      requestId++;
      openBlog({ subject: rest[0], slug: rest[1] }, blogUi);
    } else {
      closeBlog();
      openFragment(name);
    }
  }

  // The panel's scrollbar width, so CSS can line the header nav up with the
  // panel's content (0 where scrollbars overlay the content).
  const measureGutter = () => {
    const border = parseFloat(getComputedStyle(panel).borderLeftWidth) || 0;
    const gutter = Math.max(0, panel.offsetWidth - panel.clientWidth - border);
    document.documentElement.style.setProperty('--panel-gutter', `${gutter}px`);
  };
  measureGutter();
  window.addEventListener('resize', measureGutter);

  // On phones the nav is one row that scrolls sideways; mark it when it
  // doesn't fit, so CSS can hint there's more.
  const nav = document.querySelector('.site-nav');
  const checkNav = () => nav?.classList.toggle('overflowing', nav.scrollWidth > nav.clientWidth + 1);
  checkNav();
  window.addEventListener('resize', checkNav);
  document.fonts?.ready.then(checkNav);

  // "Copy email" buttons (data-copy="text"): copy, and say so for a moment.
  panel.addEventListener('click', async (e) => {
    const button = e.target.closest('[data-copy]');
    if (!button) return;
    const label = button.dataset.label ?? button.textContent;
    button.dataset.label = label;
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = 'Copied ✓';
    } catch {
      button.textContent = button.dataset.copy; // no clipboard access: show it to copy by hand
    }
    clearTimeout(button.resetTimer);
    button.resetTimer = setTimeout(() => { button.textContent = label; }, 1800);
  });

  panel.querySelector('.close').addEventListener('click', () => navigate(''));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && current) navigate('');
  });
  window.addEventListener('hashchange', route);
  route();
}
