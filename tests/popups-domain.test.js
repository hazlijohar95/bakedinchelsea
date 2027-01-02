// Pop-ups without a database: the QR encoder, the rules in worker/domain/popup.js and parsing door taps.
import assert from "node:assert/strict";
import { test } from "node:test";
import { icon as draw } from "../site/js/icons.js";
import { encodeQr, formatBits, qrSvg, rsRemainder } from "../site/js/qr.js";
import {
  accessKept,
  defaultCutoff,
  earlyFrom,
  earlyNow,
  earlyUntil,
  editProblem,
  emailKey,
  endedNow,
  ICONS,
  inventory,
  inviteOnly,
  keptForList,
  opensAt,
  parsePopupForm,
  parsePreorder,
  passport,
  phaseOf,
  windowsOf,
} from "../worker/domain/popup.js";
import { parseItem } from "../worker/popups/door.js";
import { passportCard } from "../worker/shop/member.js";

const HOUR = 60 * 60_000;

/** @param {Partial<import("../worker/domain/popup.js").Popup>} [over] @returns {import("../worker/domain/popup.js").Popup} */
const popup = (over = {}) => ({
  id: "popup-02",
  status: "published",
  title: "Pop-up №2",
  venue: "Venue",
  area: "Area",
  mapsQuery: "",
  startsAt: "2027-01-09T11:00:00+08:00",
  endsAt: "2027-01-09T14:00:00+08:00",
  notes: [],
  partners: [],
  cover: "",
  priceSen: 3000,
  perPersonMax: 2,
  walkinReserve: 0,
  listReserve: 0,
  opensAt: null,
  cutoffAt: null,
  earlyHours: 0,
  windowMinutes: 0,
  windowCapacity: 0,
  flavours: [
    { slug: "black-forest", name: "Black Forest", stock: 10 },
    { slug: "mango", name: "Mango & Cream", stock: 10 },
  ],
  publishedAt: "2027-01-01T09:00:00+08:00",
  cancelledAt: null,
  changedAt: null,
  listOpen: false,
  invitesOpen: false,
  revision: 0,
  createdAt: "2027-01-01T08:00:00+08:00",
  updatedAt: "2027-01-01T08:00:00+08:00",
  ...over,
});

/** @param {Record<string, [number, number]>} [byFlavour]  slug: [held, tally] */
const usage = (byFlavour = {}, windows = {}) => {
  const flavours = new Map(Object.entries(byFlavour).map(([slug, [held, tally]]) => [slug, { held, tally }]));
  const held = [...flavours.values()].reduce((n, f) => n + f.held, 0);
  return { flavours, held, listHeld: 0, passes: held ? 1 : 0, windows: new Map(Object.entries(windows)) };
};

test("the QR encoder matches the standard's worked examples", () => {
  // ISO/IEC 18004 Annex I: "01234567" at 1-M, error correction codewords.
  assert.deepEqual(
    rsRemainder([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10),
    [196, 35, 39, 119, 235, 215, 231, 226, 93, 23],
  );
  assert.equal(formatBits(0).toString(2).padStart(15, "0"), "101010000010010");
  assert.equal(encodeQr("BIC-7K2M9Q").size, 21);
  assert.equal(encodeQr(`https://bakedinchelsea.com/pass/BIC-7K2M9Q?k=${"a".repeat(32)}`).size, 37);
  assert.equal(encodeQr("x".repeat(200)).size, 57);
  assert.throws(() => encodeQr("x".repeat(300)));
});

test("a QR code has its three finder patterns and a quiet zone", () => {
  const { size, dark } = encodeQr("BIC-7K2M9Q");
  const at = (x, y) => dark[y][x];
  for (const [ox, oy] of [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ]) {
    for (let i = 0; i < 7; i++) {
      assert.ok(at(ox + i, oy) && at(ox + i, oy + 6) && at(ox, oy + i) && at(ox + 6, oy + i), "finder ring");
    }
    assert.ok(!at(ox + 1, oy + 1) && at(ox + 3, oy + 3), "finder gap and centre");
  }
  const svg = qrSvg("BIC-7K2M9Q", { label: "Pass BIC-7K2M9Q" });
  assert.match(svg, /^<svg class="qr" viewBox="0 0 29 29"[^>]*role="img"[^>]*><title>Pass BIC-7K2M9Q<\/title>/);
  assert.match(svg, /<rect [^>]*fill="#fff"/);
});

test("every pop-up icon has a drawing", () => {
  for (const icon of ICONS) assert.match(draw(icon), /<(path|circle|rect)/, icon);
});

test("people are matched by email however they type it", () => {
  assert.equal(emailKey(" Aisha.R+popup@Gmail.com "), "aishar@gmail.com");
  assert.equal(emailKey("aishar@googlemail.com"), "aishar@gmail.com");
  assert.equal(emailKey("a.isha+x@example.com"), "a.isha@example.com");
});

test("collection windows follow the times, across midnight in Malaysia", () => {
  const late = popup({ startsAt: "2027-01-09T23:00:00+08:00", endsAt: "2027-01-10T00:30:00+08:00", windowMinutes: 20 });
  const windows = windowsOf(late);
  assert.deepEqual(
    windows.map((w) => w.id),
    ["0", "20", "40", "60", "80"],
  );
  assert.equal(windows.at(-1)?.endsAt, "2027-01-09T16:30:00.000Z", "the last window ends with the pop-up");
  assert.deepEqual(windowsOf(popup()), []);
});

test("an end time earlier than the start means the next day", () => {
  /** @type {Record<string, string>} */
  const form = {
    title: "Late night",
    venue: "Venue",
    area: "Area",
    date: "2027-01-09",
    start: "22:00",
    end: "01:00",
    price: "30",
    perPersonMax: "2",
    walkinReserve: "0",
    listReserve: "0",
    earlyHours: "0",
    windowMinutes: "0",
  };
  const parsed = parsePopupForm(
    (k) => form[k] ?? "",
    () => [],
  );
  assert.ok(parsed.ok);
  assert.equal(parsed.value.invitedOnly, false, "a form from before there was a choice is for everyone");
  const invited = { ...form, access: "invited", earlyHours: "lots" };
  const only = parsePopupForm(
    (k) => invited[k] ?? "",
    () => [],
  );
  assert.ok(only.ok, "early access hours aren't used, so they can't stop a save");
  assert.equal(only.value.invitedOnly, true);
  const minute = { opensDate: "2027-01-08", opensTime: "20:00", cutoffDate: "2027-01-08", cutoffTime: "20:01" };
  const times = (/** @type {string} */ access) =>
    parsePopupForm(
      (k) => ({ ...form, ...minute, access })[k] ?? "",
      () => [],
    );
  const short = times("invited");
  assert.ok(!short.ok && /at least 5 minutes to order/.test(short.errors.opens), "nobody could order in a minute");
  assert.ok(times("everyone").ok, "how it was done before there was a setting");
  assert.equal(parsed.value.startsAt, "2027-01-09T22:00:00+08:00");
  assert.equal(parsed.value.endsAt, "2027-01-10T01:00:00+08:00");
  assert.equal(parsed.value.flavours.length, 0, "a pop-up can be walk-in only");
});

test("the phase follows the clock and the stock", () => {
  const p = popup({ opensAt: "2027-01-05T10:00:00+08:00", earlyHours: 24, cutoffAt: "2027-01-08T20:00:00+08:00" });
  const inv = inventory(p, usage());
  const at = (iso) => phaseOf(p, inv, new Date(iso));
  assert.equal(at("2027-01-04T09:00:00+08:00"), "upcoming");
  assert.equal(at("2027-01-04T10:00:00+08:00"), "early");
  assert.equal(at("2027-01-05T10:00:00+08:00"), "open");
  assert.equal(at("2027-01-08T20:00:00+08:00"), "closed");
  assert.equal(at("2027-01-09T11:00:00+08:00"), "live");
  assert.equal(at("2027-01-09T14:00:00+08:00"), "done");
  const soldOut = inventory(p, usage({ "black-forest": [10, 0], mango: [8, 2] }));
  assert.equal(phaseOf(p, soldOut, new Date("2027-01-06T10:00:00+08:00")), "sold_out");
  assert.equal(phaseOf(p, soldOut, new Date("2027-01-04T10:00:00+08:00")), "sold_out", "early access can take it all");
  assert.equal(phaseOf(p, soldOut, new Date("2027-01-04T09:00:00+08:00")), "upcoming", "but not before it starts");
  assert.equal(phaseOf(popup({ status: "cancelled" }), inv, new Date("2027-01-06T10:00:00+08:00")), "cancelled");
  assert.equal(
    phaseOf(
      popup({ flavours: [] }),
      inventory(popup({ flavours: [] }), usage()),
      new Date("2027-01-06T10:00:00+08:00"),
    ),
    "upcoming",
    "a walk-in-only pop-up never opens pre-orders",
  );
});

test("invited only: people let in can order from the opening time until pre-orders close, and it never opens to everyone", () => {
  const p = popup({
    invitedOnly: true,
    opensAt: "2027-01-05T10:00:00+08:00",
    cutoffAt: "2027-01-08T20:00:00+08:00",
    earlyHours: 24,
    listReserve: 6,
  });
  const inv = inventory(p, usage());
  const at = (/** @type {string} */ iso, list = false) => phaseOf(p, inv, new Date(iso), { list });
  assert.equal(at("2027-01-05T09:59:00+08:00"), "upcoming", "the hours before opening don't apply");
  assert.equal(at("2027-01-05T09:59:00+08:00", true), "early", "someone told to order now can");
  assert.equal(at("2027-01-05T10:00:00+08:00"), "early");
  assert.equal(at("2027-01-08T19:59:00+08:00"), "early");
  assert.equal(at("2027-01-08T20:00:00+08:00"), "closed");
  assert.equal(inviteOnly(p), true);
  assert.equal(opensAt(p), null);
  assert.equal(Date.parse(earlyUntil(p)), Date.parse("2027-01-08T20:00:00+08:00"));
  assert.equal(keptForList(p, inv, usage(), new Date("2027-01-08T19:00:00+08:00")), 6, "kept until they close");

  const published = popup({ invitedOnly: true });
  assert.equal(Date.parse(earlyFrom(published) ?? ""), Date.parse("2027-01-01T09:00:00+08:00"), "from publishing");
  assert.equal(phaseOf(published, inv, new Date("2027-01-01T10:00:00+08:00")), "early");
  const walkIn = popup({ invitedOnly: true, flavours: [] });
  assert.deepEqual([inviteOnly(walkIn), earlyFrom(walkIn)], [false, null], "a walk-in pop-up takes no pre-orders");
});

/** By invitation only as it was done before there was a setting: pre-orders close a minute after they open. */
const CLOSES_AS_IT_OPENS = {
  opensAt: "2027-01-10T20:00:00+08:00",
  cutoffAt: "2027-01-10T20:01:00+08:00",
  earlyHours: 48,
  startsAt: "2027-02-06T15:00:00+08:00",
  endsAt: "2027-02-06T18:00:00+08:00",
};

test("a pop-up that closes as it opens stays by invitation only without the setting, at the same times", () => {
  const p = popup(CLOSES_AS_IT_OPENS);
  const inv = inventory(p, usage());
  assert.equal(inviteOnly(p), true);
  assert.equal(Date.parse(earlyFrom(p) ?? ""), Date.parse("2027-01-08T20:00:00+08:00"));
  assert.equal(earlyUntil(p), p.opensAt);
  const at = (/** @type {string} */ iso, list = false) => phaseOf(p, inv, new Date(iso), { list });
  assert.equal(at("2027-01-03T12:00:00+08:00"), "upcoming");
  assert.equal(at("2027-01-03T12:00:00+08:00", true), "early");
  assert.equal(at("2027-01-08T20:00:00+08:00"), "early");
  assert.equal(at("2027-01-10T20:01:00+08:00"), "closed");
  const kept = { invitedOnly: false, opensAt: p.opensAt, earlyHours: 48 };
  assert.deepEqual(
    accessKept(earlyNow(p), kept, new Date("2027-01-09T12:00:00+08:00")),
    { opensAt: p.opensAt, earlyHours: 48 },
    "saving it again changes nothing",
  );
});

test("changing who can order never shuts out someone who can already", () => {
  const invited = popup({ invitedOnly: true, opensAt: "2027-01-05T10:00:00+08:00" });
  const now = new Date("2027-01-06T12:00:00+08:00");
  const to = (/** @type {string | null} */ at, earlyHours = 0) => ({ invitedOnly: false, opensAt: at, earlyHours });
  const opening = "2027-01-07T20:30:00+08:00";
  assert.deepEqual(
    accessKept(earlyNow(invited), to(opening), now),
    { opensAt: opening, earlyHours: 59 },
    "opened to everyone later, early access covers the 58 and a half hours since it opened",
  );
  assert.equal(accessKept(earlyNow(invited), to(opening, 72), now).earlyHours, 72, "never fewer than she asked for");
  assert.deepEqual(accessKept(earlyNow(invited), to(null), now), { opensAt: null, earlyHours: 0 }, "open at once");
  const before = new Date("2027-01-04T12:00:00+08:00");
  assert.equal(accessKept(earlyNow(invited), to(opening), before).earlyHours, 0, "nobody could order yet");
  assert.equal(earlyNow({ ...invited, status: "draft" }), null);

  const everyone = popup({ opensAt: opening, earlyHours: 48 });
  assert.equal(
    accessKept(earlyNow(everyone), { invitedOnly: true, opensAt: opening, earlyHours: 48 }, now).opensAt,
    "2027-01-05T20:30:00+08:00",
    "made invited only during early access, it stays open to those who have it",
  );
});

test("ending pre-orders closes them now, and one not open to everyone yet never will be", () => {
  const now = new Date("2027-01-06T12:00:40+08:00");
  const end = "2027-01-06T12:00:00+08:00";
  const everyone = popup({ opensAt: "2027-01-05T10:00:00+08:00", earlyHours: 24 });
  assert.deepEqual(endedNow(everyone, now), { invitedOnly: false, opensAt: everyone.opensAt, cutoffAt: end });
  const early = popup({ opensAt: "2027-01-07T20:00:00+08:00", earlyHours: 48 });
  assert.deepEqual(endedNow(early, now), {
    invitedOnly: true,
    opensAt: "2027-01-05T20:00:00+08:00",
    cutoffAt: end,
  });
  const notYet = popup({ opensAt: "2027-01-08T20:00:00+08:00", earlyHours: 24, invitesOpen: true });
  assert.deepEqual(
    endedNow(notYet, now),
    { invitedOnly: true, opensAt: null, cutoffAt: end },
    "opens before it closes",
  );
  const justNow = popup({ invitedOnly: true, opensAt: "2027-01-06T11:58:00+08:00" });
  assert.equal(endedNow(justNow, now).opensAt, null, "its next save isn't refused as too short");
  for (const p of [everyone, early, notYet, justNow]) {
    const ended = { ...p, ...endedNow(p, now) };
    assert.equal(phaseOf(ended, inventory(ended, usage()), now, { list: true }), "closed");
  }
});

test("the walk-in reserve caps what pre-orders can take, never what is physically left", () => {
  const p = popup({ walkinReserve: 15 });
  const inv = inventory(p, usage({ "black-forest": [4, 0] }));
  assert.equal(inv.poolLeft, 1);
  assert.deepEqual(
    inv.flavours.map((f) => [f.left, f.preorderable]),
    [
      [6, 1],
      [10, 1],
    ],
  );
  assert.equal(inv.left, 16);
});

test("stock can't be edited below what is sold, and windows can't move under booked passes", () => {
  const p = popup({ windowMinutes: 20, windowCapacity: 4 });
  const sold = usage({ "black-forest": [3, 2] }, { 0: 3 });
  const next = (over) => ({ ...p, ...over });
  assert.match(
    editProblem(p, next({ flavours: [{ slug: "black-forest", name: "Black Forest", stock: 4 }] }), sold)?.error ?? "",
    /stock can't be less than 5/,
  );
  assert.match(editProblem(p, next({ flavours: [p.flavours[1]] }), sold)?.error ?? "", /can't be removed/);
  assert.match(editProblem(p, next({ windowMinutes: 15 }), sold)?.error ?? "", /windows can't be changed/);
  assert.match(editProblem(p, next({ windowCapacity: 2 }), sold)?.error ?? "", /Passes per window/);
  assert.match(editProblem(p, next({ listReserve: 18 }), sold)?.error ?? "", /other customers already hold 3 slices/);
  assert.equal(
    editProblem({ ...p, listReserve: 18 }, next({ listReserve: 18 }), sold),
    null,
    "only when she keeps more",
  );
  assert.match(editProblem(p, next({ walkinReserve: 18 }), sold)?.error ?? "", /the 3 slices already pre-ordered/);
  assert.equal(editProblem(p, next({ title: "New name" }), sold), null);
});

test("a pre-order is checked against the menu, the limit and the windows", () => {
  const p = popup({ windowMinutes: 20, windowCapacity: 4 });
  const ok = parsePreorder([{ slug: "mango", qty: 2 }], "20", p);
  assert.deepEqual(ok, {
    ok: true,
    value: { lines: [{ slug: "mango", name: "Mango & Cream", qty: 2 }], slices: 2, windowId: "20" },
  });
  assert.equal(parsePreorder([{ slug: "mango", qty: 3 }], "20", p).ok, false);
  assert.equal(
    parsePreorder(
      [
        { slug: "mango", qty: 1 },
        { slug: "black-forest", qty: 2 },
      ],
      "20",
      p,
    ).ok,
    false,
  );
  assert.equal(parsePreorder([{ slug: "mango", qty: 1 }], "5", p).ok, false, "not a window");
  assert.equal(parsePreorder([{ slug: "lemon", qty: 1 }], "20", p).ok, false);
  assert.equal(parsePreorder([{ slug: "mango", qty: 1.5 }], "20", p).ok, false);
});

test("five stamps earn one early access, and spending it uses it up", () => {
  assert.deepEqual(passport(4, 0), { stamps: 4, onCard: 4, toNext: 1, rewards: 0 });
  assert.deepEqual(passport(5, 0), { stamps: 5, onCard: 0, toNext: 5, rewards: 1 });
  assert.equal(passport(5, 1).rewards, 0);
  assert.equal(passport(11, 1).rewards, 1);
});

test("door taps are parsed strictly, and a device clock ahead of the server is pulled back", () => {
  const now = new Date("2027-01-09T04:00:00Z");
  const redeem = parseItem(
    {
      uid: "3f2a9c1e-0000-4000-8000-000000000001",
      type: "redeem",
      orderId: "BIC-7K2M9Q",
      at: new Date(now.getTime() + HOUR).toISOString(),
      replace: [{ from: "mango", to: "black-forest" }, { from: "", to: "x" }, null],
    },
    now,
  );
  assert.deepEqual(redeem, {
    uid: "3f2a9c1e-0000-4000-8000-000000000001",
    type: "redeem",
    orderId: "BIC-7K2M9Q",
    at: now.toISOString(),
    replace: [{ from: "mango", to: "black-forest" }],
  });
  for (const bad of [
    null,
    "x",
    { uid: "short", type: "walkin", slug: "mango", at: now.toISOString() },
    { uid: "abcdefgh1", type: "redeem", orderId: "BIC-1", at: now.toISOString() },
    { uid: "abcdefgh1", type: "walkin", slug: "mango", at: "yesterday" },
    { uid: "abcdefgh1", type: "delete_everything", at: now.toISOString() },
  ])
    assert.equal(parseItem(bad, now), null, JSON.stringify(bad));
});

test("a new pop-up's cut-off is 8pm the evening before, unless that evening has gone or comes before opening", () => {
  const now = new Date("2026-12-16T02:00:00Z");
  assert.equal(
    defaultCutoff({ startsAt: "2026-12-19T15:00:00+08:00", opensAt: null }, now),
    "2026-12-18T20:00:00+08:00",
  );
  assert.equal(
    defaultCutoff({ startsAt: "2026-12-19T00:30:00+08:00", opensAt: null }, now),
    "2026-12-18T20:00:00+08:00",
    "a start just after midnight still closes the evening before",
  );
  assert.equal(
    defaultCutoff({ startsAt: "2026-12-17T01:00:00+08:00", opensAt: null }, new Date("2026-12-16T12:30:00Z")),
    null,
    "8:30pm the evening before: it has gone, so pre-orders run to the start",
  );
  assert.equal(
    defaultCutoff({ startsAt: "2026-12-19T15:00:00+08:00", opensAt: "2026-12-18T21:00:00+08:00" }, now),
    null,
    "pre-orders that open later that evening run to the start",
  );
});

test("the passport card fills to five, stays full while its reward waits, and starts afresh once it's used", () => {
  const card = (/** @type {number} */ stamps, /** @type {number} */ used) => {
    const out = String(passportCard(passport(stamps, used)));
    return {
      stamped: (out.match(/is-stamped/g) ?? []).length,
      text: out.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "),
    };
  };
  assert.match(card(0, 0).text, /Earn a stamp for each pop-up collection/);
  assert.deepEqual([card(3, 0).stamped, / 2 more stamps to unlock early access/.test(card(3, 0).text)], [3, true]);
  assert.deepEqual([card(5, 0).stamped, /Early access earned/.test(card(5, 0).text)], [5, true]);
  assert.equal(card(5, 1).stamped, 0, "a used reward doesn't leave a full card");
  assert.match(card(5, 1).text, /Early access used\. Collect 5 more stamps/);
  assert.equal(card(6, 1).stamped, 1);
  assert.match(card(6, 1).text, / 4 more stamps to unlock/);
});
