// The 404 page (404.html, served for any path that doesn't exist): suggest the
// closest real page, taken from the sitemap, so it covers blog posts too.
import { closest } from './suggest.js';

async function suggest() {
  const slot = document.getElementById('suggestion');
  if (!slot) return;
  try {
    const xml = await (await fetch('/sitemap.xml')).text();
    const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
    const match = closest(location.pathname, paths);
    if (!match) return;
    const link = document.createElement('a');
    link.href = match;
    link.textContent = `${location.host}${match}`;
    slot.append('Did you mean ', link, '?');
    slot.hidden = false;
  } catch {
    // No sitemap (offline, local copy): the page works without a suggestion.
  }
}

suggest();
