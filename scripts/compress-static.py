"""Write a gzip copy beside each text file in static/ (app.js -> app.js.gz),
for rust_http_server to send to browsers that accept gzip. About 64% smaller
for this site's HTML, CSS, JavaScript and wasm.

Runs at image build time (see the Dockerfile), after build-pages.py, so the
.gz files are never committed. Files where gzip doesn't help are skipped.
Usage: python scripts/compress-static.py [static dir]
"""
import gzip
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
STATIC = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "static"
TYPES = {".html", ".css", ".js", ".mjs", ".wasm", ".svg", ".json", ".xml", ".txt", ".webmanifest"}

raw = packed = count = 0
for path in sorted(STATIC.rglob("*")):
    if not path.is_file() or path.suffix.lower() not in TYPES or "content-local" in path.parts:
        continue
    data = path.read_bytes()
    # mtime=0 keeps the output identical between builds of the same input.
    small = gzip.compress(data, compresslevel=9, mtime=0)
    out = path.with_name(path.name + ".gz")
    if len(small) >= len(data) * 0.9:
        out.unlink(missing_ok=True)
        continue
    out.write_bytes(small)
    raw += len(data)
    packed += len(small)
    count += 1

if count:
    print(f"compress-static: {count} files, {raw // 1024} KB -> {packed // 1024} KB gzip")
else:
    print("compress-static: nothing to compress")
