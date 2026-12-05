// Builds every app icon and iOS launch screen from two source SVGs. Rerun it whenever the brand mark changes:
//
//   node tools/pwa-icons.mjs [--mark path.svg] [--maskable path.svg] [--background "#F6B7C6"]
//
// Sources, first found wins:
//   mark      --mark, site/assets/brand/mark.svg, tools/pwa-icon-source/mark.svg (temporary)
//   maskable  --maskable, site/assets/brand/icon-maskable.svg, tools/pwa-icon-source/icon-maskable.svg (temporary)
//   mono      --monochrome, site/assets/brand/monochrome.svg, else the brand mark turned black, else
//             tools/pwa-icon-source/monochrome.svg (temporary)
//
// The mark is the logo on a transparent ground, with a viewBox. It is placed on a square tile of --background for
// the "any" icons and the Apple touch icon, turned to solid black for the monochrome icon, and centred on paper for
// the launch screens. The maskable source is used as it is, full bleed, so it must keep its art inside the central
// 80% circle. Needs rsvg-convert (brew install librsvg).

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { LAUNCH_SCREENS } from "../site/js/app/head.js";

const root = new URL("..", import.meta.url).pathname;
const { values } = parseArgs({
  options: {
    mark: { type: "string" },
    maskable: { type: "string" },
    monochrome: { type: "string" },
    background: { type: "string", default: "#F6B7C6" },
  },
});

const PAPER = "#FAF7F0";
const out = join(root, "site/assets/icons");
const work = mkdtempSync(join(tmpdir(), "bic-icons-"));

/** @param {string} label @param {(string | undefined)[]} paths */
function source(label, paths) {
  const path = paths.find((p) => p && existsSync(p));
  if (!path) throw new Error(`No source for ${label}`);
  console.log(`${label}: ${path.replace(root, "")}`);
  return readFileSync(path, "utf8");
}
const brand = (/** @type {string} */ name) => join(root, "site/assets/brand", name);
const temporary = (/** @type {string} */ name) => join(root, "tools/pwa-icon-source", name);

const mark = source("mark", [values.mark, brand("mark.svg"), temporary("mark.svg")]);
const maskable = source("maskable", [values.maskable, brand("icon-maskable.svg"), temporary("icon-maskable.svg")]);
const markIsBrand = Boolean(values.mark) || existsSync(brand("mark.svg"));

/**
 * The source as a nested <svg> filling the given box, keeping its own viewBox and aspect ratio.
 * @param {string} svg @param {number} x @param {number} y @param {number} size
 */
function place(svg, x, y, size) {
  const body = svg
    .replace(/<\?xml[^>]*>/, "")
    .replace(/<!DOCTYPE[^>]*>/i, "")
    .trim();
  const open = body.match(/^<svg\b[^>]*>/)?.[0];
  if (!open || !/viewBox=/.test(open)) throw new Error("A source SVG needs a viewBox on its root element");
  const attrs = open.replace(/\s(width|height|x|y)="[^"]*"/g, "").replace(/^<svg/, "");
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}"${attrs}${body.slice(open.length)}`;
}

/** Every painted colour to black, for launchers that tint the icon by its alpha alone. @param {string} svg */
const blacken = (svg) => svg.replace(/(fill|stroke)="(?!none)[^"]*"/g, '$1="#000"');
const monochrome =
  values.monochrome || existsSync(brand("monochrome.svg")) || !markIsBrand
    ? blacken(source("monochrome", [values.monochrome, brand("monochrome.svg"), temporary("monochrome.svg")]))
    : blacken(mark);

/** @param {string} inner @param {number} w @param {number} h @param {string | null} background */
const canvas = (inner, w, h, background) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${background ? `<rect width="${w}" height="${h}" fill="${background}"/>` : ""}${inner}</svg>`;

/** The mark on a 100-unit tile, filling `share` of it. @param {string} svg @param {number} share @param {string | null} background */
const tile = (svg, share, background) =>
  canvas(place(svg, (100 - share * 100) / 2, (100 - share * 100) / 2, share * 100), 100, 100, background);

/** @param {string} name @param {string} svg @param {number} width @param {number} [height] */
function png(name, svg, width, height = width) {
  const src = join(work, `${name}.svg`);
  writeFileSync(src, svg);
  execFileSync("rsvg-convert", ["-w", String(width), "-h", String(height), "-o", join(out, `${name}.png`), src]);
}

const background = values.background ?? "#F6B7C6";
png("icon-192", tile(mark, 0.84, background), 192);
png("icon-512", tile(mark, 0.84, background), 512);
png("maskable-192", maskable, 192);
png("maskable-512", maskable, 512);
// iOS rounds the corners itself and shows transparency as black, so the tile is full bleed.
png("apple-touch-icon", tile(mark, 0.74, background), 180);
png("monochrome-512", tile(monochrome, 0.7, null), 512);

for (const [w, h, r] of LAUNCH_SCREENS) {
  const size = 132;
  png(
    `launch-${w}x${h}@${r}x`,
    canvas(place(mark, (w - size) / 2, (h - size) / 2 - 24, size), w, h, PAPER),
    w * r,
    h * r,
  );
}
console.log(`Wrote 6 icons and ${LAUNCH_SCREENS.length} launch screens to site/assets/icons/`);
