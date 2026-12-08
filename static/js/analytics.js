// PostHog web analytics: page views, clicks (autocapture), and named events
// for the calls to action (contact card, email, résumé download, copy email).
//
// - Only runs when the page has a project token in
//   <meta name="posthog-token" content="phc_...">. The image build fills it
//   in from the POSTHOG_PROJECT_TOKEN secret (scripts/build-pages.py), so
//   local and test copies of the site send nothing.
// - No cookies or local storage: PostHog keeps its ids in memory, so a visit
//   is counted without tracking anyone across visits, and no consent banner
//   is needed.
// - The interactive site's pages are hash routes (/#/experience), which web
//   analytics would all count as "/". Each route is recorded as the matching
//   plain page path (/experience/), so both versions of a page add up.

import { contactCardSupported } from './contact.js';

const API_HOST = 'https://us.i.posthog.com';
const ASSET_HOST = 'https://us-assets.i.posthog.com';

/** "/#/blog/technology/x" -> "/blog/technology/x/"; plain paths unchanged. */
export function virtualPath(loc = location) {
  const route = loc.hash.startsWith('#/') ? loc.hash.slice(2).split('?')[0].replace(/\/+$/, '') : '';
  return route ? `/${route}/` : loc.pathname;
}

export function initAnalytics() {
  const token = document.querySelector('meta[name="posthog-token"]')?.content?.trim();
  if (!token || !token.startsWith('phc_')) return;

  // PostHog's loader stub, as in their snippet (minus the inline script our
  // Content-Security-Policy doesn't allow): calls made before the library
  // arrives are queued on the array, and array.js replays them when it loads.
  const ph = [];
  ph.__SV = 1;
  ph._i = [];
  ph.init = (key, config, name) => ph._i.push([key, config, name]);
  for (const name of ['capture', 'register', 'identify', 'reset', 'opt_out_capturing', 'opt_in_capturing']) {
    ph[name] = (...args) => ph.push([name, ...args]);
  }
  window.posthog = ph;
  ph.init(token, {
    api_host: API_HOST,
    persistence: 'memory', // no cookies, no localStorage
    capture_pageview: false, // sent below, with the hash route as the path
    capture_pageleave: true,
    autocapture: true,
    disable_session_recording: true,
    disable_surveys: true, // not used; saves loading surveys.js
    respect_dnt: true,
  });

  const pageview = () => {
    const path = virtualPath();
    window.posthog.capture('$pageview', {
      $current_url: location.origin + path + (location.search || ''),
      $pathname: path,
    });
  };

  const script = document.createElement('script');
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.src = `${ASSET_HOST}/static/array.js`;
  document.head.append(script);

  pageview();
  window.addEventListener('hashchange', pageview);

  // The clicks that matter for hiring, as named events, so they can be
  // charted directly (autocapture records them too, but only as raw clicks).
  document.addEventListener('click', (e) => {
    const name = ctaEvent(e.target, e);
    if (name) window.posthog.capture(name, { $pathname: virtualPath() });
  }, { capture: true });
}

/** The named event for a click on a call to action, or null. */
export function ctaEvent(target, click = {}) {
  const el = target?.closest?.('a, button');
  if (!el) return null;
  if (el.matches('[data-copy]')) return 'email_copied';
  const href = el.getAttribute('href') || '';
  if (href.startsWith('mailto:')) {
    // A "Get in touch" button opens the contact card (js/contact.js) instead.
    // (Not for modified clicks: those follow the link, as in contact.js.)
    const modified = click.ctrlKey || click.metaKey || click.shiftKey || click.altKey || (click.button ?? 0) !== 0;
    const opensCard = el.matches('.button, [data-contact]') && !el.closest('#contact-card')
      && document.getElementById('contact-card') && contactCardSupported() && !modified;
    return opensCard ? 'contact_card_opened' : 'contact_clicked';
  }
  if (/\.pdf($|[?#])/i.test(href)) return 'resume_downloaded';
  if (/linkedin\.com|github\.com/i.test(href)) return 'profile_link_clicked';
  return null;
}
