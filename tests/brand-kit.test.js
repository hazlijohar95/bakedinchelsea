import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { crc32 as referenceCrc } from "node:zlib";
import { fit } from "../site/js/brands/partner.js";
import { crc32, zip } from "../site/js/brands/zip.js";
import { brandsPage, colourFiles, SLOTS } from "../tools/brand/brands-page.mjs";
import { KIT_FILES, kitPath, previewPath } from "../tools/brand/kit-files.mjs";

const site = new URL("../site/", import.meta.url);
const file = (path) => new URL(path.replace(/^\//, ""), site);
const page = readFileSync(file("brands/index.html"), "utf8");
const downloads = [...page.matchAll(/href="([^"]+)" download/g)].map((m) => m[1]);

/** Width and height from the file itself. */
function pixels(path) {
  const bytes = readFileSync(file(path));
  if (path.endsWith(".png")) return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  for (let at = 2; at < bytes.length; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xc2) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
  }
  throw new Error(`${path} has no size`);
}

test("/brands and its colour files match what tools/brand/brands-page.mjs writes", () => {
  assert.equal(page, brandsPage(), "run node tools/brand/brands-page.mjs");
  for (const [path, text] of Object.entries(colourFiles())) assert.equal(readFileSync(file(path), "utf8"), text, path);
});

test("every kit picture is exactly the size its platform asks for, and under its upload limit", () => {
  for (const item of KIT_FILES) {
    const path = kitPath(item);
    assert.deepEqual(pixels(path), [item.width, item.height], path);
    if (item.max) assert.ok(statSync(file(path)).size <= item.max, `${path} is over the platform's limit`);
    assert.ok(existsSync(file(previewPath(item))), `${path} has no preview`);
  }
});

test("no kit picture carries a camera's data, a place or a colour profile that dulls it", () => {
  for (const item of KIT_FILES) {
    const text = readFileSync(file(kitPath(item))).toString("latin1");
    for (const mark of ["Exif\0", "GPSLatitude", "ns.adobe.com", "ICC_PROFILE", "iCCP"])
      assert.ok(!text.includes(mark), `${kitPath(item)} contains ${JSON.stringify(mark)}`);
  }
});

test("/brands offers every file in the kit, and the kit holds nothing /brands leaves out", () => {
  const kit = readdirSync(file("assets/brand-kit/"), { recursive: true })
    .map(String)
    .filter((name) => /\.\w+$/.test(name) && !name.startsWith("preview/") && !name.endsWith(".DS_Store"))
    .map((name) => `/assets/brand-kit/${name}`);
  assert.deepEqual(
    kit.filter((path) => !downloads.includes(path)),
    [],
  );
  const names = [...new Set(downloads)].map((path) => path.split("/").pop());
  assert.equal(new Set(names).size, names.length, "two files would share a name");
});

test("a partner's logo stays inside the blank card, whatever its shape", () => {
  for (const [id, [x, y, w, h]] of Object.entries(SLOTS)) {
    const item = KIT_FILES.find((f) => f.id === id);
    assert.ok(item && x + w <= item.width && y + h <= item.height, `${id}'s card is off the picture`);
    for (const [lw, lh] of [
      [4000, 100],
      [100, 4000],
      [50, 50],
    ]) {
      const place = fit(lw, lh, [x, y, w, h]);
      assert.ok(place.x >= x - 1e-6 && place.y >= y - 1e-6);
      assert.ok(place.x + place.width <= x + w + 1e-6 && place.y + place.height <= y + h + 1e-6);
      assert.ok(Math.abs(place.width / place.height - lw / lh) < 1e-6, "stretched");
    }
  }
});

test("the zip opens: headers, directory, names and checksums agree with the format", () => {
  const files = [
    { name: "logo/label.svg", bytes: new TextEncoder().encode("<svg/>") },
    { name: "words/naïve.txt", bytes: new TextEncoder().encode("Kuala Lumpur") },
    { name: "empty.txt", bytes: new Uint8Array() },
  ];
  assert.equal(crc32(files[1].bytes), referenceCrc(files[1].bytes));
  const archive = Buffer.concat(zip(files, new Date(2026, 11, 25, 9, 30, 0)));
  const end = archive.length - 22;
  assert.equal(archive.readUInt32LE(end), 0x06054b50);
  assert.equal(archive.readUInt16LE(end + 10), files.length);
  let at = archive.readUInt32LE(end + 16);
  assert.equal(at + archive.readUInt32LE(end + 12), end, "the directory runs up to the end record");
  for (const { name, bytes } of files) {
    assert.equal(archive.readUInt32LE(at), 0x02014b50);
    const nameLength = archive.readUInt16LE(at + 28);
    assert.equal(archive.toString("utf8", at + 46, at + 46 + nameLength), name);
    const local = archive.readUInt32LE(at + 42);
    assert.equal(archive.readUInt32LE(local), 0x04034b50);
    assert.equal(archive.readUInt32LE(local + 14), referenceCrc(bytes));
    const start = local + 30 + archive.readUInt16LE(local + 26);
    assert.deepEqual(archive.subarray(start, start + archive.readUInt32LE(local + 18)), Buffer.from(bytes));
    at += 46 + nameLength;
  }
});
