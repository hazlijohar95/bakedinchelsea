// The posters a pop-up can use as its cover: every one listed has its files at the right size, and none is forgotten.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { photoLabel } from "../worker/admin/shared/ui.js";
import { isPoster, POSTERS, posterWords } from "../worker/domain/posters.js";
import { photoSize, shareImage } from "../worker/shop/layout.js";

const IMG = new URL("../site/assets/img/", import.meta.url);

/** Width and height of a lossy WebP. @param {string} file */
function webpSize(file) {
  const b = readFileSync(new URL(file, IMG));
  assert.equal(b.toString("latin1", 12, 16), "VP8 ", `${file} is a plain lossy WebP`);
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}

test("the posters listed are the poster files in site/assets/img, each in both sizes", () => {
  const files = readdirSync(IMG).filter(isPoster).sort();
  assert.deepEqual(files, POSTERS.flatMap(({ stem }) => [`${stem}.webp`, `${stem}_s.webp`]).sort());
  for (const { stem } of POSTERS) {
    const { small, large, height } = photoSize(stem);
    assert.deepEqual(webpSize(`${stem}.webp`), [large, height]);
    assert.deepEqual(webpSize(`${stem}_s.webp`), [small, (small * height) / large]);
  }
});

test("every poster has its share card, where its words aren't cropped", () => {
  for (const { stem } of POSTERS) {
    assert.equal(shareImage(stem), `/assets/og/${stem}.jpg`);
    assert.ok(
      existsSync(new URL(`../site/assets/og/${stem}.jpg`, import.meta.url)),
      `run node tools/brand/og.mjs poster`,
    );
  }
});

test("a poster is called by what it says, and a photo isn't a poster", () => {
  assert.equal(photoLabel("poster_candle"), "Poster, “Our second pop-up.”");
  assert.equal(posterWords("01_december01"), "");
  assert.equal(isPoster("01_december01"), false);
});
