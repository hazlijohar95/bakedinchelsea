// @ts-check
// Turns the artboards exported from Paper into the brand kit's pictures: node tools/brand/kit.mjs <folder of exports>
//
// Export the page "Brand kit" in Paper (PNG at 1x; the ones kit-files.mjs names @2x at 2x; posters as PDF too), then
// run this. Paper writes Display P3, which most apps strip or misread, so colours are converted to sRGB first.
// Needs `magick` (ImageMagick), `cwebp` and `rsvg-convert` on PATH. Then run tools/brand/brands-page.mjs.

import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { qrSvg } from "../../site/js/qr.js";
import { KIT_FILES, kitPath, previewPath, previewSize } from "./kit-files.mjs";

const run = promisify(execFile);
const site = new URL("../../site", import.meta.url).pathname;
const SRGB = "/System/Library/ColorSync/Profiles/sRGB Profile.icc";
const source = process.argv[2];
if (!source) throw new Error("Say where the Paper exports are: node tools/brand/kit.mjs <folder>");
if (!existsSync(SRGB)) throw new Error(`No sRGB profile at ${SRGB}`);

/** @param {import("./kit-files.mjs").KitFile} file */
async function make(file) {
  const input = join(source, `${file.from}.png`);
  const out = site + kitPath(file);
  const preview = site + previewPath(file);
  for (const path of [out, preview]) mkdirSync(dirname(path), { recursive: true });

  const { stdout } = await run("magick", ["identify", "-format", "%w %h", input]);
  const [w, h] = stdout.split(" ").map(Number);
  if (w < file.width || h < file.height) throw new Error(`${file.from} is ${w}x${h}, smaller than the file it makes`);
  if (Math.abs(w / h / (file.width / file.height) - 1) > 0.002) throw new Error(`${file.from} is the wrong shape`);

  const toSize = ["-profile", SRGB, "-resize", `${file.width}x${file.height}!`, "-strip", "-alpha", "off"];
  const encode = file.type === "jpg" ? ["-quality", "88", "-sampling-factor", "4:4:4"] : ["-depth", "8"];
  await run("magick", [input, ...toSize, ...encode, out]);

  const small = previewSize(file);
  const shrunk = join(tmpdir(), `kit-${file.id}.png`);
  await run("magick", [out, "-resize", `${small.width}x${small.height}!`, shrunk]);
  await run("cwebp", ["-quiet", "-q", "82", "-m", "6", shrunk, "-o", preview]);

  if (file.pdf) copyFileSync(join(source, `${file.from.replace("@2x", "")}.pdf`), site + kitPath(file, "pdf"));
  const { size } = statSync(out);
  if (file.max && size > file.max) throw new Error(`${basename(out)} is ${size} bytes; the platform takes ${file.max}`);
  return size;
}

const queue = [...KIT_FILES];
/** @type {number[]} */
const sizes = [];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let file = queue.shift(); file; file = queue.shift()) sizes.push(await make(file));
  }),
);

// The poster's QR code on its own, for a table card or a box.
const qr = `${site}/assets/brand-kit/extra/baked-in-chelsea-qr-code`;
writeFileSync(`${qr}.svg`, `${qrSvg("https://bakedinchelsea.com", { label: "bakedinchelsea.com" })}\n`);
await run("rsvg-convert", ["-w", "1200", "-b", "white", "-o", `${qr}.png`, `${qr}.svg`]);

const total = sizes.reduce((sum, size) => sum + size, 0);
console.log(`${sizes.length} pictures, ${(total / 1024 / 1024).toFixed(1)} MB`);
