import assert from "node:assert/strict";
import { test } from "node:test";
import { bookableDays } from "../worker/domain/calendar.js";
import { fromPriceSen, sizesOf } from "../worker/domain/catalog.js";
import { addDays, isDate, todayInMalaysia } from "../worker/domain/dates.js";
import { parseRm, rm } from "../worker/domain/money.js";
import { acceptsPayment, canMove, newAccessKey, newOrderId, priceCart } from "../worker/domain/order.js";
import { DEFAULT_SETTINGS, parseSettings } from "../worker/domain/settings.js";

/** @type {import("../worker/domain/catalog.js").Product} */
const cake = {
  slug: "triple-chocolate",
  name: "Triple Chocolate",
  tagline: "",
  description: "",
  collection: "chocolate",
  images: ["11_november17"],
  inside: "",
  allergens: "",
  active: true,
  sort: 0,
  prices: { "8in": 16800, "9in": 24800 },
};
const products = new Map([[cake.slug, cake]]);

test("money formats whole ringgit without decimals", () => {
  assert.equal(rm(16800), "RM168");
  assert.equal(rm(16850), "RM168.50");
  assert.equal(rm(120000), "RM1,200");
});

test("admin-typed amounts parse to sen", () => {
  assert.equal(parseRm("168"), 16800);
  assert.equal(parseRm("RM 1,200.5"), 120050);
  assert.equal(parseRm("0"), null);
  assert.equal(parseRm("abc"), null);
  assert.equal(parseRm("1.234"), null);
});

test("a product lists its sizes smallest first and prices from the cheapest", () => {
  assert.deepEqual(
    sizesOf({ ...cake, prices: { "9in": 24800, "8in": 16800 } }).map((s) => s.id),
    ["8in", "9in"],
  );
  assert.equal(fromPriceSen(cake), 16800);
});

test("pricing uses menu prices and adds the plaque only when there is a message", () => {
  const result = priceCart(
    [
      { slug: "triple-chocolate", size: "9in", qty: 1, message: "  Happy   30th Aisha " },
      { slug: "triple-chocolate", size: "8in", qty: 2, priceSen: 1 },
    ],
    products,
    DEFAULT_SETTINGS,
  );
  assert.ok(result.ok);
  assert.equal(result.lines[0].message, "Happy 30th Aisha");
  assert.equal(result.lines[0].unitPriceSen, 24800 + DEFAULT_SETTINGS.plaquePriceSen);
  assert.equal(result.lines[1].unitPriceSen, 16800);
  assert.equal(result.cakes, 3);
  assert.equal(result.totalSen, 24800 + 1000 + 2 * 16800);
});

test("pricing rejects what the menu doesn't sell", () => {
  const reject = (/** @type {unknown} */ body) => priceCart(body, products, DEFAULT_SETTINGS).ok;
  assert.equal(reject([]), false);
  assert.equal(reject("nope"), false);
  assert.equal(reject([{ slug: "missing", size: "8in", qty: 1 }]), false);
  assert.equal(reject([{ slug: "triple-chocolate", size: "10in", qty: 1 }]), false);
  assert.equal(reject([{ slug: "triple-chocolate", size: "8in", qty: 0 }]), false);
  assert.equal(reject([{ slug: "triple-chocolate", size: "8in", qty: 1.5 }]), false);
  assert.equal(reject([{ slug: "triple-chocolate", size: "8in", qty: 1, message: "x".repeat(33) }]), false);
  const hidden = new Map([[cake.slug, { ...cake, active: false }]]);
  assert.equal(priceCart([{ slug: cake.slug, size: "8in", qty: 1 }], hidden, DEFAULT_SETTINGS).ok, false);
});

test("Marina moves orders forward or one step back; payment alone confirms", () => {
  assert.ok(canMove("paid", "baking"));
  assert.ok(canMove("ready", "collected"));
  assert.ok(canMove("collected", "ready"));
  assert.equal(canMove("pending_payment", "paid"), false);
  assert.equal(canMove("cancelled", "paid"), false);
  assert.ok(acceptsPayment("pending_payment"));
  assert.ok(acceptsPayment("expired"));
  assert.equal(acceptsPayment("paid"), false);
});

test("order ids are short and unambiguous; access keys are long", () => {
  assert.match(newOrderId(), /^BIC-[2-9A-HJKMNP-Z]{6}$/);
  assert.equal(newAccessKey().length, 24);
});

test("today is the Malaysia date, even late in the UTC day", () => {
  assert.equal(todayInMalaysia(new Date("2026-12-05T17:00:00Z")), "2026-12-06");
  assert.equal(todayInMalaysia(new Date("2026-12-05T15:59:00Z")), "2026-12-05");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.ok(isDate("2027-02-28"));
  assert.equal(isDate("2027-02-30"), false);
  assert.equal(isDate("2027-13-01"), false);
});

test("bookable days start after the lead time and respect weekdays, overrides and bookings", () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    leadDays: 3,
    windowDays: 10,
    dailyCapacity: 4,
    pickupWeekdays: [3, 4, 5, 6, 0],
  };
  const days = bookableDays({
    settings,
    now: new Date("2026-12-05T10:00:00+08:00"), // Saturday
    overrides: new Map([
      ["2026-12-09", 0], // Wednesday closed
      ["2026-12-14", 2], // Monday opened
    ]),
    booked: new Map([
      ["2026-12-10", 4],
      ["2026-12-11", 3],
    ]),
  });
  const byDate = Object.fromEntries(days.map((d) => [d.date, d]));
  assert.equal(days[0].date, "2026-12-08");
  assert.equal(days.at(-1)?.date, "2026-12-15");
  assert.equal(byDate["2026-12-08"].status, "closed"); // Tuesday
  assert.equal(byDate["2026-12-09"].status, "closed");
  assert.equal(byDate["2026-12-10"].status, "full");
  assert.deepEqual(byDate["2026-12-11"], { date: "2026-12-11", status: "open", remaining: 1, most: 3 });
  assert.deepEqual(byDate["2026-12-14"], { date: "2026-12-14", status: "open", remaining: 2, most: 1 });
});

test("settings keep valid fields and fall back on the rest", () => {
  const s = parseSettings({ leadDays: 5, dailyCapacity: -1, pickupWeekdays: [1, 1, 9, 2], slots: [{ id: "" }] });
  assert.equal(s.leadDays, 5);
  assert.equal(s.dailyCapacity, DEFAULT_SETTINGS.dailyCapacity);
  assert.deepEqual(s.pickupWeekdays, [1, 2]);
  assert.deepEqual(s.slots, DEFAULT_SETTINGS.slots);
  assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS);
});
