// The run-up to a pop-up on Today: its numbers, the dates still to come and who to invite, day by day.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadToday } from "../worker/admin/today.js";
import { insertPopup, setPopupStatus } from "../worker/db/popups.js";
import { insertWaitlist, inviteEntries, joinWaitlist } from "../worker/db/waitlist.js";
import { adminHarness } from "./support/admin.js";

const OPENS = "2027-01-01T10:00:00+08:00";
const CLOSES = "2027-01-07T23:59:00+08:00";

const popup = (over = {}) => ({
  title: "The Secret Pop Up",
  venue: "Paolo Paolo",
  area: "Damansara Heights, Kuala Lumpur",
  mapsQuery: "",
  startsAt: "2027-02-06T14:00:00+08:00",
  endsAt: "2027-02-06T16:00:00+08:00",
  notes: [],
  partners: [],
  cover: "",
  priceSen: 3000,
  perPersonMax: 1,
  walkinReserve: 2,
  listReserve: 0,
  opensAt: "2027-01-10T20:00:00+08:00",
  cutoffAt: "2027-02-05T18:00:00+08:00",
  earlyHours: 48,
  windowMinutes: /** @type {const} */ (0),
  windowCapacity: 0,
  flavours: [{ slug: "black-forest", name: "Black Forest", stock: 10 }],
  ...over,
});

/** @param {number} i */
const signup = (i) => ({
  name: `Guest ${i}`,
  email: `guest${i}@example.com`,
  emailKey: `guest${i}@example.com`,
  phone: `+6012345678${i}`,
  been: /** @type {const} */ (""),
  flavours: [],
  slices: 1,
  why: "",
  source: /** @type {const} */ (""),
  updates: true,
  ref: "",
  landing: "",
});

/** A published pop-up with `people` on its waitlist, two of whom joined on the 3rd. @param {number} people */
async function launching(people) {
  const h = adminHarness();
  const at = new Date("2027-01-01T03:00:00Z");
  assert.ok(await insertPopup(h.db, "popup-02", popup(), at));
  assert.ok(await setPopupStatus(h.db, "popup-02", ["draft"], "published", at));
  await insertWaitlist(
    h.db,
    "waitlist-09",
    { title: "Second", opensAt: OPENS, closesAt: CLOSES, popupId: "popup-02", flavours: [] },
    at,
  );
  /** @type {string[]} */
  const ids = [];
  for (let i = 0; i < people; i++) {
    const joined = await joinWaitlist(
      h.db,
      "waitlist-09",
      signup(i),
      `client-${i}`,
      new Date(i < 2 ? "2027-01-03T04:00:00Z" : "2027-01-01T04:00:00Z"),
    );
    assert.ok(joined);
    ids.push(joined.id);
  }
  return { h, ids, today: (/** @type {string} */ iso) => loadToday(h.db, new Date(iso)) };
}

const invites = (/** @type {Awaited<ReturnType<typeof loadToday>>} */ t) =>
  t.inbox.filter((i) => / waitlist invitations?$/.test(i.title));

test("while the waitlist is open, Today counts who joined and lists every date to come", async () => {
  const { today } = await launching(3);
  const t = await today("2027-01-03T20:00:00+08:00");
  assert.deepEqual(t.launch?.figures, [
    { n: 3, label: "waitlist signups" },
    { n: 2, label: "new in the last 24 hours" },
  ]);
  assert.equal(t.launch?.days, 34);
  assert.deepEqual(
    t.launch?.ahead.map((m) => m.what),
    ["Waitlist closes", "Early access opens", "Pre-orders open to everyone", "Pre-orders close", "Pop-up starts"],
  );
  assert.equal(Date.parse(t.launch?.ahead[1].at ?? ""), Date.parse("2027-01-08T20:00:00+08:00"));
  assert.deepEqual(invites(t), [], "nobody to invite while people can still join");
});

test("once the waitlist closes, inviting is a thing to sort out until it's done or everyone can order", async () => {
  const { h, ids, today } = await launching(3);
  const closed = await today("2027-01-08T09:00:00+08:00");
  const [invite] = invites(closed);
  assert.equal(invite.title, "Send 3 waitlist invitations");
  assert.equal(invite.href, "/admin/waitlist");
  assert.match(invite.detail, /^8 slices unallocated\. Pre-orders open to everyone Sun,? 10 Jan/);
  assert.deepEqual(closed.launch?.figures, [{ n: 3, label: "waitlist signups" }]);

  await inviteEntries(h.db, "waitlist-09", ids, "popup-02", new Date("2027-01-08T10:00:00+08:00"));
  const asked = await today("2027-01-08T21:00:00+08:00");
  assert.deepEqual(invites(asked), []);
  assert.deepEqual(asked.launch?.figures, [
    { n: 0, label: "slices sold or held" },
    { n: 8, label: "available to pre-order" },
    { n: 3, label: "invited" },
  ]);
  const open = await today("2027-01-11T09:00:00+08:00");
  assert.deepEqual(invites(open), []);
  assert.deepEqual(
    open.launch?.ahead.map((m) => m.what),
    ["Pre-orders close", "Pop-up starts"],
  );
});

test("the run-up ends when the pop-up's day comes, and Door mode takes over", async () => {
  const { today } = await launching(1);
  const eve = await today("2027-02-05T20:00:00+08:00");
  assert.equal(eve.launch?.days, 1);
  assert.deepEqual(eve.launch?.figures[1], { n: 10, label: "available for walk-ins" });
  const day = await today("2027-02-06T09:00:00+08:00");
  assert.equal(day.launch, null);
  assert.deepEqual(
    day.popups.map((p) => [p.id, p.date]),
    [["popup-02", "2027-02-06"]],
  );
  const after = await today("2027-02-07T09:00:00+08:00");
  assert.deepEqual([after.launch, after.popups], [null, []]);
});

test("a draft isn't announced, and a pop-up without a waitlist or pre-orders shows only its day", async () => {
  const h = adminHarness();
  const at = new Date("2027-01-01T03:00:00Z");
  await insertPopup(h.db, "walk-in", popup({ flavours: [] }), at);
  assert.equal((await loadToday(h.db, at)).launch, null);
  await setPopupStatus(h.db, "walk-in", ["draft"], "published", at);
  const { launch } = await loadToday(h.db, at);
  assert.deepEqual(launch?.figures, []);
  assert.deepEqual(
    launch?.ahead.map((m) => m.what),
    ["Pop-up starts"],
  );
});
