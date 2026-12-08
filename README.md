# personal-site

A personal website set in a real-time 3D landscape of the Scottish coast: a
misty glen, rolling hills, and a basalt sea cliff with a waterfall. The
landscape is generated in WebAssembly (Rust) and rendered with WebGL. Pages
open over it from a game-style radial menu, with nature sounds in the
background.

This repo is **content only**. It's served by
[`rust_http_server`](../rust_http_server), which knows nothing about this
site: it serves whatever folder its `STATIC_DIR` setting points at, here
`static/`.

## Layout

```
static/               # everything the browser gets (this is the site)
  index.html          # page shell: site name, header nav, hero
  pages/              # content of the Projects and About pages
  css/site.css        # site styles: white fade-in, header, page panel, menu
  js/main.js          # loads the wasm, uploads to WebGL, render loop
  js/pages.js         # page navigation (#/about etc.)
  js/blog/            # the blog: data loading, standard view, book view
  css/book.css        # the book view
  js/radial.js        # the press-and-drag radial menu
  js/audio.js         # background nature sounds (streamed, crossfaded loop)
  js/terrain-worker.js# builds terrain rows in parallel Web Workers
  js/shaders.js       # GLSL: terrain, grass, sea, sky, mist, fog, grading
  js/gl.js            # WebGL + matrix helpers
  js/contact.js       # the "Get in touch" card and Copy email buttons
  js/analytics.js     # PostHog web analytics (cookieless; only with a token)
  img/og-bg.jpg       # clean landscape behind the generated preview images
  audio/              # 15-minute ambience loop (Opus/WebM + AAC fallback)
  scene.wasm          # build output (not committed), see below
scene/                # the landscape generator, compiled to WebAssembly
  src/terrain.rs      # the height function: hillside, hills, plateau, coast
  src/noise.rs        # value / fractal / ridged noise
  src/lib.rs          # mesh, sun shadows, normals, grass, shoreline; exported to JS
  examples/           # native dev tools (timing, ASCII map, sea visibility, skyline)
content/              # blog posts (Markdown), published to S3 separately: see Blog
publisher/            # turns content/ into JSON, HTML and RSS feeds
scripts/
  build-wasm.ps1      # builds scene/ and copies the .wasm into static/
  preview-content.ps1 # builds content/ (drafts included) for local preview
  serve.ps1           # runs rust_http_server locally, serving static/
  og-images.py        # build time: a social preview image per page and post
  build-pages.py      # build time: plain copies of the pages and posts, sitemap
  version-assets.py   # build time: ?v=<hash> on every script and stylesheet URL
  compress-static.py  # build time: .gz copies for the server to send
  check-site.py       # CI: links, page list, JSON-LD, no phone numbers
Dockerfile            # the site as an image, built on the server image
infra/                # Terraform: ECR, GitHub OIDC roles, Lightsail, Cloudflare DNS, blog content (see Deployment)
.github/workflows/    # CI/CD: deploy.yml (the site), publish-content.yml (blog posts)
compose.yaml
```

## Run locally

You need this repo and `rust_http_server` side by side:

```
dev/rust/
  rust_http_server/   # the server
  personal-site/      # this repo
```

Then, from this repo:

```powershell
rustup target add wasm32-unknown-unknown   # first time only
./scripts/serve.ps1
# then visit http://127.0.0.1:8080
```

`serve.ps1` builds `static/scene.wasm` if it's missing, then runs the server
from `../rust_http_server` with `STATIC_DIR` pointed at `static/`. If the
server repo lives somewhere else, set `$env:SERVER_REPO` to its path first.
Run `./scripts/build-wasm.ps1` again whenever you change anything in `scene/`.
Everything else in `static/` is picked up on a browser refresh.

### Testing open pull requests together

`scripts/test-env.ps1` runs a throwaway copy of the site with the open pull
requests merged in, with no Docker and without touching your working folder:

```powershell
./scripts/test-env.ps1               # every open PR into develop (and PRs stacked on them)
./scripts/test-env.ps1 -Pr 5,7       # just these PRs
./scripts/test-env.ps1 -Branch feat/x -Base main
./scripts/test-env.ps1 -ServerPrs    # also merge rust_http_server's open PRs
./scripts/test-env.ps1 -Clean        # remove the test checkouts
```

It checks out `origin/develop` into a git worktree in your temp folder, merges
each PR (any that conflict are skipped and listed), builds the wasm and the blog
(with drafts), runs `scripts/check-site.py`, then serves it all on
http://127.0.0.1:8081 (`-Port` changes it) and opens your browser. It needs
the GitHub CLI (`gh auth login`) to look up PRs. Ctrl+C stops it.

You can also run any copy of the server directly:

```powershell
$env:STATIC_DIR = "C:\path\to\personal-site\static"
cargo run --manifest-path ..\rust_http_server\Cargo.toml
```

## Docker

The site image is the server image with this site copied into its static
folder, plus a fresh `scene.wasm` built inside Docker (no need to run the wasm
build script first). Build the server image once in its repo, then build and
run the site:

```sh
docker build -t rust_http_server:latest ../rust_http_server
docker compose up --build
# then visit http://localhost:8080
```

Or without Compose:

```sh
docker build -t personal-site .
docker run --rm --init -p 8080:8080 personal-site
```

- **Server updates:** rebuild the server image, then rebuild the site image.
  The two repos deploy independently.
- **Using the published server image:** the server's CI publishes its image to
  ECR (see Deployment). Set `SERVER_IMAGE` in `compose.yaml` (or pass
  `--build-arg SERVER_IMAGE=<registry>/rust_http_server:latest`) to build on it
  instead of a local build; you'll need `aws ecr get-login-password | docker
  login` first.
- **Quick test without building a site image:** mount the folder into the plain
  server image: `docker run --rm --init -p 8080:8080 -v ${PWD}/static:/app/static rust_http_server`
  (run `./scripts/build-wasm.ps1` first, since this uses your local `scene.wasm`).
- **Server settings** (PostHog token for logs, log level, ...) are environment
  variables. Compose reads them from `.env`; copy `.env.example` to start. See
  the server's README for the full list.

## Deployment

Pushes to `main` deploy the site to an **AWS Lightsail container service**
through GitHub Actions. The AWS side (and the Cloudflare DNS for your domain)
is defined in Terraform in `infra/`.

```
push to main in rust_http_server ──► Publish image ──► ECR rust_http_server:{sha, latest}

push to main in personal-site    ──► Deploy:
    test (fmt, cargo test, clippy, scripts/check-site.py, wasm build)
    └─► build this site's image on top of rust_http_server:latest
        ──► ECR personal-site:{sha, latest}
        ──► Lightsail deployment of personal-site:<sha>, waited on until it succeeds or fails
```

- **Branches:** feature branches open pull requests into `develop`, which
  is tested but never deployed. When a batch is ready, merge `develop` into
  `main` to deploy it all in one build.
- **Pull requests** run the tests only. **Run workflow** in the Actions tab
  deploys `main` on demand.
- **No AWS keys in GitHub.** Workflows sign in with OpenID Connect, as roles
  that only trust the `main` branch of their own repo.
- Each deploy runs the image for that exact commit. If a new version fails
  its health check, Lightsail keeps serving the previous one and the workflow
  run fails.
- **Updating the server** doesn't redeploy the site: after the server's
  workflow publishes, run this repo's **Deploy** workflow to pick it up.
- **Rolling back:** `git revert` the bad commit and push.

(AWS App Runner was the original plan, but it closed to new customers in
April 2026.)

### What Terraform creates (`infra/`)

- ECR repositories `rust_http_server` and `personal-site` (keeping the last 20
  images each).
- The GitHub OIDC provider and two IAM roles: one that can only push the
  server image, and one that can pull it, push the site image and deploy.
- The Lightsail container service (`nano`: 0.25 vCPU, 512 MB, one copy), with
  permission to pull the site image from ECR (`infra/lightsail.tf`).
- Optionally, your own domain (and `www`): a Lightsail certificate and the
  DNS records in Cloudflare (`infra/domain.tf`).

The deploy workflow, not Terraform, decides what runs on the service, so the
two never fight over it.

State is kept locally in `infra/terraform.tfstate` (gitignored). Don't delete
it: it's Terraform's record of what exists. Settings are in
`infra/variables.tf`; copy `infra/terraform.tfvars.example` to
`infra/terraform.tfvars` (also gitignored) to change them.

### First-time setup

The service is created after the first images exist.

1. **Tools:** install [Terraform](https://developer.hashicorp.com/terraform/install)
   and the [AWS CLI](https://aws.amazon.com/cli/), then sign in to your AWS
   account (`aws login`, or `aws configure`).
2. **Create the repositories and roles:**
   ```sh
   cd infra
   terraform init
   terraform apply
   ```
   If your account already has a GitHub OIDC provider, Terraform will fail to
   create it; set `create_github_oidc_provider = false` in `terraform.tfvars`.
3. **Put both repos on GitHub** and add the **repository variables** from
   `terraform output github_actions_variables` (each repo: Settings > Secrets
   and variables > Actions > Variables):
   - `rust_http_server`: `AWS_REGION`, `AWS_SERVER_ROLE_ARN`
   - `personal-site`: `AWS_REGION`, `AWS_SITE_ROLE_ARN`
4. **Publish the first images:** run **Publish image** in `rust_http_server`,
   then **Deploy** here. The site image lands in ECR; the deploy step is
   skipped because there's no service yet.
5. **Create the service:** set `create_service = true` in
   `infra/terraform.tfvars` and run `terraform apply`. Keep it in the file:
   if it goes back to false, the next apply deletes the service. To add your
   own domain at the same time, see **Custom domain** below.
6. **Turn on deployments:** add the `LIGHTSAIL_SERVICE_NAME` variable
   (`terraform output service_name`) to this repo, then run **Deploy**. When
   it finishes, the site is live at `terraform output service_url`, and from
   now on every push to `main` deploys.

**PostHog logs (optional):** add your project token as a repository
**secret** named `POSTHOG_PROJECT_TOKEN` (Settings > Secrets and variables >
Actions > Secrets). The deploy workflow passes it to the server. Lightsail
stores it as a plain environment variable on the service, visible in the
Lightsail console to anyone with access to your AWS account.

**PostHog web analytics:** the same secret turns on page-view and click
analytics in the browser (`static/js/analytics.js`). The image build passes it
to `scripts/build-pages.py`, which fills it into the pages'
`<meta name="posthog-token">`. A project token is public by design (it can
only send events). Locally the variable isn't set, so local and test copies
send nothing. Choices made:

- **No cookies or local storage** (`persistence: 'memory'`), so no consent
  banner: each visit is counted, but visitors aren't followed across visits.
- **Hash routes count as pages**: `/#/experience` is recorded as
  `/experience/`, the same path as the plain copy, so both add up in
  *Web analytics*.
- **Clicks** (autocapture) show résumé downloads and "Get in touch".
- **No session recording**, and Do Not Track is respected. PostHog also drops
  obvious bots.

To try it locally against a test project:
`$env:POSTHOG_PROJECT_TOKEN="phc_..."; python scripts/build-pages.py`, then
`git checkout static/index.html static/resume/index.html static/404.html`
to put the empty placeholders back.

### Custom domain (Cloudflare)

Terraform creates a Lightsail certificate for your domain (and `www`), adds the
records that prove you own it to Cloudflare, and, once the certificate is
issued, attaches it to the service and points the domain at it.

1. **Cloudflare API token:** in Cloudflare, go to **My Profile > API Tokens >
   Create Token > Create Custom Token** and set these permissions:
   - Zone > **DNS** > **Edit**
   - Zone > **Zone** > **Read**

   Under **Zone Resources**, choose **Include > Specific zone >** your domain.
   Create it and copy the token; Cloudflare only shows it once.
2. **Clear conflicting records:** in Cloudflare's DNS page for the domain,
   delete any existing records named `@` (the bare domain) or `www`, such as
   parking-page `A` records.
3. **Stage 1, certificate:** in `infra/terraform.tfvars`:
   ```hcl
   create_service       = true
   domain_name          = "example.com"   # your domain
   cloudflare_api_token = "..."           # from step 1
   ```
   then `terraform apply`.
4. **Wait for the certificate to be issued.** Usually minutes, occasionally a
   few hours. Check with:
   ```sh
   aws lightsail get-certificates --certificate-name personal-site-cert --query "certificates[0].certificateDetail.status" --output text
   ```
   (or Lightsail console > **Domains & DNS > Certificates**) until it says
   `ISSUED`.
5. **Stage 2, attach:** add `attach_custom_domain = true` to
   `infra/terraform.tfvars` and `terraform apply`. This attaches the
   certificate and creates the `@` and `www` records. The site is then at
   `terraform output site_urls` (DNS can take a few minutes to catch up).
6. **Optional, Cloudflare proxy:** once the domain works, set Cloudflare
   **SSL/TLS > Overview** to **Full (strict)**, set `cloudflare_proxied = true`
   and `terraform apply`. Validation records always stay DNS-only. Then:
   - set **Caching > Configuration > Browser Cache TTL** to **Respect Existing
     Headers**. Otherwise Cloudflare replaces the server's `no-cache` with a
     4-hour browser cache for JS, CSS and images, and after a deploy a
     returning visitor can get the new page with old scripts;
   - set the repository variable `TRUSTED_PROXY_HOPS=2`, so the server logs
     visitors' addresses rather than Cloudflare's.

   This gives TLS 1.3 with the hybrid post-quantum key exchange
   (`X25519MLKEM768`). The Lightsail endpoint on its own offers only TLS 1.2.

**Cost:** a Lightsail container service is a flat monthly price per size
(`nano` is the smallest), plus ECR for stored images. Check current pricing for
your region. `terraform destroy` removes everything (empty the ECR
repositories first).

## Pages

The site is one page: the landscape is always in the background, and
Experience, Projects, Hire me, About, Resume and the Blog open in a frosted
panel over it. The home view's hero carries the pitch and call-to-action buttons.

**There are two ways to navigate.** The header nav is always visible. The
game-style alternative: press and hold anywhere on the landscape, and a ring of
options (Experience, Projects, Hire me, About, Blog, Home) appears around the cursor.
Drag toward one and release to go there. Releasing in the middle closes the
menu without choosing, and so does Escape. Home closes any open page.

Under the hood, pages are addressed by URL hash (`/#/about`), so links can be
shared, the back button works, and the landscape never reloads.

- **Edit content** in `static/pages/<name>.html` (the Blog is different: see
  below). These are plain HTML
  fragments with no build step, so refresh to see changes.
- **Change your name and pitch** in `static/index.html` (the `<title>`,
  `.site-name` and `.hero` text and buttons).
- **Add a page:** create `static/pages/<name>.html`, add it to `PAGES` in
  `static/js/pages.js`, to `MENU_ITEMS` in `static/js/main.js` (the ring
  splits evenly for any number of options), and to the header nav in
  `index.html`.

**Plain copies for search engines.** Hash URLs (`/#/about`) aren't separate
pages to search engines or link-preview bots, so the Docker build runs
`scripts/build-pages.py`, which writes a plain, scrolling copy of each page to
`/about/`, `/experience/` and so on, with its own title, description and canonical
URL, and rebuilds `sitemap.xml`. It does the same for the blog: each published
post gets a plain page at `/blog/<subject>/<slug>/` (with `article` link-preview
tags, `BlogPosting` and breadcrumb structured data), each subject with posts gets
`/blog/<subject>/`, and there's a list at `/blog/`. Share those URLs on LinkedIn
so a post gets its own preview. The copies are generated, not committed.

The Docker build's page stage runs, in order:

1. `og-images.py`: a 1200×630 preview image per page and published post (title
   over the landscape), used as `og:image`. Needs Pillow and DejaVu fonts (in
   the image); without Pillow it skips, and pages keep `img/og.jpg`.
2. `build-pages.py`: the plain copies above, and the sitemap.
3. `version-assets.py`: appends `?v=<hash of all JS and CSS>` to every script
   and stylesheet URL, so a CDN's browser cache (Cloudflare's 4-hour default)
   can never pair new HTML with old scripts after a deploy. It rewrites files in
   place, so it only ever runs on the build's copy.
4. `compress-static.py`: `.gz` copies.

To preview the plain copies:

```powershell
cargo run -p publisher -- content target/blog --base-url https://content.bengermany.com
python scripts/build-pages.py --blog target/blog
```

then open http://127.0.0.1:8080/about/ or http://127.0.0.1:8080/blog/.

The page opens on a white screen that fades away once the landscape has
rendered. While a page panel is open, the landscape behind it renders at low
resolution, since it's blurred anyway.

## Blog

Posts are written in Markdown in `content/`, and **published without
redeploying the site**: pushing a post runs `publish-content.yml`, which builds
the posts and uploads them to S3. The site fetches them from
`https://content.bengermany.com` when a reader opens the blog. Changes to
`content/` on `main` also redeploy the site, to refresh the plain `/blog/` pages
(see Plain copies for search engines).

```
content/<subject>/<post>.md ─► git push ─► publish-content.yml
    publisher: Markdown ─► JSON + HTML + RSS ─► S3 (private) ─► CloudFront ─► content.<domain>
reader on <domain> ─► the blog fetches content.<domain>/index.json, posts/...
```

### Writing a post

1. Copy a template from `content/<subject>/` (each subject has one, marked
   `draft = true`) to `content/<subject>/YYYY-MM-DD-your-slug.md`. The file
   name gives the post's URL: `/#/blog/<subject>/your-slug`.
2. Fill in the front matter between the `+++` lines:

   ```toml
   title = "On attention"
   date = 2026-12-05
   summary = "Shown in the post list and RSS feeds (optional: defaults to the opening)."
   tags = ["stoicism"]          # optional
   draft = true                 # optional: drafts are only shown in previews
   # Book reviews can add: book = "Meditations", author = "Marcus Aurelius", rating = 4
   ```

3. Write the post in Markdown below it: headings, lists, quotes, code, tables,
   footnotes. Raw HTML is shown as text, not run.
4. **Images:** put them in a folder named like the post, next to it
   (`content/philosophy/2026-12-05-on-attention/photo.jpg`), and use
   `![caption](photo.jpg)`.
5. **Preview** (drafts included): `./scripts/preview-content.ps1`, then
   `./scripts/serve.ps1`, and open
   `http://127.0.0.1:8080/?content=/content-local#/blog`.
6. **Publish:** remove `draft = true`, commit and push to `main`. The post is
   live within about a minute. Deleting a post (or making it a draft again)
   and pushing removes it.

A broken post fails the workflow with a list of every problem (unknown
subject, bad date, duplicate slug, ...), and nothing is uploaded.

### Subjects

Subjects are listed in `content/subjects.toml` (name, description, accent
colour, order). Each has its own section (`/#/blog/<subject>`) and RSS feed
(`https://content.bengermany.com/feeds/<subject>.xml`); `/#/blog` shows them
all, and `feeds/all.xml` follows everything. To add one, add a `[[subject]]`
block and create its folder.

### Two views

Choosing Blog opens it **as a book**: posts are pages, and subjects are
chapters. "Normal view" switches to a plain list in the side panel, and "Read
as a book" switches back. The choice is remembered (in `localStorage`), and
`?blog=normal` or `?blog=book` in a link forces one.

### Setting up publishing (once)

1. In `infra/terraform.tfvars`, set `enable_blog_content = true`, then
   `terraform apply`. This creates the private bucket, the CloudFront
   distribution, a certificate for `content.<domain>` and its DNS records
   (the certificate takes a few minutes to validate).
2. `terraform output github_actions_variables` now also lists
   `CONTENT_BUCKET`, `CONTENT_DISTRIBUTION_ID` and `CONTENT_BASE_URL`. Add
   them as repository variables of this repo.
3. Run **Publish content** from the Actions tab (or push a post).

## Nature sounds

A 15-minute loop of mountain ambience plays quietly in the background
(`static/audio/glencoe.webm`, with `glencoe.m4a` as a fallback for Safari):
6.5 MB / 11 MB instead of the 91 MB one-hour original.

It's cut from 1:20–16:20 of the recording, the stretch with the most bird
song. The birds come in bursts every few minutes, and the cut points sit in
quiet gaps so no call is clipped at the loop. It's brought to -26 LUFS with
one fixed gain (not dynamic normalisation, which flattens bird calls).

- **On from the start.** Sound is on by default and tries to start as soon as
  the page loads, with a slow fade-in. Many browsers block that until the
  visitor interacts (returning visitors, or a site set to "allow sound", are
  often let through), in which case it starts on the first click, tap or key
  press instead.
- **Streams, never fully loaded.** The browser fetches it in byte ranges and
  buffers a little at a time (the server supports HTTP `Range` requests).
- **Seamless loop.** Two players take turns and crossfade over 5 seconds at
  the loop point, so there's no gap.
- **On/off button** bottom-right, with a **volume slider** that slides out on
  hover (or when the button has focus, e.g. after a tap). Volume starts at
  20%. Both choices are remembered (`localStorage`), so someone who mutes it
  isn't greeted by sound next time. Sound pauses while the tab is in the
  background, and browsers cache the audio file for a week.

The default volume and fade times are at the top of `static/js/audio.js`.
To use a different recording, replace the files in `static/audio/`: cut a
section, apply a fixed gain (measure first with `-af ebur128`) and encode
both formats, for example with ffmpeg (here: 15 minutes from 1:20, +20 dB):

```sh
ffmpeg -ss 80 -t 900 -i input.mp3 -af volume=20dB,alimiter=limit=0.89 -c:a libopus -b:a 64k static/audio/glencoe.webm
ffmpeg -ss 80 -t 900 -i input.mp3 -af volume=20dB,alimiter=limit=0.89 -c:a aac -b:a 96k -movflags +faststart static/audio/glencoe.m4a
```

Check that you have permission to publish the recording before the site goes
public.

## The landscape

A misty Scottish scene: you stand at the edge of a hilltop looking down a
grassy slope into a glen, with rounded hills fading into the mist behind. To
the right, a high flat-topped plateau ends in a sheer wall of dark columnar
basalt that drops straight into a bay, with a waterfall pouring off the top
into the sea (think Kilt Rock and Mealt Falls on Skye). The camera pans
slowly back and forth. The waterfall's position is `FALL_X` in
`static/js/shaders.js`. Fog builds with distance: clear close up, thickening
beyond `FAR_FOG_START` (1.7 km) so the far end of the cliffs fades into grey.
Its strength is `FAR_FOG_A`, in the same file.

The original Quiraing-style rock pinnacle is still in the code, switched
off: set `PINNACLE` to `true` in `scene/src/terrain.rs` to bring it back.
`COAST` and `BAY` in the same file move the coastline and the bay.

**Only what the camera can see is generated.** The pan range (`PAN_CENTER`,
`PAN_AMPLITUDE` in `static/js/main.js`) plus the widest supported field of
view defines a wedge of directions. The terrain grid, shadows and grass are
built for that wedge only. Widening the pan widens the wedge automatically,
at the cost of more work.

**What runs where:**

- **WebAssembly (Rust, `scene/`)** does the CPU-heavy work once at load time.
  It evaluates the terrain on a ~240k-vertex polar grid fanning out from the
  viewer (dense close up, coarse far away) and ray-marches soft sun shadows.
  It also computes ambient occlusion, normals and heather/bracken/rock masks,
  scatters 120k grass blades, and builds a shoreline map for the sea shader.
  The rows are split across several Web Workers, each with its own copy of
  the module.
- **WebGL (GLSL, `static/js/shaders.js`)** does the per-pixel work each frame:
  lighting, basalt cliffs, wind-blown grass, sea waves and surf, the
  waterfall, clouds, height and distance fog, drifting mist and filmic colour
  grading.

The wasm module has no JavaScript glue: it's plain `extern "C"` functions
built with `cargo`, with no wasm-bindgen or wasm-pack needed. JavaScript reads
the generated buffers straight out of wasm memory.

**URL options** (handy for tuning and screenshots):

| Option        | Example         | Effect                                            |
|---------------|-----------------|---------------------------------------------------|
| `?debug`      | `/?debug`       | Shows fps, render size, generation time and GPU.  |
| `?quality=`   | `/?quality=low` | `low`, `medium` or `high` (default: from the GPU). |
| `?gulls=`     | `/?gulls=0`     | Number of seagulls (default: 6 on `high`, 5 on `medium`, none on `low`). |
| `?for=`       | `/?for=Acme`    | Personalised link for an application: greets the company on the home view and adds its name to "Get in touch" email subjects. |
| `?t=<sec>`    | `/?t=20`        | Freezes time (pan, clouds, mist, wind).           |
| `?yaw=<rad>`  | `/?yaw=0.5`     | Centre of the pan (positive turns right).         |
| `?mist=<0-2>` | `/?mist=0`      | Scales the drifting mist (default 0.75).          |
| `?weather=`   | `/?weather=sun` | `overcast` (default), `sun`, or a 0–1 blend.      |
| `?scale=`     | `/?scale=1`     | Pins render resolution (default adapts to fps).   |
| `?fps=<n>`    | `/?fps=60`      | Frame-rate cap (default 30; 15 behind a page).    |

Render resolution adapts automatically to keep the frame rate smooth on
slower GPUs.

**Rendering and GPUs.** The page asks for the high-performance GPU on machines
with two. It reads the GPU's name to pick a quality level: `high` for discrete
GPUs and Apple M-series, `medium` for integrated and mobile GPUs, and `low` for
software rendering. The level sets antialiasing, mist detail and grass count;
`?debug` shows which was chosen. Each frame takes three passes:

1. The scene (grass, terrain, sea, sky) is drawn to an offscreen HDR target,
   nearest first, with fog but no mist. Log depth is set per vertex, so the
   GPU's early depth test skips shading hidden fragments.
2. The volumetric mist is ray-marched once per pixel, at half resolution
   (quarter on `low`), using the scene's depth.
3. A full-resolution pass blends the mist back in (depth-aware, so it doesn't
   bleed across cliff edges) and applies the colour grading.

**Changing the landscape:** the shape is all in `height()` in
`scene/src/terrain.rs`, one commented section per feature. After editing, these
native tools help without opening a browser:

```sh
cargo run -p scene --release --example map       # ASCII top-down map
cargo run -p scene --release --example seaview   # where the sea is visible from
cargo run -p scene --release --example viewcheck # viewpoint height and skyline by direction
cargo run -p scene --release --example timing    # how long generation takes
cargo test -p scene                              # quick sanity test of the generator
```
