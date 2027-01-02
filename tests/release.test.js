// Emailing the whole waitlist at once, by Resend: a hundred to a request, each person once, whatever goes wrong. What
// opening slices to everyone does with real people and slices is in waitlist.test.js.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { PHOTOS } from "../worker/admin/shared/photos.js";
import { inEmails } from "../worker/domain/photos.js";
import { keepAfter, releaseSize } from "../worker/domain/rounds.js";
import { release } from "../worker/emails/waitlist.js";
import { waitlistEmailAll } from "../worker/notify.js";
import { adminHarness } from "./support/admin.js";

const realFetch = globalThis.fetch;
console.log = () => {};
console.error = () => {};

/** @type {ReturnType<typeof adminHarness>} */
let h;
/** Each request Resend took: its path, its key and who it was to. @type {{ path: string, key: string | null, to: string[] }[]} */
let sent;
/** How Resend answers a request: a status, or "down" for no answer. @type {(path: string, to: string[]) => number | "down"} */
let answer;

beforeEach(() => {
  sent = [];
  answer = () => 200;
  h = adminHarness({ env: { DEV: "0", MAIL_FROM: "hello@bakedinchelsea.com", RESEND_API_KEY: "re_test" } });
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    const body = JSON.parse(String(init?.body));
    const to = [body].flat().flatMap((m) => m.to);
    const status = answer(path, to);
    if (status === "down") throw new TypeError("fetch failed");
    if (status === 200) sent.push({ path, key: new Headers(init?.headers).get("idempotency-key"), to });
    return Response.json({ data: [] }, { status });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const people = Array.from({ length: 230 }, (_, i) => ({ id: `e${i}`, email: `p${i}@example.com` }));
const everyone = people.map((e) => e.email);
const mail = () => ({ subject: "Cake", html: "<p>Cake</p>", text: "Cake" });
const send = () => waitlistEmailAll(h.env, "waitlist_release", people, mail);
const reached = () => sent.flatMap((s) => s.to);

test("everyone hears once, a hundred to a request", async () => {
  await send();
  assert.deepEqual(
    sent.map((s) => [s.path, s.to.length]),
    [
      ["/emails/batch", 100],
      ["/emails/batch", 100],
      ["/emails/batch", 30],
    ],
  );
  assert.deepEqual(reached(), everyone);
  await send();
  assert.equal(sent.length, 3, "a second run finds them all told");
});

test("a hundred that got no answer go again with the same key, so Resend can tell it has had them", async () => {
  /** @type {(string | null)[]} */
  const keys = [];
  const post = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    keys.push(new Headers(init?.headers).get("idempotency-key"));
    return post(input, init);
  };
  answer = (_, to) => (to.includes("p150@example.com") ? "down" : 200);
  await send();
  assert.equal(reached().length, 130);
  // Resend did get them, and says the words have changed since.
  answer = () => 409;
  await send();
  assert.equal(keys.length, 4);
  assert.equal(keys[3], keys[1]);
  answer = () => 200;
  await send();
  assert.equal(keys.length, 4, "taken as sent");
});

test("one address Resend can't use doesn't stop the others in its hundred", { timeout: 60_000 }, async () => {
  const few = people.slice(0, 5);
  answer = (_, to) => (to.includes("p3@example.com") ? 422 : 200);
  await waitlistEmailAll(h.env, "waitlist_release", few, mail);
  assert.deepEqual(
    reached().sort(),
    ["p0", "p1", "p2", "p4"].map((p) => `${p}@example.com`),
  );
});

test("the whole waitlist's slices come before those kept for the list", () => {
  const flavours = [7, 2, 5].map((preorderable) => ({ preorderable, released: 0 }));
  const inv = { poolLeft: 14, flavours };
  assert.equal(releaseSize({ inv }, 5), 12);
  assert.equal(keepAfter({ inv }, { keep: 10, each: 5 }), 2);
  assert.equal(keepAfter({ inv }, { keep: 1, each: 5 }), 1);
  assert.equal(keepAfter({ inv }, { keep: 10, each: null }), 10);
});

test("the email says how many there are, for how many people, and never more than that", () => {
  const popup = /** @type {import("../worker/domain/popup.js").Popup} */ ({
    ...{ id: "popup-02", title: "The Secret Pop Up", venue: "Somewhere", area: "Chelsea", mapsQuery: "" },
    ...{ startsAt: "2027-02-06T14:00:00+08:00", endsAt: "2027-02-06T16:00:00+08:00", priceSen: 3000, perPersonMax: 1 },
  });
  const reader = { id: "s1", waitlistId: "", accessKey: "k1", code: "", name: "Aisha <b>", email: "", popupId: null };
  const e = { ...reader, hears: false, invited: false, placeId: null };
  const cakes = [
    { name: "Black Forest", detail: "5 slices", photo: "08_november17_studio", art: "black-forest" },
    { name: "Something New", detail: "3 slices", photo: null, art: "" },
  ];
  const mixed = release(e, popup, { cakes, each: null, slices: 8, people: 1671 }, "https://x.test");
  assert.equal(mixed.subject, "8 slices. First come, first served.");
  assert.match(mixed.text, /went to more than 1,600 people, for 8 slices, so not everyone will get one/);
  assert.match(mixed.text, /- Something New: 3 slices/);
  assert.match(mixed.html, /x\.test\/assets\/email\/08_november17_studio\.jpg/);
  assert.match(mixed.html, /x\.test\/assets\/email\/blush-[a-z-]+\.png/, "one without a photo is drawn");
  assert.ok(!mixed.html.includes("<b>"), "a name is never markup");
  const same = release({ ...e, hears: true }, popup, { cakes, each: 5, slices: 10, people: 90 }, "https://x.test");
  assert.equal(same.subject, "5 slices of every cake. First come, first served.");
  assert.match(same.text, /went to 90 people/);
  assert.doesNotMatch(same.text, /Email me about the next one/);
});

test("every studio photo is ready for emails", () => {
  const missing = PHOTOS.filter(inEmails).filter(
    (p) => !existsSync(new URL(`../site/assets/email/${p}.jpg`, import.meta.url)),
  );
  assert.deepEqual(missing, [], "run node tools/email-photos.mjs");
});
