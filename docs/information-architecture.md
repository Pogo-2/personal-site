# Information architecture

## Pages

| Route | Page | Purpose |
| --- | --- | --- |
| `#/` | Home (hero over the landscape) | 30-second pitch, call-to-action buttons |
| `#/about` | About | Who Ben is, how he works, contact links |
| `#/experience` | Experience | Roles and achievements, skills, education (resume as a web page) |
| `#/projects` | Projects | Case studies: problem → approach → result |
| `#/services` | Hire me | What Ben offers contract clients, how an engagement works |
| `#/resume` | Resume | Printable one-page resume, plus PDF download |
| `#/blog/...` | Blog | Write-ups (existing book and standard views) |

Contact details live on About, Services and Resume. The calls to action everywhere
point to `mailto:` and the PDF.

## Navigation

There are three entry points, and they must stay in sync:

1. **Visible header nav** (new): links to Experience, Projects, Services, About,
   Blog and Resume. On narrow screens it collapses into a compact row or menu.
2. **Radial menu** (`MENU_ITEMS` in `static/js/main.js`): kept as the signature
   interaction.
3. **`sr-only` nav** in `index.html`: it may be merged into the visible nav once
   that one exists.

Adding a page means three changes:

- create `static/pages/<name>.html`;
- add it to `PAGES` in `static/js/pages.js`;
- add it to `MENU_ITEMS` and to the nav in `index.html`.

## When the landscape can't render

If WebGL2 is missing or fails, the site must still work. It falls back to a
static background, and the nav, hero and pages keep working. A `<noscript>` block
carries the summary and contact details.
