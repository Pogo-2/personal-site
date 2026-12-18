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
import { contactCardOpen } from './contact.js';
import { closest } from './suggest.js';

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
// The home view's title ("Ben Germany · Senior Backend Engineer"), and the
// site name that page titles end with ("Experience · Ben Germany").
let homeTitle = document.title;
let siteTitle = homeTitle.split(' · ')[0];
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

/**
 * Undo Cloudflare's email obfuscation in `root`. Cloudflare's proxy rewrites
 * email addresses in HTML it serves (a "[email protected]" span, and a
 * /cdn-cgi/l/email-protection#… link) and decodes them with a script that runs
 * once at page load. The pages here are fetched later, so they'd stay
 * scrambled, and its `email_off` markers aren't honoured in fragments. The
 * encoding is a hex string whose first byte XORs the rest.
 */
export function restoreEmails(root) {
  const decode = (hex) => {
    const key = parseInt(hex.slice(0, 2), 16);
    let out = '';
    for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    return out;
  };
  root.querySelectorAll('.__cf_email__[data-cfemail]').forEach((span) => {
    span.replaceWith(document.createTextNode(decode(span.dataset.cfemail)));
  });
  root.querySelectorAll('a[href*="/cdn-cgi/l/email-protection#"]').forEach((a) => {
    a.setAttribute('href', `mailto:${decode(a.getAttribute('href').split('#')[1])}`);
  });
  // The decoder script Cloudflare appends to the fragment doesn't run here.
  root.querySelectorAll('script[src*="/cdn-cgi/"]').forEach((s) => s.remove());
}

/** The site's name, as page titles end with it ("Ben Germany"). */
export const siteName = () => siteTitle;

export function initPages() {
  homeTitle = document.title;
  siteTitle = homeTitle.split(' · ')[0];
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
    document.title = title ? `${title} · ${siteTitle}` : homeTitle;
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
    // The normal blog view: a plain reading page, with the landscape hidden
    // and paused (see css/site.css "reading mode" and js/main.js).
    setReading(on) {
      document.body.classList.toggle('reading', on);
      // Landing straight on a post in this view: the scene isn't drawn, so
      // don't wait for it. Show the page now; the landscape fades in later
      // if the reader leaves the view.
      if (on && !document.body.dataset.rendered) document.body.classList.add('no-scene', 'ready');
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
    restoreEmails(body);
    panel.scrollTop = 0;
    setTitle(PAGES[name]);
    showPanel();
    body.querySelector('h1')?.focus({ preventScroll: true });
  }

  function showNotFound(wanted) {
    const links = Object.entries(PAGES)
      .map(([page, title]) => `<li><a href="#/${page}">${title}</a></li>`).join('');
    const guess = closest(wanted, Object.keys(PAGES));
    const didYouMean = guess ? `<p class="suggestion">Did you mean <a href="#/${guess}">${PAGES[guess]}</a>?</p>` : '';
    body.innerHTML = `<h1 tabindex="-1">Page not found</h1>
      ${didYouMean}
      <p class="lede">That link doesn't lead to a page on this site. Here's what there is:</p>
      <ul class="contact-list">${links}</ul>`;
    panel.scrollTop = 0;
    setTitle('Page not found');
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
      setCurrent(null);
      // A page link that leads nowhere (#/projets, an old link): say so,
      // rather than silently showing the home view.
      if (location.hash.startsWith('#/') && location.hash.length > 2) {
        showNotFound(location.hash.slice(2).split('/')[0]);
        return;
      }
      hidePanel();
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

  panel.querySelector('.close').addEventListener('click', () => navigate(''));
  document.addEventListener('keydown', (e) => {
    // Escape closes the contact card first, if it's open (it closes itself).
    if (e.key === 'Escape' && current && !contactCardOpen()) navigate('');
  });
  window.addEventListener('hashchange', route);
  route();
}
