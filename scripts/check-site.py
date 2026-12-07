"""Static checks for the site, run in CI (python scripts/check-site.py).

- Every page in PAGES (js/pages.js) has static/pages/<name>.html (the blog
  is built in JS, so it's exempt), and every nav link and radial-menu item
  points at a real page.
- Every in-site link (#/name) in the page fragments points at a real page.
- No phone number appears anywhere under static/ (the site is public).
- Any JSON-LD block in index.html is valid JSON.
- Braces balance in every stylesheet.
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
STATIC = ROOT / "static"
errors = []


def read(path):
    return (STATIC / path).read_text(encoding="utf-8")


pages_js = read("js/pages.js")
block = re.search(r"export const PAGES = \{(.*?)\};", pages_js, re.S)
pages = set(re.findall(r"^\s*([a-z0-9-]+):", block.group(1), re.M)) if block else set()
if not pages:
    errors.append("could not read PAGES from js/pages.js")

for name in sorted(pages - {"blog"}):
    if not (STATIC / "pages" / f"{name}.html").exists():
        errors.append(f"PAGES has '{name}' but static/pages/{name}.html is missing")

index = read("index.html")
for name in re.findall(r'data-page="([a-z0-9-]+)"', index):
    if name not in pages:
        errors.append(f"index.html nav links to '{name}', which isn't in PAGES")

main_js = read("js/main.js")
menu = re.search(r"const MENU_ITEMS = \[(.*?)\];", main_js, re.S)
for name in re.findall(r"id: '([a-z0-9-]*)'", menu.group(1) if menu else ""):
    if name and name not in pages:
        errors.append(f"MENU_ITEMS has '{name}', which isn't in PAGES")

for path in sorted((STATIC / "pages").glob("*.html")) + [STATIC / "index.html"]:
    for name in re.findall(r'href="#/([a-z0-9-]+)', path.read_text(encoding="utf-8")):
        if name not in pages:
            errors.append(f"{path.relative_to(ROOT)} links to '#/{name}', which isn't in PAGES")

# US-style phone numbers in text files, e.g. (555) 010-0199, 555-010-0199, 555.010.0199.
phone = re.compile(r"(?<![\w.-])\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?![\w-])")
for path in sorted(STATIC.rglob("*")):
    if path.suffix.lower() not in {".html", ".js", ".css", ".txt", ".xml", ".json", ".md", ".svg"}:
        continue
    if "content-local" in path.parts:
        continue
    for line_no, line in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
        if phone.search(line):
            errors.append(f"{path.relative_to(ROOT)}:{line_no}: looks like a phone number")

# Stylesheets: braces must balance. A stray "}" doesn't break the file
# visibly; it silently swallows whatever rule comes after it.
for path in sorted(STATIC.glob("css/*.css")):
    css = re.sub(r"/\*.*?\*/", lambda m: " " * len(m.group(0)), path.read_text(encoding="utf-8"), flags=re.S)
    depth = 0
    for line_no, line in enumerate(css.splitlines(), 1):
        for ch in line:
            depth += ch == "{"
            depth -= ch == "}"
            if depth < 0:
                errors.append(f"{path.relative_to(ROOT)}:{line_no}: unmatched '}}'")
                depth = 0
    if depth > 0:
        errors.append(f"{path.relative_to(ROOT)}: {depth} unclosed '{{'")

for match in re.finditer(r'<script type="application/ld\+json">(.*?)</script>', index, re.S):
    try:
        json.loads(match.group(1))
    except json.JSONDecodeError as e:
        errors.append(f"index.html: invalid JSON-LD: {e}")

if errors:
    print("\n".join(errors))
    sys.exit(1)
print(f"site checks passed ({len(pages)} pages)")
