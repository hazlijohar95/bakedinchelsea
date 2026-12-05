"""Text to outlined SVG paths: instance a variable font, shape with HarfBuzz, emit path data."""

from __future__ import annotations

import io
import math
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

Matrix = tuple[float, float, float, float, float, float]


def fmt(n: float) -> str:
    return f"{n:.2f}".rstrip("0").rstrip(".")


@dataclass(frozen=True)
class Box:
    x0: float
    y0: float
    x1: float
    y1: float

    @property
    def w(self) -> float:
        return self.x1 - self.x0

    @property
    def h(self) -> float:
        return self.y1 - self.y0

    @property
    def cx(self) -> float:
        return (self.x0 + self.x1) / 2

    @property
    def cy(self) -> float:
        return (self.y0 + self.y1) / 2

    def union(self, other: "Box") -> "Box":
        return Box(min(self.x0, other.x0), min(self.y0, other.y0), max(self.x1, other.x1), max(self.y1, other.y1))


@dataclass(frozen=True)
class Run:
    """Outlined text. `d` is in SVG units with the baseline at y and the pen starting at x."""

    d: str
    box: Box  # ink bounds
    advance: float  # pen travel, without the trailing tracking
    glyphs: tuple[tuple[str, float], ...]  # (glyph name, pen x) for placing details against a letter


class Face:
    def __init__(self, path: Path, axes: dict[str, float]):
        font = TTFont(path)
        if "fvar" in font:
            font = instantiateVariableFont(font, axes, inplace=False)
        buf = io.BytesIO()
        font.save(buf)
        self.tt = TTFont(io.BytesIO(buf.getvalue()))
        self.glyphs = self.tt.getGlyphSet()
        self.upem = self.tt["head"].unitsPerEm
        self.hb = hb.Font(hb.Face(buf.getvalue()))
        self.cap = self.tt["OS/2"].sCapHeight
        self.xh = self.tt["OS/2"].sxHeight

    def _draw(self, name: str, m: Matrix) -> tuple[str, Box | None]:
        pen = SVGPathPen(self.glyphs, ntos=fmt)
        self.glyphs[name].draw(TransformPen(pen, m))
        bounds = BoundsPen(self.glyphs)
        self.glyphs[name].draw(TransformPen(bounds, m))
        return pen.getCommands(), Box(*bounds.bounds) if bounds.bounds else None

    def glyph_box(self, name: str, size: float) -> Box:
        """Ink bounds of one glyph at `size`, origin at its pen position, y down."""
        s = size / self.upem
        _, box = self._draw(name, (s, 0, 0, -s, 0, 0))
        assert box, name
        return box

    def shape(self, text: str, tracking: float, features: dict[str, bool] | None):
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        hb.shape(self.hb, buf, features or {})
        names = [self.hb.glyph_to_string(i.codepoint) for i in buf.glyph_infos]
        out, pen = [], 0.0
        for name, pos in zip(names, buf.glyph_positions):
            out.append((name, pen + pos.x_offset, pos.y_offset))
            pen += pos.x_advance + tracking * self.upem
        return out, pen - tracking * self.upem

    def line(
        self,
        text: str,
        size: float,
        x: float = 0,
        y: float = 0,
        tracking: float = 0,
        features: dict[str, bool] | None = None,
        nudge: dict[int, float] | None = None,
    ) -> Run:
        """`tracking` is in em. `nudge` moves glyph i and everything after it by that many em (hand kerning)."""
        s = size / self.upem
        placed, advance = self.shape(text, tracking, features)
        ds, box, shift, glyphs = [], None, 0.0, []
        for i, (name, gx, gy) in enumerate(placed):
            shift += (nudge or {}).get(i, 0) * self.upem
            px = x + (gx + shift) * s
            d, b = self._draw(name, (s, 0, 0, -s, px, y - gy * s))
            glyphs.append((name, px))
            if b:
                ds.append(d)
                box = b if box is None else box.union(b)
        assert box, text
        return Run("".join(ds), box, (advance + shift) * s, tuple(glyphs))

    def arc(self, text: str, size: float, cx: float, cy: float, r: float, mid_deg: float, tracking: float = 0, inside: bool = False) -> str:
        """Text on a circle, centred on `mid_deg` (0 is the top, clockwise). `inside` reads along the bottom."""
        s = size / self.upem
        placed, advance = self.shape(text, tracking, None)
        total = advance * s
        ds = []
        for name, gx, _ in placed:
            adv = self.tt["hmtx"][name][0] * s
            along = gx * s + adv / 2 - total / 2
            a = math.radians(mid_deg) + (-along / r if inside else along / r)
            px, py = cx + r * math.sin(a), cy - r * math.cos(a)
            rot = a + (math.pi if inside else 0)
            c, sn = math.cos(rot), math.sin(rot)
            # glyph space: centre the advance on the origin, y up; then rotate and move onto the circle
            m = (s * c, s * sn, s * sn, -s * c, px - (adv / 2) * c, py - (adv / 2) * sn)
            d, _ = self._draw(name, m)
            ds.append(d)
        return "".join(ds)


@lru_cache(maxsize=None)
def face(path: str, **axes: float) -> Face:
    return Face(Path(path), axes)
