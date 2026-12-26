// Builds the manifest icons and the iOS launch screens from the brand SVGs that tools/brand/build.py writes. Rerun
// it after the logo changes:
//
//   node tools/pwa-icons.mjs [--mark path.svg] [--maskable path.svg] [--monochrome path.svg]
//
// Defaults are in site/assets/brand/: mark.svg (the label-black disc) for the "any" icons and the launch screens,
// icon-maskable.svg (already inside the 80% safe zone on ink) full bleed for the maskable icons, and mark-ink.svg
// for the monochrome icon, whose letter is cut out of the disc so the shape survives a launcher keeping only alpha.
// The Apple touch icon and the favicons come from build.py. Needs rsvg-convert (brew install librsvg).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { LAUNCH_SCREENS } from "../site/js/app/head.js";

const root = new URL("..", import.meta.url).pathname;
const brand = (/** @type {string} */ name) => join(root, "site/assets/brand", name);
const { values } = parseArgs({
  options: {
    mark: { type: "string", default: brand("mark.svg") },
    maskable: { type: "string", default: brand("icon-maskable.svg") },
    monochrome: { type: "string", default: brand("mark-ink.svg") },
  },
});

const PAPER = "#FFFFFF";
const out = join(root, "site/assets/icons");
const work = mkdtempSync(join(tmpdir(), "bic-icons-"));
const read = (/** @type {string | undefined} */ path) => readFileSync(String(path), "utf8");
const mark = read(values.mark);
const maskable = read(values.maskable);
const monochrome = read(values.monochrome).replaceAll('fill="#1a1622"', 'fill="#000"');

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

/** @param {string} name @param {string} svg @param {number} width @param {number} [height] */
function png(name, svg, width, height = width) {
  const src = join(work, `${name}.svg`);
  writeFileSync(src, svg);
  execFileSync("rsvg-convert", ["-w", String(width), "-h", String(height), "-o", join(out, `${name}.png`), src]);
}

png("icon-192", mark, 192);
png("icon-512", mark, 512);
png("maskable-192", maskable, 192);
png("maskable-512", maskable, 512);
png("monochrome-512", monochrome, 512);

for (const [w, h, r] of LAUNCH_SCREENS) {
  const size = 132;
  png(
    `launch-${w}x${h}@${r}x`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${PAPER}"/>${place(mark, (w - size) / 2, (h - size) / 2 - 24, size)}</svg>`,
    w * r,
    h * r,
  );
}
console.log(`Wrote 5 icons and ${LAUNCH_SCREENS.length} launch screens to site/assets/icons/`);
