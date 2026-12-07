# TODO

This is the working backlog for making bengermany.com sell Ben for contract
backend work. Background is in `docs/strategy.md` and
`docs/information-architecture.md`.

How it's used:

- This file lives on the `docs/roadmap` branch, and feature PRs never touch it.
- Each feature is a PR from a `feat/*` or `fix/*` branch off `main`.
- Nothing is merged without Ben, because merging to `main` deploys.

## P0: before applications go out

- [ ] `fix/remove-test-post`: unpublish the live test blog post ("somthing somthing…")
- [ ] `feat/hero`: real headline, value line, availability, call-to-action buttons; visible before the landscape renders
- [ ] `feat/visible-nav`: a visible header nav (Experience, Projects, Services, About, Blog, Resume), responsive
- [ ] `feat/about`: real About copy with contact links (email, LinkedIn, GitHub)
- [ ] `feat/experience`: Experience page (roles, achievements, skills, education)
- [ ] `feat/resume`: printable Resume page and PDF download (no phone number)
- [ ] `feat/projects`: case-study cards, replacing the placeholder card
- [ ] `feat/services`: "Hire me" page (offerings, engagement model, contact)
- [ ] `feat/seo-meta`: description/OG/Twitter tags, OG image, favicon, robots.txt, sitemap, JSON-LD
- [ ] `feat/fallback`: usable site without WebGL2; `<noscript>` summary

## P1: polish and reach

- [ ] Crawlable content: static HTML of each page, so search engines and link previews see real text
- [ ] Accessibility/contrast pass (text over bright fog, focus order, skip link)
- [ ] Mobile pass (hero, panel, book view at 390px)
- [ ] Contact: copy-email button, `mailto` with a subject
- [ ] Draft technical blog posts (`draft = true`): LLM gateway with failover; a hand-rolled Rust HTTP server; real-time terrain in wasm/WebGL
- [ ] CI: `cargo fmt --check` and publisher tests in deploy.yml; PR template
- [ ] Analytics on call-to-action clicks (resume download, contact)

## P2: later

- [ ] Testimonials section (needs quotes)
- [ ] Per-company hero variants (`?for=<company>`)
- [ ] Uses / now page

## Needs Ben

- [ ] Review and merge PRs (merging to main deploys the site)
- [ ] Merge `fix/remove-test-post`, and check that publish-content ran
- [ ] Confirm availability wording: contract type (1099 / C2C / W-2 contract), remote vs on-site, start date, hours
- [ ] Rates: list them, or leave them off (currently off)
- [ ] Recommendations or quotes for testimonials; a headshot if wanted
- [ ] Review and publish the draft blog posts
- [ ] GitHub profile: profile README, pin the best repos, archive old school/FTC repos
- [ ] LinkedIn: align the headline and About section with the site's messaging
