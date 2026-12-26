#!/usr/bin/env python3
"""Draws the Baked in Chelsea logo and writes every brand file the site ships.

    python3 -m venv node_modules/.cache/brand-venv
    node_modules/.cache/brand-venv/bin/pip install fonttools uharfbuzz
    node_modules/.cache/brand-venv/bin/python tools/brand/build.py

Needs `curl`, `rsvg-convert` (librsvg) and `magick` (ImageMagick) on PATH.
The lettering is Great Vibes (SIL Open Font License), fetched once from google/fonts at a pinned commit and checked by
hash. It is converted to paths, so nothing here depends on a web font at render time, and no page loads Great Vibes.
The proportions are the Logo and Monogram components of the design system in Paper.
"""

from __future__ import annotations

import hashlib
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from outline import Box, Face, fmt  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
BRAND = ROOT / "site/assets/brand"
CACHE = ROOT / "node_modules/.cache/brand-fonts"

FONT_COMMIT = "d50d12f162efc7bde4ce60f64b03949c56c9f317"
FONT_SHA = "8d509802186f1b51572531ecf313e8098f9a5bfdfaca93f0c9b34467f9982d15"

LABEL, ICING, BLACKBERRY, WHITE = "#1a1622", "#fffaed", "#231b38", "#ffffff"
RASPBERRY, BLACK = "#ee6a8c", "#000000"
KIT = ROOT / "site/assets/brand-kit"


def font() -> Path:
    path = CACHE / "GreatVibes-Regular.ttf"
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        url = f"https://raw.githubusercontent.com/google/fonts/{FONT_COMMIT}/ofl/greatvibes/GreatVibes-Regular.ttf"
        # curl, not urllib: the python.org macOS build ships without a certificate bundle
        subprocess.run(["curl", "-sSfL", "-o", str(path), url], check=True)
    if hashlib.sha256(path.read_bytes()).hexdigest() != FONT_SHA:
        sys.exit(f"{path} is not the pinned Great Vibes file. Delete it and run again.")
    return path


SCRIPT = Face(font(), {})
ASCENT = SCRIPT.tt["hhea"].ascent / SCRIPT.upem
DESCENT = -SCRIPT.tt["hhea"].descent / SCRIPT.upem

EM = 100.0  # size of "Baked" and "Chelsea" in SVG units; every other measure is a fraction of it


def baseline(size: float, line_height: float) -> float:
    """Where CSS puts the baseline, from the top of a line box."""
    return (line_height - (ASCENT + DESCENT) * size) / 2 + ASCENT * size


@dataclass(frozen=True)
class Art:
    """A drawing with one colour slot, {fg}, for the lettering."""

    box: Box
    body: str


def lettering(x: float, y: float) -> Art:
    """The three words on one baseline: "in" at 0.8 of the size, a quarter of the size between them."""
    parts, box, pen = [], None, x
    for text, size in (("Baked", EM), ("in", EM * 0.8), ("Chelsea", EM)):
        run = SCRIPT.line(text, size, pen, y)
        parts.append(f'<path stroke-width="{fmt(size / 60)}" d="{run.d}"/>')
        box = run.box if box is None else box.union(run.box)
        pen += run.advance + EM * 0.25
    body = f'<g fill="{{fg}}" stroke="{{fg}}" stroke-linejoin="round">{"".join(parts)}</g>'
    return Art(Box(x, box.y0, pen - EM * 0.25, box.y1), body)


def wordmark() -> Art:
    """The bare lettering, cropped to its ink."""
    x0 = x1 = None
    art = lettering(0, 0)
    pen = 0.0
    for text, size in (("Baked", EM), ("in", EM * 0.8), ("Chelsea", EM)):
        run = SCRIPT.line(text, size, pen, 0)
        x0 = run.box.x0 if x0 is None else min(x0, run.box.x0)
        x1 = run.box.x1 if x1 is None else max(x1, run.box.x1)
        pen += run.advance + EM * 0.25
    return Art(Box(x0 - 1, art.box.y0 - 1, x1 + 1, art.box.y1 + 1), art.body)


def sticker(radius: float = 0.24) -> Art:
    """The primary logo: icing lettering on a glossy black label, as it is stuck on the box."""
    pad, h = EM * 1.17, EM * 1.93
    line = EM * 1.25
    art = lettering(pad, (h - line) / 2 + baseline(EM, line))
    w = art.box.x1 + pad
    r = EM * radius
    sx, sy = w / 236, h / 56
    shine = lambda pts: "M" + "L".join(f"{fmt(px * sx)} {fmt(py * sy)}" for px, py in pts) + "Z"  # noqa: E731
    body = (
        f'<clipPath id="l"><rect width="{fmt(w)}" height="{fmt(h)}" rx="{fmt(r)}"/></clipPath>'
        f'<g clip-path="url(#l)"><rect width="{fmt(w)}" height="{fmt(h)}" fill="{LABEL}"/>{art.body}'
        f'<path fill="{WHITE}" fill-opacity=".07" d="{shine([(10, 0), (30, 0), (16, 56), (0, 56), (0, 40)])}"/>'
        f'<path fill="{WHITE}" fill-opacity=".05" d="{shine([(38, 0), (44, 0), (30, 56), (24, 56)])}"/></g>'
    )
    return Art(Box(0, 0, w, h), body)


def monogram(small: bool = False) -> str:
    """The B for a 100-unit disc. `small` is for 16 to 32 pixels: the same letter with a heavier stroke."""
    glyph = 78.0
    top = (100 - 12 - glyph) / 2 + 12
    run = SCRIPT.line("B", glyph, 0, 0)
    y = top + baseline(glyph, glyph)
    run = SCRIPT.line("B", glyph, 50 - run.advance / 2, y)
    weight = 3.2 if small else glyph / 50
    return f'<path fill="{{fg}}" stroke="{{fg}}" stroke-width="{fmt(weight)}" stroke-linejoin="round" d="{run.d}"/>'


DISC = Box(0, 0, 100, 100)


def mark(ground: str, small: bool = False) -> Art:
    return Art(DISC, f'<circle cx="50" cy="50" r="50" fill="{ground}"/>{monogram(small)}')


def mark_knockout() -> Art:
    """One colour: the B is a hole in the disc, for launchers that keep only the alpha channel."""
    hole = monogram().replace("{fg}", "#000")
    return Art(
        DISC,
        f'<mask id="m"><rect width="100" height="100" fill="#fff"/>{hole}</mask>'
        '<circle cx="50" cy="50" r="50" fill="{fg}" mask="url(#m)"/>',
    )


def tile(scale: float) -> Art:
    """The monogram on a full square of label black, for icons the platform crops itself."""
    inset = 50 - 50 * scale
    return Art(
        DISC,
        f'<rect width="100" height="100" fill="{LABEL}"/>'
        f'<g transform="translate({fmt(inset)} {fmt(inset)}) scale({fmt(scale)})">{monogram()}</g>',
    )


NAME = "Baked in Chelsea"


def svg(art: Art, fg: str = ICING, pad: float = 0) -> str:
    b = art.box
    view = f"{fmt(b.x0 - pad)} {fmt(b.y0 - pad)} {fmt(b.w + 2 * pad)} {fmt(b.h + 2 * pad)}"
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}" role="img" aria-label="{NAME}">'
        f'{art.body.replace("{fg}", fg)}</svg>\n'
    )


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    print(path.relative_to(ROOT))


def png(svg_text: str, out: Path, width: int, background: str | None = None) -> None:
    with tempfile.NamedTemporaryFile("w", suffix=".svg") as f:
        f.write(svg_text)
        f.flush()
        cmd = ["rsvg-convert", "-w", str(width), "-o", str(out), f.name]
        if background:
            cmd[1:1] = ["-b", background]
        subprocess.run(cmd, check=True)
    print(out.relative_to(ROOT))


def favicon() -> str:
    """The small cut. `light-dark()` in a style attribute flips it on dark browser chrome. A media query would need a
    <style> element, and site/_headers sends style-src without 'unsafe-inline' (style-src-attr has it), which should
    block one in production. The fill attributes are what a browser without light-dark() draws."""
    flip = f"light-dark({ICING},{LABEL})"
    letter = monogram(small=True).replace("{fg}", ICING).replace("<path ", f'<path style="fill:{flip};stroke:{flip}" ')
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="Baked in Chelsea" style="color-scheme:light dark">'
        f'<circle cx="50" cy="50" r="50" fill="{LABEL}" style="fill:light-dark({LABEL},{ICING})"/>{letter}</svg>\n'
    )


def faded(art: Art, opacity: float) -> Art:
    """The whole drawing at one opacity, so a letter's fill and stroke don't show through each other."""
    return Art(art.box, f'<g opacity="{fmt(opacity)}">{art.body}</g>')


def repeat(word: Art, width: float = 1000) -> Art:
    """The lettering in a level brick pattern. Its edges meet, so it tiles in any direction."""
    scale = 0.36 * width / word.box.w
    row = width / 6
    defs = f'<defs><g id="w" transform="scale({fmt(scale)}) translate({fmt(-word.box.x0)} {fmt(-word.box.y0)})">{word.body}</g></defs>'
    top = (row - word.box.h * scale) / 2
    uses = []
    for r in range(6):
        for c in range(-1, 2):
            x = width / 2 * (c + (0.5 if r % 2 else 0)) + 0.07 * width
            uses.append(f'<use href="#w" x="{fmt(x)}" y="{fmt(r * row + top)}"/>')
    return Art(Box(0, 0, width, width), defs + "".join(uses))


def symbol(ground: str | None) -> Art:
    """The disc people download. The B sits further in than on the site's own mark, whose curve crosses the edge of the
    disc: too small to see in a header, plain at the size of a sign. With no ground the B is a hole, for one colour."""
    letter = f'<g transform="translate(7 7) scale(.86)">{monogram()}</g>'
    if ground:
        return Art(DISC, f'<circle cx="50" cy="50" r="50" fill="{ground}"/>{letter}')
    hole = letter.replace("{fg}", "#000")
    return Art(
        DISC,
        f'<mask id="m"><rect width="100" height="100" fill="#fff"/>{hole}</mask>'
        '<circle cx="50" cy="50" r="50" fill="{fg}" mask="url(#m)"/>',
    )


def convert(svg_text: str, out: Path, *args: str) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["rsvg-convert", *args, "-o", str(out), "/dev/stdin"], input=svg_text.encode(), check=True)
    print(out.relative_to(ROOT))


def kit(logo: Art, word: Art) -> None:
    """The logo files people download from /brands: each one as SVG, PDF and a large PNG."""
    logos = {
        "logo-label": (svg(logo), 2400),
        "logo-lettering-blackberry": (svg(word, BLACKBERRY), 2400),
        "logo-lettering-icing": (svg(word, ICING), 2400),
        "logo-lettering-black": (svg(word, BLACK), 2400),
        "logo-lettering-white": (svg(word, WHITE), 2400),
        "symbol-raspberry": (svg(symbol(RASPBERRY), BLACKBERRY), 1024),
        "symbol-black": (svg(symbol(LABEL)), 1024),
        "symbol-icing": (svg(symbol(ICING), BLACKBERRY), 1024),
        "symbol-one-colour-black": (svg(symbol(None), BLACK), 1024),
        "symbol-one-colour-white": (svg(symbol(None), WHITE), 1024),
        "watermark-light": (svg(faded(word, 0.75), ICING), 1600),
        "watermark-dark": (svg(faded(word, 0.6), BLACKBERRY), 1600),
        "watermark-label": (svg(faded(logo, 0.7)), 1600),
        "watermark-repeat-light": (svg(faded(repeat(word), 0.28), ICING), 2000),
        "watermark-repeat-dark": (svg(faded(repeat(word), 0.16), BLACKBERRY), 2000),
    }
    for name, (text, width) in logos.items():
        path = KIT / "logo" / f"baked-in-chelsea-{name}"
        write(path.with_suffix(".svg"), text)
        convert(text, path.with_suffix(".png"), "-w", str(width))
        if not name.startswith("watermark"):
            convert(text, path.with_suffix(".pdf"), "-f", "pdf")

    convert(svg(logo), KIT / "extra/baked-in-chelsea-email-signature.png", "-w", "600")
    small, large = svg(mark(LABEL, small=True)), svg(mark(LABEL))
    convert(small, KIT / "icon/icon-96.png", "-w", "96")
    convert(large, KIT / "icon/icon-192.png", "-w", "192")
    convert(large, KIT / "icon/icon-512.png", "-w", "512")
    convert(svg(tile(0.8)), KIT / "icon/icon-maskable-512.png", "-w", "512")


EMAIL_LOGO_WIDTH = 164  # CSS pixels, mirrored by LOGO in worker/emails/layout.js; the PNG is three times that


def main() -> None:
    logo, word = sticker(), wordmark()
    write(BRAND / "logo.svg", svg(logo))
    write(BRAND / "wordmark.svg", svg(word, BLACKBERRY))
    write(BRAND / "wordmark-icing.svg", svg(word, ICING))
    write(BRAND / "mark.svg", svg(mark(LABEL)))
    write(BRAND / "mark-ink.svg", svg(mark_knockout(), LABEL))
    write(BRAND / "mark-small.svg", svg(mark(LABEL, small=True)))
    write(BRAND / "icon-maskable.svg", svg(tile(0.8)))
    write(ROOT / "site/favicon.svg", favicon())

    png(svg(tile(0.9)), ROOT / "site/assets/apple-touch-icon.png", 180)
    png(svg(logo), BRAND / "logo-email.png", EMAIL_LOGO_WIDTH * 3)
    png(svg(mark(LABEL), pad=14), BRAND / "mark-512.png", 512, WHITE)

    with tempfile.TemporaryDirectory() as tmp:
        sizes = []
        for size in (16, 32, 48):
            out = Path(tmp) / f"{size}.png"
            art = mark(LABEL, small=size < 48)
            subprocess.run(["rsvg-convert", "-w", str(size), "-o", str(out), "/dev/stdin"], input=svg(art).encode(), check=True)
            sizes.append(str(out))
        subprocess.run(["magick", *sizes, str(ROOT / "site/favicon.ico")], check=True)
    print("site/favicon.ico")

    kit(logo, word)

    for name, art in {"logo": logo, "wordmark": word}.items():
        print(f"  {name}: {fmt(art.box.w)} x {fmt(art.box.h)}  ratio {art.box.w / art.box.h:.4f}")


if __name__ == "__main__":
    main()
