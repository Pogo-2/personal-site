#!/usr/bin/env python3
"""Give every script and stylesheet URL a version: js/main.js -> js/main.js?v=<hash>.

Run at image build time, after build-pages.py and before compress-static.py
(see the Dockerfile). Never run it on the working tree you commit from: it
rewrites files in place.

Why: the server sends `Cache-Control: no-cache`, so browsers check for a new
version on every visit. But a CDN in front of it can override that (Cloudflare's
"Browser Cache TTL" turns it into a 4-hour cache for .js and .css). Then, after
a deploy, a returning visitor could get the new HTML with up-to-4-hour-old
scripts. With a version in every URL, a deploy changes the URLs, so the new
HTML always loads the new scripts.

The version is a hash of all the JS and CSS, so it only changes when they do.
Every reference is rewritten the same way (the HTML's <script>, <link> and
modulepreload tags, and the imports inside the JS), so a preload and the
import it's for still name the same URL.
"""
import hashlib
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
STATIC = ROOT / "static"
SKIP = {"content-local"}  # local blog preview (scripts/preview-content.ps1)


def assets():
    for folder in ("js", "css"):
        yield from sorted(p for p in (STATIC / folder).rglob("*") if p.suffix in (".js", ".css"))


def version():
    h = hashlib.sha256()
    for path in assets():
        h.update(path.relative_to(STATIC).as_posix().encode())
        h.update(path.read_bytes())
    return h.hexdigest()[:10]


# In HTML: src="js/main.js", href="/css/site.css", ... (not already versioned).
HTML_REF = re.compile(r'\b(src|href)="(/?(?:js|css)/[^"?#]+\.(?:js|css))"')
# In JS: './pages.js', '../data.js' (imports), and whole-string paths such as
# 'css/book.css' or 'js/terrain-worker.js'.
JS_REF = re.compile(r"""(['"])((?:\.\.?/|js/|css/)[^'"?#\s]+\.(?:js|css))\1""")


def rewrite(text, pattern, v, group):
    return pattern.sub(lambda m: m.group(0).replace(m.group(group), f"{m.group(group)}?v={v}", 1), text)


def main():
    v = version()
    changed = 0
    for path in STATIC.rglob("*"):
        if not path.is_file() or SKIP.intersection(path.relative_to(STATIC).parts):
            continue
        if path.suffix == ".html":
            pattern, group = HTML_REF, 2
        elif path.suffix == ".js" and path.relative_to(STATIC).parts[0] == "js":
            pattern, group = JS_REF, 2
        else:
            continue
        text = path.read_text(encoding="utf-8")
        new = rewrite(text, pattern, v, group)
        if new != text:
            path.write_text(new, encoding="utf-8", newline="")
            changed += 1
    print(f"version-assets: v={v}, rewrote {changed} file(s)")


if __name__ == "__main__":
    sys.exit(main())
