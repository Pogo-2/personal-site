+++
title = "Serving this site with an HTTP server I wrote myself"
date = 2026-12-07
summary = "bengermany.com runs on about 600 lines of Rust and the standard library's TcpListener: no web framework, no async runtime. Here's what a static site actually needs from a server, and the parts that were easy to get wrong."
tags = ["rust", "http", "security", "docker"]
draft = false
+++
This site is served by [an HTTP server I wrote](https://github.com/Pogo-2/rust_http_server)
in Rust. It doesn't use a web framework or an async runtime, just
`std::net::TcpListener`, a thread per connection and about 600 lines of code.
Its only dependencies are for logging.

I wanted to know what a server actually has to do to host a modern static
site, one with WebAssembly, streaming audio and a blog. The answer turned out
to be "not much, but every detail matters".

## The loop

The core is the loop every networking tutorial starts with: accept a
connection, read the request line and headers, work out which file was asked
for, write a response, close. Each connection gets its own thread, so one slow
client doesn't block anyone else.

## The details a real site needs

**Content types.** Browsers are strict. `WebAssembly.instantiateStreaming`
refuses anything not served as `application/wasm`. Every response also
carries `X-Content-Type-Options: nosniff`, so the browser trusts the declared
type instead of guessing.

**Range requests.** The ambient audio on the home page streams. Browsers ask
for it in pieces (`Range: bytes=0-`), and seeking or looping needs
`206 Partial Content` with the right `Content-Range`. The server parses single
ranges, returns `416` for impossible ones, and streams the requested slice
from disk in chunks, so a large file is never held in memory.

**Caching.** Audio doesn't change between deploys, so it's cached for a week.
Everything else is `no-cache`, so a deploy is visible immediately while the
browser can still revalidate.

**Path safety.** `GET /../../etc/passwd` is the oldest trick there is. The
server percent-decodes the path, then rebuilds it from *normal* path segments
only. Anything containing `..`, a drive prefix like `C:` or a backslash is
rejected before it touches the filesystem. There are tests for the encoded
variants too (`%2e%2e`, `..%2f`).

## Hardening: what "works" doesn't cover

The first version worked perfectly, for well-behaved clients. Reading it
again with an attacker's eye turned up three ways a single client could tie
the server up cheaply:

1. **Unbounded threads.** A flood of connections meant a flood of threads.
   Now at most 256 connections are handled at once. Beyond that, new ones get
   an immediate `503` with `Retry-After` instead of a thread.
2. **No timeouts.** A client could connect and send nothing, or one byte at a
   time (the "slowloris" attack), and hold a thread forever. Every socket now
   has a 10-second read timeout and a 30-second write timeout.
3. **Unbounded headers.** Reading headers line by line with no limit meant an
   endless header line grew a string until memory ran out. The request line
   and headers together are now capped at 16 KiB, and anything bigger gets
   `431 Request Header Fields Too Large`.

None of these show up in normal testing, which is exactly why they're worth
looking for.

## Running it

The server builds into a small Debian-slim Docker image that runs as a
non-root user. Sites build on top of it: this site's image copies its files
over the server's placeholder page. GitHub Actions pushes the image to Amazon
ECR and deploys it to an AWS Lightsail container service, signing in with
OpenID Connect so no AWS keys live in GitHub. Request logs go to stdout and,
through OpenTelemetry, to PostHog.

## Would I do it again?

For a production API, I'd reach for an established framework every time:
FastAPI and ASP.NET Core have solved all of this and much more. But writing
the server myself made me look at every byte between the browser and the disk,
and I now read HTTP specs, and other people's servers, much more carefully.
