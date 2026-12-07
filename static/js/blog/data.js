// Loads published blog content (built by the publisher crate, served from the
// content bucket at content.<domain>). Responses are cached for the session.
//
// Where content comes from:
//   <meta name="content-base" content="https://content.example.com"> in index.html
//   ?content=/content-local  local preview only (scripts/preview-content.ps1)
//
// The override must be a same-site path. Post HTML is inserted into the page,
// so a link that pointed the site at someone else's server would let them
// inject content into it.

const params = new URLSearchParams(location.search);
const override = params.get('content');
const sameSitePath = (p) => typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && !p.includes('\\');

export const CONTENT_BASE = (
  sameSitePath(override)
    ? override
    : document.querySelector('meta[name="content-base"]')?.content || ''
).replace(/\/+$/, '');

/** The requested content doesn't exist (S3 answers 403 for missing keys). */
export class NotFoundError extends Error {}

const cache = new Map();

function getJson(path) {
  if (!cache.has(path)) {
    const request = fetch(`${CONTENT_BASE}/${path}`).then((r) => {
      if (r.status === 404 || r.status === 403) throw new NotFoundError(path);
      if (!r.ok) throw new Error(`HTTP ${r.status} loading ${path}`);
      return r.json();
    });
    cache.set(path, request);
    // Don't cache failures: a retry should actually retry.
    request.catch(() => cache.delete(path));
  }
  return cache.get(path);
}

/** Subjects in display order: {slug, name, description, color, count, feed}. */
export const loadSubjects = () => getJson('subjects.json').then((d) => d.subjects);

/**
 * The subjects to list: only those with posts, so a new blog doesn't show a
 * row of empty sections. (If nothing is published yet, all of them, so the
 * empty state still has its context.) Linking to an empty subject still works.
 */
export const listedSubjects = (subjects) => (subjects.some((s) => s.count > 0) ? subjects.filter((s) => s.count > 0) : subjects);

/** Every post's metadata, newest first. */
export const loadIndex = () => getJson('index.json').then((d) => d.posts);

/** One post: metadata plus rendered `html`. */
export const loadPost = (subject, slug) => getJson(`posts/${subject}/${slug}.json`);

/** RSS feed for one subject, or for everything. */
export const feedUrl = (subject) => `${CONTENT_BASE}/feeds/${subject || 'all'}.xml`;

/** "2026-12-05" → "5 December 2026" (dates are calendar dates: no time zone shifts). */
export function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
}

/** Escape text for safe insertion into HTML. */
export function esc(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

/** Accent colours come from subjects.toml; only allow plain colour values. */
export function safeColor(c) {
  return /^(#[0-9a-f]{3,8}|[a-z]+|(rgb|hsl)a?\([\d\s.,%]+\))$/i.test(c || '') ? c : 'var(--accent)';
}

/** "★★★★☆" for a 1–5 rating. */
export const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
