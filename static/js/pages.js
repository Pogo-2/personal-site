// Site pages (Projects, Blog, About) shown in a panel over the landscape.
//
// Each page's content is a plain HTML fragment in static/pages/<name>.html.
// Navigation uses the URL hash (#/about), so links can be shared and the
// back button works, and the scene behind never has to reload.
//
// To add a page: create static/pages/<name>.html, add it to PAGES below and
// to MENU_ITEMS in main.js (and the hidden nav in index.html).

export const PAGES = {
  projects: 'Projects',
  blog: 'Blog',
  about: 'About',
};

const listeners = [];
const cache = new Map();
let siteTitle = document.title;
let current = null;
let requestId = 0;

/** Register `fn(isOpen)`, called whenever the panel opens or closes. */
export function onPanelChange(fn) {
  listeners.push(fn);
}

/** The page currently open, or null on the home view. */
export function currentPage() {
  return current;
}

/** Go to a page by name, or home (closing any page) with an empty name. */
export function navigate(name) {
  if (name && name in PAGES) {
    if (location.hash !== `#/${name}`) location.hash = `#/${name}`;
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

  const notify = (open) => listeners.forEach((fn) => fn(open));

  const goHome = () => navigate('');

  async function open(name) {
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
    body.scrollTop = 0;
    panel.scrollTop = 0;
    navLinks.forEach((a) => a.toggleAttribute('aria-current', a.dataset.page === name));
    document.title = `${PAGES[name]} · ${siteTitle}`;
    const wasOpen = current !== null;
    current = name;
    panel.classList.add('open');
    panel.removeAttribute('aria-hidden');
    document.body.classList.add('panel-open');
    body.querySelector('h1')?.focus({ preventScroll: true });
    if (!wasOpen) notify(true);
  }

  function close() {
    requestId++;
    if (current === null) return;
    current = null;
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('panel-open');
    navLinks.forEach((a) => a.removeAttribute('aria-current'));
    document.title = siteTitle;
    notify(false);
  }

  function route() {
    const name = location.hash.match(/^#\/([a-z0-9-]+)\/?$/)?.[1];
    if (name && name in PAGES) open(name);
    else close();
  }

  panel.querySelector('.close').addEventListener('click', goHome);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && current) goHome();
  });
  window.addEventListener('hashchange', route);
  route();
}
