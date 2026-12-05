#!/usr/bin/env python3
"""Draws the Baked in Chelsea logo system and writes every brand file the site ships.

    python3 -m venv node_modules/.cache/brand-venv
    node_modules/.cache/brand-venv/bin/pip install fonttools uharfbuzz
    node_modules/.cache/brand-venv/bin/python tools/brand/build.py

Needs `curl`, `rsvg-convert` (librsvg) and `magick` (ImageMagick) on PATH.
The Fraunces files (SIL Open Font License) are fetched once from google/fonts at a pinned commit and checked by hash.
All lettering is converted to paths, so nothing here depends on a web font at render time.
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

FONTS_COMMIT = "4024282d9b0cffcdb8e3024560862746178d741f"
FONTS = {
    "Fraunces.ttf": ("Fraunces%5BSOFT%2CWONK%2Copsz%2Cwght%5D.ttf", "177ff6c0f14e5550a3c624247cd1189611d4eb65d000b14944c63d967958abbb"),
    "Fraunces-Italic.ttf": ("Fraunces-Italic%5BSOFT%2CWONK%2Copsz%2Cwght%5D.ttf", "b24448c43702fac4ee856781d461a0dfba8d8e594b6e8e190234b75fed2c0e01"),
}

INK, PAPER, BERRY = "#1a1714", "#faf7f0", "#ee6a8c"


def font(name: str) -> Path:
    remote, sha = FONTS[name]
    path = CACHE / name
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        url = f"https://raw.githubusercontent.com/google/fonts/{FONTS_COMMIT}/ofl/fraunces/{remote}"
        # curl, not urllib: the python.org macOS build ships without a certificate bundle
        subprocess.run(["curl", "-sSfL", "-o", str(path), url], check=True)
    if hashlib.sha256(path.read_bytes()).hexdigest() != sha:
        sys.exit(f"{path} is not the pinned Fraunces file. Delete it and run again.")
    return path


# The three cuts of Fraunces the logo is drawn from. Soft terminals throughout, no wonky alternates.
WORD = Face(font("Fraunces.ttf"), {"opsz": 96, "wght": 430, "SOFT": 100, "WONK": 0})
BYLINE = Face(font("Fraunces-Italic.ttf"), {"opsz": 30, "wght": 430, "SOFT": 100, "WONK": 0})
LETTER = Face(font("Fraunces.ttf"), {"opsz": 144, "wght": 560, "SOFT": 100, "WONK": 0})
LETTER_SMALL = Face(font("Fraunces.ttf"), {"opsz": 60, "wght": 640, "SOFT": 100, "WONK": 0})

EM = 100.0  # wordmark size in SVG units; every other measure is a fraction of it
TRACK = -0.012
CAP = WORD.cap * EM / WORD.upem
DOTLESS_I = "ı"


@dataclass(frozen=True)
class Art:
    """A drawing with colour slots: {fg} lettering, {ac} the cherry, {bg} whatever shows through a knock-out."""

    box: Box
    body: str

    def moved(self, dx: float, dy: float, scale: float = 1.0) -> "Art":
        b = self.box
        box = Box(b.x0 * scale + dx, b.y0 * scale + dy, b.x1 * scale + dx, b.y1 * scale + dy)
        return Art(box, f'<g transform="translate({fmt(dx)} {fmt(dy)}) scale({fmt(scale)})">{self.body}</g>')


def group(*arts: Art, box: Box | None = None) -> Art:
    union = arts[0].box
    for a in arts[1:]:
        union = union.union(a.box)
    return Art(box or union, "".join(a.body for a in arts))


def path(d: str, slot: str = "fg") -> str:
    return f'<path fill="{{{slot}}}" d="{d}"/>'


def cherry(cx: float, cy: float, r: float, stem_slot: str = "fg") -> Art:
    """A flat disc and one stroke for the stalk. No outline, so it stays apart from the illustrations."""
    sx, sy = cx + r * 0.15, cy - r * 0.8
    ex, ey = sx + r * 1.7, sy - r * 2.1
    stalk = (
        f'<path fill="none" stroke="{{{stem_slot}}}" stroke-width="{fmt(r * 0.28)}" stroke-linecap="round" '
        f'd="M{fmt(sx)} {fmt(sy)}Q{fmt(sx + r * 0.35)} {fmt(sy - r * 1.5)} {fmt(ex)} {fmt(ey)}"/>'
    )
    disc = f'<circle cx="{fmt(cx)}" cy="{fmt(cy)}" r="{fmt(r)}" fill="{{ac}}"/>'
    return Art(Box(cx - r, ey - r * 0.14, ex + r * 0.14, cy + r), stalk + disc)


def lettering(text: str, x: float = 0, y: float = 0) -> Art:
    """Wordmark lettering. A dotless i gets the cherry where its dot was."""
    run = WORD.line(text, EM, x, y, tracking=TRACK)
    parts = [Art(run.box, path(run.d))]
    for name, pen_x in run.glyphs:
        if name == "dotlessi":
            dot_top = WORD.glyph_box("i", EM).y0
            stem = WORD.glyph_box(name, EM)
            parts.append(cherry(pen_x + stem.cx, y + dot_top + EM * 0.062, EM * 0.078))
    return group(*parts)


def byline(size: float, x: float, y: float, anchor: str) -> Art:
    at = {"start": lambda b: b.x0, "middle": lambda b: b.cx}[anchor]
    dx = x - at(BYLINE.line("by Marina Malek", size, tracking=0.01).box)
    run = BYLINE.line("by Marina Malek", size, dx, y, tracking=0.01)
    return Art(run.box, path(run.d))


def balanced(art: Art) -> Box:
    """A box whose middle is the middle of the capitals, so the lettering centres optically beside other text."""
    b = art.box
    half = max(-CAP / 2 - b.y0, b.y1 + CAP / 2)
    return Box(b.x0, -CAP / 2 - half, b.x1, -CAP / 2 + half)


def wordmark() -> Art:
    art = lettering(f"Baked {DOTLESS_I}n Chelsea")
    return Art(balanced(art), art.body)


def horizontal() -> Art:
    """Primary lockup: the wordmark, a hairline, and the byline on the same baseline."""
    word = lettering(f"Baked {DOTLESS_I}n Chelsea")
    gap = EM * 0.3
    x = word.box.x1 + gap
    rule = Art(Box(x, -CAP, x + 1.5, CAP * 0.14), f'<rect x="{fmt(x)}" y="{fmt(-CAP * 0.98)}" width="1.5" height="{fmt(CAP * 1.12)}" fill="{{fg}}" opacity=".3"/>')
    art = group(word, rule, byline(EM * 0.46, x + gap, 0, "start"))
    return Art(balanced(art), art.body)


def stacked() -> Art:
    """Two centred lines with the byline beneath, for footers, share cards and anywhere roughly square."""
    top = lettering(f"Baked {DOTLESS_I}n")
    cx = WORD.line(f"Baked {DOTLESS_I}n", EM, tracking=TRACK).box.cx
    bottom = WORD.line("Chelsea", EM, tracking=TRACK)
    leading = EM * 0.92
    return group(top, lettering("Chelsea", cx - bottom.box.cx, leading), byline(EM * 0.34, cx, leading + EM * 0.56, "middle"))


def mark_parts(small: bool) -> tuple[str, str]:
    """The B and its cherry inside a 100-unit disc. `small` is the cut for 16 to 32 pixels: heavier, no stalk."""
    face, size = (LETTER_SMALL, 68.0) if small else (LETTER, 64.0)
    cx, cy = (44.5, 53.0) if small else (44.0, 54.0)
    box = face.line("B", size).box
    b = face.line("B", size, cx - box.cx, cy - box.cy)
    if small:
        return b.d, '<circle cx="74" cy="25" r="9.5" fill="{ac}"/>'
    return b.d, cherry(72.5, 28.5, 7.2, stem_slot="bg").body


def mark(small: bool = False) -> Art:
    d, top = mark_parts(small)
    return Art(Box(0, 0, 100, 100), f'<circle cx="50" cy="50" r="50" fill="{{fg}}"/>{path(d, "bg")}{top}')


def mark_knockout(small: bool = False) -> Art:
    """One colour: the B and the cherry are holes in the disc."""
    d, top = mark_parts(small)
    holes = (path(d, "x") + top).replace("{x}", "#000").replace("{ac}", "#000").replace("{bg}", "#000")
    return Art(
        Box(0, 0, 100, 100),
        f'<mask id="m"><rect width="100" height="100" fill="#fff"/>{holes}</mask><circle cx="50" cy="50" r="50" fill="{{fg}}" mask="url(#m)"/>',
    )


def tile(scale: float, radius: float = 0) -> Art:
    """The mark's contents on a full square of ink, for icons the platform crops itself."""
    d, top = mark_parts(False)
    inner = Art(Box(0, 0, 100, 100), path(d, "bg") + top).moved(50 - 50 * scale, 50 - 50 * scale, scale)
    return Art(Box(0, 0, 100, 100), f'<rect width="100" height="100" rx="{fmt(radius)}" fill="{{fg}}"/>{inner.body}')


def svg(art: Art, fg: str, ac: str, bg: str = PAPER, title: str | None = None, pad: float = 0, attrs: str = "") -> str:
    b = art.box
    view = f"{fmt(b.x0 - pad)} {fmt(b.y0 - pad)} {fmt(b.w + 2 * pad)} {fmt(b.h + 2 * pad)}"
    label = f' role="img" aria-label="{title}"' if title else ""
    body = art.body.replace("{fg}", fg).replace("{ac}", ac).replace("{bg}", bg)
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}"{label}{attrs}>{body}</svg>\n'


# name suffix -> (lettering, cherry, knock-out). "color" is the default and has no suffix.
VERSIONS = {
    "": (INK, BERRY, PAPER),  # full colour, on paper and light photographs
    "-ink": (INK, INK, PAPER),  # one colour
    "-paper": (PAPER, BERRY, INK),  # reversed, on ink and dark photographs
    "-on-berry": (INK, PAPER, PAPER),  # on the berry surface, where paper lettering would fail contrast
}

NAME = "Baked in Chelsea by Marina Malek"


def write(path_: Path, text: str) -> None:
    path_.parent.mkdir(parents=True, exist_ok=True)
    path_.write_text(text)
    print(path_.relative_to(ROOT))


def png(svg_text: str, out: Path, width: int, background: str | None = None) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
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
    d, top = mark_parts(True)
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="Baked in Chelsea" style="color-scheme:light dark">'
        f'<circle cx="50" cy="50" r="50" fill="{INK}" style="fill:light-dark({INK},{PAPER})"/>'
        f'<path fill="{PAPER}" style="fill:light-dark({PAPER},{INK})" d="{d}"/>'
        f"{top.replace('{ac}', BERRY)}</svg>\n"
    )


EMAIL_LOGO = (340, 48)  # CSS pixels, mirrored by LOGO in worker/emails/layout.js; the PNG is twice that


def email_slab(b: Box) -> Box:
    """Padding round the lockup that lands the slab exactly on EMAIL_LOGO's proportions."""
    py = EM * 0.34
    h = b.h + 2 * py
    px = (h * EMAIL_LOGO[0] / EMAIL_LOGO[1] - b.w) / 2
    print(f"  email slab: left padding {px / (b.w + 2 * px) * EMAIL_LOGO[0]:.1f} CSS px")
    return Box(b.x0 - px, b.y0 - py, b.x1 + px, b.y1 + py)


def email_logo() -> str:
    """The horizontal lockup on a paper slab. Mail clients that darken the page leave images alone, so the
    lettering keeps a paper ground everywhere; on the light layout the slab is invisible."""
    art = horizontal()
    slab = email_slab(art.box)
    ground = f'<rect x="{fmt(slab.x0)}" y="{fmt(slab.y0)}" width="{fmt(slab.w)}" height="{fmt(slab.h)}" rx="{fmt(EM * 0.36)}" fill="{PAPER}"/>'
    return svg(Art(slab, ground + art.body), INK, BERRY)


def main() -> None:
    drawings = {"logo": horizontal(), "logo-stacked": stacked(), "wordmark": wordmark()}
    for suffix, (fg, ac, bg) in VERSIONS.items():
        for name, art in drawings.items():
            title = NAME if name != "wordmark" else "Baked in Chelsea"
            write(BRAND / f"{name}{suffix}.svg", svg(art, fg, ac, bg, title))
        one_colour = suffix == "-ink"
        write(BRAND / f"mark{suffix}.svg", svg(mark_knockout() if one_colour else mark(), fg, ac, bg, "Baked in Chelsea"))

    write(BRAND / "mark-small.svg", svg(mark(small=True), INK, BERRY, PAPER, "Baked in Chelsea"))
    write(BRAND / "icon-maskable.svg", svg(tile(0.8), INK, BERRY, PAPER, "Baked in Chelsea"))
    write(ROOT / "site/favicon.svg", favicon())

    png(svg(tile(0.9), INK, BERRY, PAPER), ROOT / "site/assets/apple-touch-icon.png", 180)
    png(email_logo(), BRAND / "logo-email.png", EMAIL_LOGO[0] * 2)
    png(svg(mark(), INK, BERRY, PAPER, pad=14), BRAND / "mark-512.png", 512, PAPER)

    with tempfile.TemporaryDirectory() as tmp:
        sizes = []
        for size in (16, 32, 48):
            out = Path(tmp) / f"{size}.png"
            subprocess.run(["rsvg-convert", "-w", str(size), "-o", str(out), "/dev/stdin"], input=svg(mark(small=size < 48), INK, BERRY, PAPER).encode(), check=True)
            sizes.append(str(out))
        subprocess.run(["magick", *sizes, str(ROOT / "site/favicon.ico")], check=True)
    print("site/favicon.ico")

    for name, art in drawings.items():
        print(f"  {name}: {fmt(art.box.w)} x {fmt(art.box.h)}  ratio {art.box.w / art.box.h:.4f}")
    print(f"  cap height {fmt(CAP)} of {fmt(EM)}")


if __name__ == "__main__":
    main()
