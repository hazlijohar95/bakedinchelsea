// Guards the content Marina edits: a mistake here fails `npm run check` instead of breaking the live page.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { CAKES, POPUPS, PRESS, SITE } from "../site/content.js";
import { spots } from "../site/js/illustrations.js";
import { schedule } from "../site/js/schedule.js";

const image = (name) => new URL(`../site/assets/img/${name}`, import.meta.url);

test("every pop-up has valid times and a unique id", () => {
  assert.doesNotThrow(() => schedule(POPUPS));
});

test("every pop-up icon has a drawing", () => {
  for (const popup of POPUPS) {
    for (const { icon } of [...popup.notes, ...popup.partners]) {
      assert.ok(icon in spots, `Pop-up "${popup.id}" uses an icon with no drawing: "${icon}"`);
    }
  }
});

test("every cake photo exists in both sizes", () => {
  for (const { image: stem } of CAKES) {
    assert.ok(existsSync(image(`${stem}.webp`)), `Missing site/assets/img/${stem}.webp`);
    assert.ok(existsSync(image(`${stem}_s.webp`)), `Missing site/assets/img/${stem}_s.webp`);
  }
});

test("links are full https addresses", () => {
  const links = [
    SITE.links.instagram,
    SITE.links.threads,
    ...POPUPS.flatMap((p) => p.partners.map((partner) => partner.url)),
    ...PRESS.map((p) => p.url),
  ].filter(Boolean);
  for (const link of links) assert.match(link, /^https:\/\//, `Not a full https link: ${link}`);
});

test("the order link is a path on this site or a full https address", () => {
  if (SITE.orderUrl) assert.match(SITE.orderUrl, /^(\/[a-z0-9/-]*|https:\/\/\S+)$/);
});

test("a WhatsApp number, if set, is digits only", () => {
  if (SITE.contact.whatsapp) assert.match(SITE.contact.whatsapp, /^\d{8,15}$/);
});
