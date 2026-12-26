// Writes the pictures at the top of the emails to site/assets/email/: each cake on its table, in the butter room for
// whole-cake orders and the blush room for pop-ups and the waitlist. They are PNGs because Gmail strips SVG, drawn at
// twice the size an email shows them. Run it after changing a cake or a room:
//
//   node tools/art/email.mjs
//
// Needs rsvg-convert and magick on the path (brew install librsvg imagemagick).

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRAWN } from "../../worker/domain/catalog.js";
import { ART } from "../../worker/emails/layout.js";
import { drawCake } from "./cake.mjs";
import { drawRoom } from "./room.mjs";

const site = new URL("../../site/", import.meta.url).pathname;
const out = join(site, "assets/email");
const work = mkdtempSync(join(tmpdir(), "bic-email-art-"));
const logo = readFileSync(join(site, "assets/brand/logo.svg"), "utf8");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const { room, window } of [
  { room: "butter", window: "casement" },
  { room: "blush", window: "fanlight" },
]) {
  const wall = drawRoom({ room, window, format: "email", logo });
  for (const slug of DRAWN) {
    // The room and the cake share one set of coordinates, so the cake goes in as it is, over the linen.
    const svg = join(work, "art.svg");
    const png = join(work, "art.png");
    writeFileSync(svg, wall.replace(/<\/svg>\s*$/, `${drawCake(slug, "own")}</svg>`));
    execFileSync("rsvg-convert", ["-w", String(ART.width * 2), "-h", String(ART.height * 2), svg, "-o", png]);
    const file = join(out, `${room}-${slug}.png`);
    // The drawings are flat colour, so a small palette looks the same at a fraction of the weight.
    execFileSync("magick", [
      png,
      "-strip",
      "+dither",
      "-colors",
      "96",
      "-define",
      "png:compression-level=9",
      `PNG8:${file}`,
    ]);
    console.log(`site/assets/email/${room}-${slug}.png  ${(statSync(file).size / 1024).toFixed(1)} KB`);
  }
}
rmSync(work, { recursive: true, force: true });
