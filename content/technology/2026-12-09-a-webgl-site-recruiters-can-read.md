+++
title = "A WebGL site that recruiters, search engines and LinkedIn can read"
date = 2026-12-09
summary = "This site is a single page with a WebGL landscape and pages that slide over it, which looks good and is invisible to search engines and link previews. Here's how it also serves a plain, fast copy of every page and post, without giving up the landscape."
tags = ["web", "seo", "accessibility", "security", "python"]
draft = true
+++
The home page of this site is a WebGL landscape rendered from Rust compiled
to WebAssembly. Pages open in a panel over it at URLs like `/#/experience`,
and the blog is a book you page through. I like it. But a portfolio site has
a job to do, and for most of the people it's for, the landscape gets in the
way:

- **Search engines** see one page. Everything after the `#` is never sent to
  the server, so `/#/experience` and `/#/projects` are the same URL to a
  crawler.
- **Link previews** (LinkedIn, Slack, iMessage) fetch the URL, read the
  `<meta>` tags and run no JavaScript. Every link to a blog post previewed as
  the home page.
- **People in a hurry** (a recruiter on a phone, say) want the text now, not
  after a landscape loads.

Here's what I did about it, without giving up the landscape.

## A plain copy of every page

The page content lives in HTML fragments (`static/pages/about.html` and so
on) that the single-page app loads into its panel. A small Python script,
`build-pages.py`, runs at image build time and wraps each fragment in a
complete, ordinary page at `/about/`, `/experience/` and so on, each with its
own title, description, canonical URL and Open Graph tags. Links between
pages are rewritten (`#/projects` becomes `/projects/`), and every page links
back to its interactive version.

The copies are generated, never committed, so the fragments stay the single
source of truth. A `sitemap.xml` built alongside them lists every URL.

## A plain copy of every blog post

Posts are Markdown, turned into JSON by a Rust publisher and served from S3
through CloudFront. The interactive blog fetches that JSON. Crawlers don't.

So the image build now runs the same publisher on the same Markdown and hands
its output to `build-pages.py`, which writes `/blog/<subject>/<slug>/` for
every published post (drafts are left out). Each page gets:

- `og:type = article` and `article:published_time`, so link previews show the
  post's own title and summary;
- `BlogPosting` structured data (JSON-LD), so search engines know who wrote
  it and when;
- a `<lastmod>` date in the sitemap.

The RSS feed links to these pages too, but each item keeps its original
`guid`, so existing subscribers don't see every post again as new. Both blog
views now end with a "Share this post" link to the plain page.

## Strict, because they can be

The plain pages run no JavaScript at all (JSON-LD is data, not script), so
they get a much stricter Content-Security-Policy than the interactive site:

```text
default-src 'none'; style-src 'self'; img-src 'self' data: https://content.bengermany.com;
font-src 'self'; base-uri 'none'; form-action 'none'
```

If anything ever slipped a `<script>` into one of them, the browser would
refuse to run it.

## Checked in CI, not at deploy time

Generated pages are easy to break without noticing, so CI builds them exactly
as the Docker build does and then checks them: the JSON-LD must parse, and
every link to another page on the site must resolve to a real file. An axe
accessibility audit of every plain page came back clean after two small fixes
(an empty table header and a few links outside any landmark).

The same CI step also scans every text file in the repository for anything
that looks like a phone number: the site is public, and so is the repo.

## And the landscape loads faster too

While I was looking at what a first visit costs, two small changes helped the
interactive site:

- The blog's book stylesheet was a render-blocking `<link>` on every visit,
  though only the book uses it. It now loads when the book opens.
- The landscape's WebAssembly only started downloading after `main.js` had
  run. A `<link rel="preload">` and `modulepreload` hints for the module
  graph start everything at once: locally, `scene.wasm` now starts at 18 ms
  instead of 88 ms, and on a phone that's several round trips saved.

## The result

Every page and post now has a plain URL that loads instantly, previews
properly when shared, can be indexed, and passes an accessibility audit. The
landscape is still there for anyone who opens the home page. If you're
reading this as a plain page, that's the point.
