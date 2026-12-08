# syntax=docker/dockerfile:1
#
# The site as a ready-to-run image: the rust_http_server image with this
# site's files (and a freshly built scene.wasm) in its static folder.
#
# SERVER_IMAGE is the server to build on. By default that's a locally built
# image; build it first in the server repo with:
#     docker build -t rust_http_server:latest ../rust_http_server
# In CI (.github/workflows/deploy.yml) it's the image rust_http_server
# publishes to ECR, e.g.
#   --build-arg SERVER_IMAGE=<account>.dkr.ecr.<region>.amazonaws.com/rust_http_server:latest
ARG SERVER_IMAGE=rust_http_server:latest

# ---- Build the landscape generator to WebAssembly ----------------------------
FROM rust:1-slim-trixie AS wasm
RUN rustup target add wasm32-unknown-unknown
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY scene ./scene
# publisher isn't built here, but cargo needs every workspace member present.
COPY publisher ./publisher
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked -p scene --target wasm32-unknown-unknown \
 && cp target/wasm32-unknown-unknown/release/scene.wasm /scene.wasm

# ---- The published blog posts, for their plain pages -----------------------
# The same build publish-content.yml uploads to the content bucket (drafts
# left out). Only the plain /blog/ pages use it; the interactive blog still
# reads the bucket, so a post published later gets its plain page on the
# next deploy.
FROM rust:1-slim-trixie AS blog
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY scene ./scene
COPY publisher ./publisher
COPY content ./content
RUN --mount=type=cache,target=/usr/local/cargo/registry     --mount=type=cache,target=/src/target     cargo run --release --locked -p publisher -- content /blog --base-url https://content.bengermany.com

# ---- Plain copies of the pages (/experience/, /blog/...) for search engines ---
FROM python:3-slim AS pages
# Pillow and DejaVu fonts draw each post's social preview image (og-images.py).
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/* \
 && pip install --no-cache-dir pillow
WORKDIR /src
COPY static ./static
COPY scripts/og-images.py scripts/build-pages.py scripts/version-assets.py scripts/compress-static.py ./scripts/
COPY --from=wasm /scene.wasm ./static/scene.wasm
COPY --from=blog /blog /blog
# PostHog project token for web analytics (public by design: it can only
# send events). Empty means analytics off. See js/analytics.js.
ARG POSTHOG_PROJECT_TOKEN=""
# Each post's social preview image, then plain page copies, then a version on
# every script and stylesheet URL (so a CDN's browser cache can't serve old
# scripts with new pages), then gzip copies of every text file (served by
# rust_http_server to browsers that accept gzip).
RUN python3 scripts/og-images.py --blog /blog \
 && POSTHOG_PROJECT_TOKEN="$POSTHOG_PROJECT_TOKEN" python3 scripts/build-pages.py --blog /blog \
 && python3 scripts/version-assets.py \
 && python3 scripts/compress-static.py

# ---- The server, serving this site ------------------------------------------
FROM ${SERVER_IMAGE}
# The server image serves /app/static (its STATIC_DIR). Replace its
# placeholder page with this site.
USER root
RUN rm -rf /app/static
# (scene.wasm and its .gz come from the pages stage.)
COPY --from=pages /src/static /app/static
USER app
