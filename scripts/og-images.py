#!/usr/bin/env python3
"""Draw social preview images: one per published blog post, and one per page.

    python3 scripts/og-images.py [--blog <publisher output>]

Writes static/img/og/<subject>/<slug>.jpg (1200x630, the size LinkedIn, Slack
and others show) for every post that isn't a draft: the post's title over the
landscape (static/img/og-bg.jpg), with its subject and the site's name.
Also static/img/og/pages/<name>.jpg for the plain pages (/experience/,
/projects/, ..., /blog/): the page's name, and the first sentence of its lede.
build-pages.py then points each page's og:image at its picture, so a shared
link previews as that page instead of as the home page.

Run at image build time, before build-pages.py (see the Dockerfile). Needs
Pillow and a serif and a sans font (DejaVu, from the fonts-dejavu-core
package, in the image). Without Pillow it prints a note and does nothing, and
the posts keep the site's default image.
"""
import argparse
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
STATIC = ROOT / "static"
BACKGROUND = STATIC / "img" / "og-bg.jpg"
OUT = STATIC / "img" / "og"
SIZE = (1200, 630)
MARGIN = 64

# The site's colours (static/css/site.css).
INK = (244, 247, 242)
INK_SOFT = (214, 220, 212)
ACCENT = (207, 231, 166)
SHADE = (10, 22, 18)

# DejaVu in the image; the others let it run on a Mac or Windows too.
SERIF = ["/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
         "/Library/Fonts/Georgia.ttf", "C:/Windows/Fonts/georgia.ttf"]
SANS = ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/Library/Fonts/Arial.ttf", "C:/Windows/Fonts/segoeui.ttf"]


def font(candidates, size):
    from PIL import ImageFont
    for path in candidates:
        if pathlib.Path(path).exists():
            return ImageFont.truetype(path, size)
    raise SystemExit(f"og-images: no font found (tried {', '.join(candidates)})")


def wrap(draw, text, face, width):
    """Split `text` into lines no wider than `width` pixels."""
    lines, line = [], ""
    for word in text.split():
        trial = f"{line} {word}".strip()
        if draw.textlength(trial, font=face) <= width:
            line = trial
        elif not line:
            # A single word wider than the picture (a long identifier): cut it.
            while word and draw.textlength(word + "…", font=face) > width:
                word = word[:-1]
            line = word + "…"
        else:
            lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


def tracked(draw, xy, text, face, fill, spacing):
    """Draw `text` with extra space between letters (like the site's labels)."""
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=face, fill=fill)
        x += draw.textlength(ch, font=face) + spacing


def picture(title, subject):
    from PIL import Image, ImageDraw, ImageOps

    # Cropped (not stretched) to 1200x630, whatever the background's shape.
    image = ImageOps.fit(Image.open(BACKGROUND).convert("RGB"), SIZE)
    # Darken towards the bottom, where the text goes, so it reads on grass.
    shade = Image.new("L", SIZE)
    shade_draw = ImageDraw.Draw(shade)
    top = int(SIZE[1] * 0.1)
    for y in range(top, SIZE[1]):
        shade_draw.line([(0, y), (SIZE[0], y)], fill=int(225 * ((y - top) / (SIZE[1] - top)) ** 0.8))
    image = Image.composite(Image.new("RGB", SIZE, SHADE), image, shade)
    draw = ImageDraw.Draw(image)

    width = SIZE[0] - 2 * MARGIN
    # The largest title size that fits in three lines.
    for size in (64, 58, 52, 46, 40):
        face = font(SERIF, size)
        lines = wrap(draw, title, face, width)
        if len(lines) <= 3:
            break
    else:
        lines = lines[:3]
        last = lines[-1].rstrip(".,;:")
        while draw.textlength(last + "…", font=face) > width and " " in last:
            last = last.rsplit(" ", 1)[0].rstrip(".,;:")
        lines[-1] = last + "…"
    line_height = int(size * 1.18)

    footer = font(SANS, 24)
    label = font(SANS, 22)
    y = SIZE[1] - MARGIN - 24
    draw.text((MARGIN, y), "Ben Germany · Senior Backend Engineer · bengermany.com", font=footer, fill=INK_SOFT)
    y -= 34 + line_height * len(lines)
    for i, line in enumerate(lines):
        draw.text((MARGIN, y + i * line_height), line, font=face, fill=INK)
    y -= 46
    tracked(draw, (MARGIN, y), subject.upper(), label, ACCENT, spacing=3)
    return image


def pages():
    """(name, label, headline) for each plain page: PAGES from js/pages.js,
    with the first sentence of the page's lede (static/pages/<name>.html)."""
    import html
    import re
    block = re.search(r"export const PAGES = \{(.*?)\};", (STATIC / "js/pages.js").read_text(encoding="utf-8"), re.S)
    titles = dict(re.findall(r"^\s*([a-z0-9-]+):\s*'([^']*)'", block.group(1), re.M)) if block else {}
    for name, title in titles.items():
        if name == "resume":  # static/resume/ is hand-written, not built from a fragment
            continue
        fragment = STATIC / "pages" / f"{name}.html"
        if name == "blog":
            yield name, title, "Writing on software, technology and more."
        elif fragment.is_file():
            lede = re.search(r'<p class="lede">(.*?)</p>', fragment.read_text(encoding="utf-8"), re.S)
            if lede:
                text = " ".join(html.unescape(re.sub(r"<[^>]+>", "", lede.group(1))).split())
                yield name, title, re.split(r"(?<=[.!?])\s", text, maxsplit=1)[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--blog", help="the publisher's output directory (for the posts' pictures)")
    args = parser.parse_args()
    try:
        import PIL  # noqa: F401
    except ImportError:
        print("og-images: Pillow isn't installed, so posts keep the default preview image")
        return 0

    made = 0
    for name, label, headline in pages():
        out = OUT / "pages" / f"{name}.jpg"
        out.parent.mkdir(parents=True, exist_ok=True)
        picture(headline, label).save(out, "JPEG", quality=86, optimize=True, progressive=True)
        made += 1
    print(f"og-images: wrote {made} page preview image(s)")
    if not args.blog:
        return 0

    blog = pathlib.Path(args.blog)
    subjects = {s["slug"]: s for s in json.loads((blog / "subjects.json").read_text(encoding="utf-8"))["subjects"]}
    posts = [p for p in json.loads((blog / "index.json").read_text(encoding="utf-8"))["posts"] if not p.get("draft")]
    for post in posts:
        out = OUT / post["subject"] / f"{post['slug']}.jpg"
        out.parent.mkdir(parents=True, exist_ok=True)
        name = subjects.get(post["subject"], {}).get("name", post["subject"])
        picture(post["title"], name).save(out, "JPEG", quality=86, optimize=True, progressive=True)
    print(f"og-images: wrote {len(posts)} preview image(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
