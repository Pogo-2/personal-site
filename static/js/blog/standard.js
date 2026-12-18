// The standard blog view, inside the frosted side panel:
//   #/blog                       all posts
//   #/blog/<subject>             one subject's posts
//   #/blog/<subject>/<slug>      one post

import {
  loadSubjects, loadIndex, loadPost, feedUrl, formatDate, esc, safeColor, stars, NotFoundError, listedSubjects,
} from './data.js';
import { addCopyButtons } from '../code-copy.js';

/** After each post: who wrote it, and a way to hire Ben (readers often
 *  arrive from a shared link, knowing nothing else about the site). The
 *  plain post pages have the same box (scripts/build-pages.py). */
const AUTHOR_BOX = `<aside class="author-box" aria-label="About the author">
      <p>I'm <strong>Ben Germany</strong>, a senior backend engineer in Dallas, available for contract work.</p>
      <div class="cta">
        <a class="button primary" href="mailto:germanyben64@gmail.com?subject=Contract%20enquiry">Get in touch</a>
        <a class="button" href="#/experience">See my experience</a>
      </div>
    </aside>`;

/** Posts in this subject are open questions: invite answers (the link opens
 *  the contact card, js/contact.js). Same text in scripts/build-pages.py. */
const REPLY_SUBJECT = 'random-thoughts';
const replyPrompt = (post) => `<p class="reply-prompt">Have an answer, or a better question?
      <a href="mailto:germanyben64@gmail.com?subject=${esc(encodeURIComponent(`Re: ${post.title}`))}" data-contact>Email me</a>. I'd like to hear it.</p>`;

const BOOK_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 5.5C5.5 4 8.5 4 12 6c3.5-2 6.5-2 9-.5V19c-2.5-1.5-5.5-1.5-9 .5-3.5-2-6.5-2-9-.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 6v13.5" stroke="currentColor" stroke-width="1.6"/></svg>`;

/**
 * Render a blog route into `body`.
 * @param {HTMLElement} body
 * @param {{subject?: string, slug?: string}} route
 * @param {{readAsBook: () => void, isCurrent: () => boolean, setTitle: (t: string) => void}} hooks
 */
export async function renderStandard(body, route, hooks) {
  body.innerHTML = '<p class="blog-loading">Loading…</p>';
  try {
    const [subjects, posts] = await Promise.all([loadSubjects(), loadIndex()]);
    if (!hooks.isCurrent()) return;

    const subject = route.subject ? subjects.find((s) => s.slug === route.subject) : null;
    if (route.subject && !subject) {
      return message(body, hooks, 'Not found', "There's no such section of the blog.");
    }

    if (route.slug) {
      const post = await loadPost(route.subject, route.slug);
      if (!hooks.isCurrent()) return;
      renderPost(body, post, subject, posts, hooks);
    } else {
      renderList(body, subjects, subject, posts, hooks);
    }
  } catch (e) {
    if (!hooks.isCurrent()) return;
    if (e instanceof NotFoundError) {
      message(body, hooks, 'Not found', "This post doesn't exist, or has been unpublished.");
    } else {
      console.warn('blog:', e);
      message(body, hooks, 'Offline', "Couldn't load the blog. Check your connection and try again.", true);
      body.querySelector('[data-action="retry"]')?.addEventListener('click', () => renderStandard(body, route, hooks));
    }
  }
}

function bookToggle(hooks) {
  const button = document.createElement('button');
  button.className = 'view-toggle';
  button.type = 'button';
  button.title = 'Show the blog as a book';
  button.innerHTML = `${BOOK_ICON}<span>Read as a book</span>`;
  button.addEventListener('click', hooks.readAsBook);
  return button;
}

function header(title, hooks) {
  const head = document.createElement('header');
  head.className = 'blog-head';
  head.innerHTML = `<h1 tabindex="-1">${esc(title)}</h1>`;
  head.append(bookToggle(hooks));
  return head;
}

function tabs(subjects, active, posts) {
  const nav = document.createElement('nav');
  nav.className = 'subject-tabs';
  nav.setAttribute('aria-label', 'Subjects');
  const tab = (href, label, count, color, current) =>
    `<a href="${href}" style="--subject: ${safeColor(color)}"${current ? ' aria-current="page"' : ''}>${esc(label)}<span class="count">${count}</span></a>`;
  nav.innerHTML =
    tab('#/blog', 'All', posts.length, null, !active) +
    subjects.map((s) => tab(`#/blog/${s.slug}`, s.name, s.count, s.color, active?.slug === s.slug)).join('');
  return nav;
}

function postCard(post, subjects, showSubject) {
  const s = subjects.find((x) => x.slug === post.subject);
  const bits = [
    showSubject && s ? `<span class="subject-chip">${esc(s.name)}</span>` : '',
    `<time datetime="${esc(post.date)}">${esc(formatDate(post.date))}</time>`,
    `${post.reading_minutes} min read`,
    post.draft ? '<span class="draft">Draft</span>' : '',
  ].filter(Boolean);
  const rating = post.book?.rating
    ? `<p class="book-line">${esc(post.book.title)}${post.book.author ? ` · ${esc(post.book.author)}` : ''} <span class="stars" role="img" aria-label="Rated ${post.book.rating} out of 5">${stars(post.book.rating)}</span></p>`
    : '';
  return `
    <article class="card post-card" style="--subject: ${safeColor(s?.color)}">
      <p class="meta">${bits.join(' · ')}</p>
      <h2><a href="#/blog/${esc(post.subject)}/${esc(post.slug)}">${esc(post.title)}</a></h2>
      ${rating}
      <p>${esc(post.summary)}</p>
    </article>`;
}

function renderList(body, subjects, subject, allPosts, hooks) {
  const posts = subject ? allPosts.filter((p) => p.subject === subject.slug) : allPosts;
  const title = subject ? subject.name : 'Blog';
  hooks.setTitle(subject ? `${subject.name} · Blog` : 'Blog');

  body.replaceChildren(header(title, hooks), tabs(listedSubjects(subjects), subject, allPosts));

  const intro = document.createElement('p');
  intro.className = 'subject-intro';
  intro.innerHTML = `${esc(subject ? subject.description : 'Everything, newest first. Pick a subject to see only that.')}
    <a class="rss" href="${esc(feedUrl(subject?.slug))}" title="Follow ${esc(subject ? subject.name : 'everything')} in a feed reader">RSS</a>`;
  body.append(intro);

  const list = document.createElement('div');
  list.className = 'cards post-list';
  list.innerHTML = posts.length
    ? posts.map((p) => postCard(p, subjects, !subject)).join('')
    : `<p class="empty">Nothing published${subject ? ` in ${esc(subject.name)}` : ''} yet.</p>`;
  body.append(list);
  focusTop(body);
}

function renderPost(body, post, subject, allPosts, hooks) {
  hooks.setTitle(post.title);
  const inSubject = allPosts.filter((p) => p.subject === post.subject);
  const i = inSubject.findIndex((p) => p.slug === post.slug);
  const newer = i > 0 ? inSubject[i - 1] : null;
  const older = i >= 0 && i < inSubject.length - 1 ? inSubject[i + 1] : null;
  const link = (p, label) =>
    p ? `<a href="#/blog/${esc(p.subject)}/${esc(p.slug)}" rel="${label === 'Newer' ? 'prev' : 'next'}"><span>${label}</span>${esc(p.title)}</a>` : '<span></span>';

  const book = post.book
    ? `<div class="book-info"><span class="book-title">${esc(post.book.title)}</span>${post.book.author ? `<span> by ${esc(post.book.author)}</span>` : ''}${
        post.book.rating ? ` <span class="stars" role="img" aria-label="Rated ${post.book.rating} out of 5">${stars(post.book.rating)}</span>` : ''}</div>`
    : '';

  body.replaceChildren();
  const article = document.createElement('div');
  article.className = 'blog-post';
  article.style.setProperty('--subject', safeColor(subject?.color));
  article.innerHTML = `
    <nav class="crumbs"><a href="#/blog/${esc(post.subject)}">← ${esc(subject?.name || 'Blog')}</a></nav>
    <header class="post-head">
      <p class="meta"><time datetime="${esc(post.date)}">${esc(formatDate(post.date))}</time> · ${post.reading_minutes} min read${post.draft ? ' · <span class="draft">Draft</span>' : ''}</p>
      <h1 tabindex="-1">${esc(post.title)}</h1>
      ${book}
    </header>
    <div class="post-body"></div>
    ${post.draft ? '' : /* the plain copy of this post (scripts/build-pages.py), which previews properly when shared */
      `<p class="share-line">Share this post: <a class="share-link" href="/blog/${esc(post.subject)}/${esc(post.slug)}/">bengermany.com/blog/${esc(post.subject)}/${esc(post.slug)}/</a>
        <button class="copy-button" type="button" aria-live="polite" data-share="https://bengermany.com/blog/${esc(post.subject)}/${esc(post.slug)}/" data-title="${esc(post.title)}">Share</button></p>`}
    ${post.subject === REPLY_SUBJECT ? replyPrompt(post) : ''}
    ${AUTHOR_BOX}
    ${newer || older ? `<nav class="post-nav" aria-label="More in ${esc(subject?.name || 'this subject')}">${link(newer, 'Newer')}${link(older, 'Older')}</nav>` : ''}`;
  // The publisher has already rendered the Markdown and escaped any raw HTML.
  article.querySelector('.post-body').innerHTML = post.html;
  // Code blocks scroll sideways: make them focusable so keyboard users can scroll them too.
  article.querySelectorAll('.post-body pre').forEach((pre) => { pre.tabIndex = 0; });
  addCopyButtons(article);
  // In-post anchors (footnotes) scroll within the post instead of changing the route.
  article.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a || a.getAttribute('href').startsWith('#/')) return;
    e.preventDefault();
    const id = decodeURIComponent(a.getAttribute('href').slice(1));
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // A heading's "#": also copy a link to that section of the plain post
    // page (the hash here is the router's, so it can't hold a section).
    if (a.classList.contains('heading-anchor') && !post.draft) {
      const url = `${location.origin}/blog/${post.subject}/${post.slug}/#${encodeURIComponent(id)}`;
      navigator.clipboard?.writeText(url).then(() => {
        a.textContent = 'Link copied';
        a.classList.add('copied');
        setTimeout(() => { a.textContent = '#'; a.classList.remove('copied'); }, 1600);
      }, () => {});
    }
  });
  const toggle = bookToggle(hooks);
  toggle.classList.add('floating');
  body.append(toggle, article);
  focusTop(body);
}

function message(body, hooks, title, text, retry = false) {
  hooks.setTitle(title);
  body.replaceChildren(header(title, hooks));
  const p = document.createElement('div');
  p.innerHTML = `<p>${esc(text)}</p>${retry ? '<p><button class="text-button" type="button" data-action="retry">Try again</button></p>' : ''}
    <p><a href="#/blog">Back to the blog</a></p>`;
  body.append(p);
  focusTop(body);
}

function focusTop(body) {
  body.closest('.panel')?.scrollTo({ top: 0 });
  body.querySelector('h1')?.focus({ preventScroll: true });
}
