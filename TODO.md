# TODO

This is the working backlog for making bengermany.com sell Ben for contract
backend work. Background is in `docs/strategy.md` and
`docs/information-architecture.md`.

How it's used:

- This file lives on the `docs/roadmap` branch, and feature PRs never touch it.
- Each feature is a PR from a `feat/*` or `fix/*` branch into **`develop`**. Some PRs are stacked on #3.
- Nothing is merged without Ben. Merging `develop` into `main` deploys everything in one build.

## P0: before applications go out

- [x] `fix/remove-test-post` (#2): unpublish the live test blog post ("somthing somthing…")
- [x] `feat/hero-nav` (#3): real headline, value line, availability, call-to-action buttons; visible before the landscape renders
- [x] `feat/hero-nav` (#3): a visible header nav (Experience, Projects, Services, About, Blog, Resume), responsive
- [x] `feat/about` (#6): real About copy with contact links (email, LinkedIn, GitHub)
- [x] `feat/experience` (#4): Experience page (roles, achievements, skills, education)
- [x] `feat/resume` (#5): printable Resume page and PDF download (no phone number)
- [x] `feat/projects` (#7): case-study cards, replacing the placeholder card
- [x] `feat/services` (#8): "Hire me" page (offerings, engagement model, contact)
- [x] `feat/seo-meta` (#9): description/OG/Twitter tags, OG image, favicon, robots.txt, sitemap, JSON-LD
- [x] `feat/fallback` (#10, stacked on #3): usable site without WebGL2 / after a slow load; `<noscript>` hero

## P1: polish and reach

- [x] Crawlable content: plain copies of each page at `/about/`, `/experience/`, ... built at image build time, plus the sitemap (#19)
- [x] Show text sooner after load (#14); header and hero contrast scrims (#3)
- [x] Accessibility: axe audit, with the closed panel made inert and controls put in landmarks (#20); resume `main` landmark (#5)
- [x] First mobile/layout pass: nav vs book toolbar, header backing on phones, sound button (#11); see **Mobile device compatibility** for the rest
- [x] Contact: copy-email buttons on About and Resume, `mailto` with a subject, tagged per company by `?for=` (#42)
- [ ] Draft technical blog posts (`draft = true`): ~~real-time terrain performance~~ (#13); a hand-rolled Rust HTTP server; LLM gateway with failover (needs Ben's details)
- [x] CI: fmt, workspace tests, `scripts/check-site.py` (links, no phone numbers), PR template (#12)
- [x] Analytics on call-to-action clicks: `contact_clicked`, `resume_downloaded`, `email_copied`, `profile_link_clicked` (#69)

## Ben's feedback (2026-12-07)

- [x] Resume shown twice on the home screen: the hero button was removed (#29)

- [x] **Blog is empty even though the two posts were approved.** Published by #28 (live since release #31). They're still `draft = true`, and publishing only happens from `main`. Fix: set `draft = false` on both posts, then they publish when the content reaches `main` (publish-content.yml runs on `content/**`, without redeploying the site). Highest priority: recruiters see "Nothing published yet."
- [x] **"Normal view" does nothing in the blog's book view.** Fixed in #30: the header was swallowing the toolbar's clicks (live since #31). Reproduce, find out why the toggle doesn't switch views, and fix it (plus a regression check).
- [x] **The book doesn't fit the background.** Re-paletted from the landscape in #32. The cream paper and dark leather book look pasted onto the misty green landscape. Restyle it to belong: paper and edges tinted to the scene's palette, frosted glass like the panels, a softer shadow, and a matching toolbar.
- [x] **Add a few seagulls, kept cheap.** Done in #33: 6/5/0 by preset, one instanced draw, no measurable cost. A handful (3–6) of small gulls gliding and occasionally flapping over the sea and cliffs, in the scene's lighting and mist. Constraints: one instanced draw call, no new textures (shaded in the shader), animation in the vertex shader, culled when off screen, skipped on the `low` preset or under reduced motion, and no measurable frame-time cost.

## Mobile device compatibility

Recruiters often open links on their phones. So far the site has been checked only at a 390×844 window in desktop Edge, which is not a real phone.

- [ ] **Real-device pass**: iPhone Safari (iOS 17+), Android Chrome on a mid-range phone, and an iPad. Check load time, frame rate and heat/battery after 2 minutes, and that the text is readable.
- [x] **Landscape on phones**: `low` preset and 24 fps on phones (#24). Still to check on a real device:
  - Use the `low` quality preset on phones (coarse pointer + small screen), not only `medium`.
  - Lower the frame cap (for example 20 fps).
  - Pause rendering when the tab is hidden or the page is scrolled away, if that isn't done already.
  - Watch wasm and WebGL memory limits on iOS Safari (tabs get killed when they use too much).
- [x] **Viewport height** (#24): use `100dvh` / `svh` instead of `100vh`, so the hero buttons and the book controls aren't hidden behind the iOS Safari toolbar.
- [x] **Safe areas** (#24): add `viewport-fit=cover` and `env(safe-area-inset-*)` padding for the header, the hero and the sound button on notched phones.
- [x] **Touch** (already handled: the canvas sets `-webkit-touch-callout: none` and `touch-action: none`, and the hint is hidden on `pointer: coarse`):
  - Press-and-hold for the radial menu clashes with iOS's long-press callout and text selection. Check `-webkit-touch-callout: none` and that a press-and-hold never triggers a page action by accident.
  - The visible nav is the primary navigation on phones. Consider hiding the "click and hold" hint and the radial menu on touch.
- [x] **Nav on phones** (#24: one row, everything fits at 390 px+, scrolls with a fade on narrower phones): it currently wraps to two rows (Resume drops to the second row). Options: a compact single row with horizontal scroll, or a menu button.
- [x] **Tap targets** (#24, measured 44–45 px): at least 44×44 px for nav links, buttons, the × close button and the sound button.
- [ ] **Audio**: check that iOS's mute switch and autoplay rules leave the sound toggle in a sensible state.
- [x] **Landscape orientation** on phones (#38: compact hero under 30rem tall; the hero now clears the header by 66–93 px): the hero shouldn't overflow, and the panel and book should be usable.
- [x] **Blog book view on phones** (checked at 390×844: fits, 44 px controls, toolbar works since #30): swiping, the single-page layout and the toolbar position (#11 hides the nav while the book is open).
- [ ] **Resume PDF on phones**: served as `application/pdf` since rust_http_server#1; still to check on a real phone that it opens inline.

## Post-quantum encryption

- [x] **VoiceChat: hybrid post-quantum key exchange.** Merged (Pogo-2/VoiceChat#1).
  - Sender keys are sealed with X25519 + ML-KEM-768 (FIPS 203, RustCrypto `ml-kem`), combined X-Wing style. Only the hybrid format is accepted, so there's no downgrade.
  - 7 tests: round trip, only the recipient can unseal, tampering with either half fails, the classical-only format is rejected.
  - Still to do: the QUIC `X25519MLKEM768` TLS group (needs rustls `aws-lc-rs`), and ML-DSA signatures once `KeyDistribute` is signed.
  - Once merged: add "post-quantum" to the VoiceChat project card, and write a blog post about it.
- [x] **Site: post-quantum TLS check** (checked 2026-12-07 with OpenSSL 3.5):
  - `content.bengermany.com` (CloudFront) **already negotiates `X25519MLKEM768`** over TLS 1.3. ✅
  - `bengermany.com` offered only **TLS 1.2** straight from the Lightsail endpoint. Since 2026-12-08 it goes through Cloudflare's proxy and **negotiates `X25519MLKEM768` over TLS 1.3**. ✅

## Next up

- [x] Rust listed among Ben's languages across the site, resume, PDF and profile copy (#25)
- [ ] Real-device mobile pass (iPhone Safari, Android Chrome)

- [x] `test-env.ps1` runs `build-pages.py`
- [x] Copy-email button and `mailto` subject on every contact link
- [x] axe (WCAG 2.1 AA + best practice) on the merged develop, 2026-12-07: no violations on the home screen, `#/about`, `#/experience`, `#/blog`, every plain page and the 404 page. Lighthouse needs Node (not installed); local timings instead: home first paint 1.0 s, plain pages under 0.1 s

- [x] Plain, shareable blog post pages at `/blog/<subject>/<slug>/` (#50), RSS links to them (#52), and a "Share this post" link (#53)
- [x] axe clean on every plain page, the blog pages and the 404 (#51)
- [x] Strict CSP on the plain pages (no scripts)

## Customer experience (overnight 2026-12-08)

All merged into `develop`; deployed by release #84 (#77–#101).

- [x] Blog: "Current events" became "Random thoughts & questions" (#77), and those posts end with an invitation to reply (#90)
- [x] Text over the fog meets 4.5:1: nav, availability line, menu hint, panel dates (#78); the pill wraps for long `?for=` greetings (#86)
- [x] "Get in touch" opens a contact card (copy email, open mail app, LinkedIn, résumé) instead of a bare `mailto:` (#79), on the plain pages too (#80)
- [x] Phones show the text at once and fade the landscape in: readable at ~2.0 s instead of ~4.5 s on an emulated mid-range phone (#81)
- [x] Author box after every post; book-view landmark, contrast and code-block keyboard fixes (#82)
- [x] Cloudflare's email obfuscation was hiding the address as "[email protected]" (#83)
- [x] Versioned script and stylesheet URLs, so a CDN browser cache can't mix old scripts with new pages (#87)
- [x] Focus ring follows round buttons (#88)
- [x] Each post gets its own social preview image (#89)
- [x] Pages get preview images too (#93); fixes from a code review of the release (#95)
- [x] Plain subject pages `/blog/<subject>/` (#96), breadcrumb structured data (#97), subject tab titles in the book view (#98)
- [x] RSS: self link, `lastBuildDate`, subject feeds link their page (#100)
- [x] Résumé favicon 404 (#92); sound button no longer covers panel text on laptops (#94)
- [x] Respect the visitor's text size; scale up on big monitors (#101)
- [x] Checked with no changes needed: iPad portrait/landscape, 1366×768 and 1280×720 laptops, 320 px reflow (WCAG 1.4.10), reduced motion, keyboard focus, and a full regression of the release build
- [ ] Ideas not started:
  - testimonials (needs quotes);
  - a "book a call" link (needs a calendar link from Ben);
  - per-subject preview images for `/blog/<subject>/`;
  - checks on real phones (see Mobile device compatibility)

## P2: later

- [ ] Testimonials section (needs quotes)
- [x] Per-company links: `?for=<company>` (#42). Use `https://bengermany.com/?for=CompanyName` in applications
- [ ] Uses / now page

## Also opened

- #44 a real 404 page, served by Pogo-2/rust_http_server#6 (stacked on #5, which is stacked on #4: merge #4, then #5, then #6)
- #45 draft post "Making my voice chat app quantum-safe" (`draft = true`; publish after VoiceChat#1 merges)

- #41 gzip copies at build time (needs a Docker build check), with Pogo-2/rust_http_server#5 serving them (stacked on #4, ETags/304s). First visit goes from 225 KB to 78 KB
- #40 the blog lists only subjects that have posts
- Pogo-2/VoiceChat#2: caps control-message size (the relay could be made to allocate 4 GiB)

- #16 `scripts/test-env.ps1`: run all open PRs merged together locally, without Docker (`-ServerPrs` includes the server PRs)
- #18 Content-Security-Policy (tested on every page and in both blog views, with no violations)
- Pogo-2/rust_http_server#2: connection limit, timeouts, request-size cap (DoS hardening)
- Pogo-2/rust_http_server#3: security headers (HSTS, Referrer-Policy, X-Frame-Options, Permissions-Policy, COOP)

- Pogo-2/rust_http_server#1: serve `.xml`, `.pdf`, `.webmanifest` and `.woff2` with their correct content types (needed for the sitemap and the resume PDF)

## Needs Ben

- [ ] **Merge release #84 first thing.** Since the Cloudflare proxy went on, the live About page shows "[email protected]" (fixed by #83). An immediate alternative needs no deploy: Cloudflare → Scrape Shield → **Email Address Obfuscation: Off**

- [x] Overnight PRs merged 2026-12-07 (personal-site #35, #41; rust_http_server #4; VoiceChat #1)
- [ ] **Decide: rewrite personal-site history to purge Ben's phone number.** It was the example in a `scripts/check-site.py` comment from commit 31fb3ca (PR #12) until #56. The repo is public. A rewrite means force-pushing `main` and `develop`, and GitHub support can purge the cached PR #12 diff
- [x] Releases #54 and #68 deployed (2026-12-08), with rust_http_server #7 and #8. Checked live: gzip, ETags, the styled 404 page (status 404), security headers, PDF and sitemap content types, and PostHog. Events reach PostHog (`/e/` returns 200); no cookies or localStorage; headless browsers are filtered out as bots
- [ ] **Merge, in order:**
  1. ~~rust_http_server#9 and #10~~ merged 2026-12-08 (both on main, image published). They take effect when release #84 redeploys the site: visitor IPs in the logs (`TRUSTED_PROXY_HOPS=2`) and `www.bengermany.com` → 301 to `bengermany.com`. Also rust_http_server#11 (README link fix)
  2. ~~VoiceChat#3 and #2~~ merged 2026-12-08. #2 was rebased onto the post-quantum change, and its limit raised from 256 KiB to 1 MiB, because 100 peers with ML-KEM keys encode to ~262 KB. CI passes on master
  3. redfin_Neighborhood_browser#1 (README setup steps and requirements filename)
- [ ] Publish the post-quantum post (`content/technology/2026-12-08-post-quantum-voice-chat.md`, set `draft = false`) now that VoiceChat#1 is in
- [ ] VoiceChat: `futures` and `tracing-subscriber` are reported as unused dependencies of `voicechat-core`. Remove them?
- [ ] Use `https://bengermany.com/?for=CompanyName` links in applications (#42)

- [x] Cloudflare proxy on (2026-12-08): `bengermany.com` now negotiates **TLS 1.3 with `X25519MLKEM768`** (checked with OpenSSL 3.5), the site, analytics and the landscape work through it, `terraform.tfvars` has `cloudflare_proxied = true`, and the repo variable `TRUSTED_PROXY_HOPS=2` is set
- [ ] **Cloudflare: Caching > Configuration > Browser Cache TTL → "Respect Existing Headers".** It's currently overriding the server's `no-cache` with `max-age=14400` on JS, CSS and images, so after a deploy a returning visitor can get new HTML with up-to-4-hour-old scripts. The API token can't change zone settings

- [x] Release #23 (develop → main) deployed 2026-12-07: all pages, `/about/` etc., the PDF, the sitemap and the security headers are live
- [x] Availability and engagement wording confirmed by Ben (markers removed in #8 and #22)
- [ ] Rates: list them, or leave them off (currently off)
- [ ] Recommendations or quotes for testimonials; a headshot if wanted
- [ ] GitHub profile: profile README, pin the best repos, archive old school/FTC repos (copy ready in `docs/profiles.md`)
- [ ] LinkedIn: align the headline and About section with the site's messaging (copy ready in `docs/profiles.md`)
- [x] VoiceChat: crates renamed to `voicechat-*` throughout history and force-pushed; description added; linked from Projects (#22)
- [ ] Re-check the link preview after deploying (LinkedIn Post Inspector)
