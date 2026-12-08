+++
title = "Analytics without cookies, on a site with a strict Content-Security-Policy"
date = 2026-12-10
summary = "I wanted to know whether anyone reads this site and which buttons they press, without a cookie banner, without tracking anyone across visits, and without loosening a Content-Security-Policy that forbids inline scripts. Here's the setup, in about 80 lines of JavaScript."
tags = ["web", "analytics", "privacy", "security"]
draft = true
+++
This site exists to get me contract work, so I want to know a few things:
how many people visit, which pages they read, and whether anyone clicks
"Get in touch" or downloads the résumé. I don't want to know who they are,
and I don't want a cookie banner between a recruiter and my experience page.

I used PostHog's web analytics, set up so that:

- **Nothing is stored in the browser.** No cookies, no `localStorage`.
- **The Content-Security-Policy stays strict**, with no inline scripts.
- **Hash routes count as real pages.** The interactive site lives at URLs
  like `/#/experience`.
- **Local and test copies send nothing.**

## No cookies, no banner

PostHog normally keeps an anonymous id in a cookie so it can recognise you
next week. One setting turns that off:

```js
posthog.init(token, {
  persistence: 'memory',      // ids live in memory and die with the tab
  respect_dnt: true,          // Do Not Track means nothing is sent
  disable_session_recording: true,
  disable_surveys: true,      // and don't download the surveys code
});
```

With ids in memory only, a visit is still counted and a visitor's path
through the site still makes sense, but nothing links today's visit to
tomorrow's. That costs me returning-visitor counts, which I don't need.
Nothing is stored on the visitor's device, so there's nothing to ask
consent for.

## The snippet the CSP won't run

PostHog's install instructions give you an inline `<script>` that builds a
small stub and loads the real library. This site's Content-Security-Policy
has no `'unsafe-inline'`, so that snippet is blocked, and I'm not going to
weaken the policy for analytics.

The stub is simple once you read it. `window.posthog` starts as an array.
Calls like `capture()` are pushed onto it, and when the library arrives, it
replays the queue. So the same stub lives in a module the policy already
allows (`/js/analytics.js`). It appends the library's `<script>` itself, and
the policy lists exactly two PostHog hosts: one for the script and one for
the events.

## Hash routes are pages too

The interactive site never changes `location.pathname`. Every page is a
fragment: `/#/about`, `/#/blog/technology/...`. Web analytics would count
all of them as `/`. Every page also has a plain copy at a real path
(`/about/`), built for search engines and link previews.

So automatic page views are off, and the module sends its own on load and
on every `hashchange`, mapping `/#/about` to `/about/`:

```js
export function virtualPath(loc = location) {
  const route = loc.hash.startsWith('#/')
    ? loc.hash.slice(2).split('?')[0].replace(/\/+$/, '') : '';
  return route ? `/${route}/` : loc.pathname;
}
```

Both versions of a page now add up to one line in the report, whichever way
the visitor arrived.

## The clicks that matter

Autocapture records every click, but as raw "clicked an `<a>` with this
text" events. For the handful I care about, one delegated listener sends
named events instead:

| Event | When |
|---|---|
| `contact_clicked` | any `mailto:` link |
| `resume_downloaded` | the résumé PDF |
| `email_copied` | the copy-email button |
| `profile_link_clicked` | LinkedIn or GitHub |

These chart directly, with no setup in the PostHog UI.

## Only production sends anything

The project token isn't in the repository. Each page has an empty
`<meta name="posthog-token">`. The Docker build fills it in from a CI
secret while it generates the plain pages, and the module does nothing
without a token. So my laptop and CI never
send anything to pollute the numbers.

Headless browsers are filtered out as bots by PostHog. That kept my own
automated checks out of the data too. The one time I wanted an event to
get through, to prove the setup end to end on the live site, I had to give
the test browser an ordinary user agent.

## What it doesn't do

It doesn't use session recordings, cross-visit tracking or fingerprinting,
and it doesn't identify anyone. Ad blockers will stop some of it, and
that's fine: I want the trend, not a census.
