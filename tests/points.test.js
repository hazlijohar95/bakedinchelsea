// Loyalty points against a real Postgres: what an order earns and spends however it changes, checkout, running out, and
// the admin's rules and adjustments. The table in docs/points.md, row by row.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { pointsFor, usablePoints, worthSen } from "../site/js/shop/points.js";
import { accountRoutes } from "../worker/account/public.js";
import { changePoints, loadCustomer } from "../worker/admin/customers.js";
import { loadPoints, savePoints, setPointsOn } from "../worker/admin/points.js";
import { expireLapsed, getOrder, insertOrderIfRoom, moveOrder, setNoShow, settleRefund } from "../worker/db/orders.js";
import { adjustPoints, expirePoints, pointsForCheckout, pointsOf, pointsShort } from "../worker/db/points.js";
import { insertPopup, setPopupStatus } from "../worker/db/popups.js";
import { getSettings, saveSettings } from "../worker/db/settings.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { cancelUnpaid } from "../worker/orders/checkout.js";
import { tellOfPayment } from "../worker/orders/commands.js";
import { orderApi } from "../worker/orders/routes.js";
import { popupRoutes } from "../worker/popups/public.js";
import { removePersonalData } from "../worker/retention.js";
import { sha256Hex } from "../worker/security/secrets.js";
import { shopRoutes } from "../worker/shop/routes.js";
import { quoteNow } from "./support/act.js";
import { adminHarness, form, landed, ORIGIN } from "./support/admin.js";

const WHO = "aisha@example.com";
const DAY = 24 * 60 * 60_000;
console.log = () => {};

/** @type {ReturnType<typeof adminHarness>} */
let h;
const rules = (over = {}) => ({ ...DEFAULT_SETTINGS.points, on: true, ...over });
const setRules = (over = {}) =>
  saveSettings(h.db, { ...DEFAULT_SETTINGS, cakeOrders: "open", dailyCapacity: 50, points: rules(over) });

beforeEach(async () => {
  h = adminHarness();
  await setRules();
});

let made = 0;
/** A cake order in the database, placed now. */
async function place(over = {}) {
  const id = `BIC-${String(++made).padStart(6, "A")}`;
  const order = {
    id,
    accessKey: "key",
    kind: /** @type {const} */ ("menu"),
    name: "Aisha",
    email: WHO,
    phone: "+60123456789",
    note: "",
    pickupDate: "2099-01-16",
    pickupSlot: "11-13",
    pickupSlotLabel: "11am–1pm",
    cakes: 1,
    totalSen: 30000,
    pointsEarn: 300,
    holdUntil: new Date(Date.now() + DAY).toISOString(),
    requestId: null,
    clientKey: null,
    lines: [],
    ...over,
  };
  assert.ok(await insertOrderIfRoom(h.db, order, 100, new Date(), "customer"));
  return id;
}
/** @param {string} id @param {import("../worker/domain/order.js").Status} to */
const move = (id, to) =>
  moveOrder(h.db, id, ["pending_payment", "expired", "paid", "ready", "collected"], to, "marina", new Date());
const balance = async (who = WHO, now = new Date()) => (await pointsOf(h.db, who, now)).balance;
let given = 0;
const give = (/** @type {number} */ points, now = new Date()) =>
  adjustPoints(h.db, { emailKey: WHO, points, reason: "a gift", actor: "marina", ref: `ref-${++given}` }, now);
const rows = async () => (await h.db.prepare("SELECT COUNT(*) AS n FROM points_ledger").first("n")) ?? 0;

// ---- The arithmetic ----

test("an order earns on what is paid, doubled at most once", () => {
  const lines = [
    { slug: "mango", qty: 1, unitPriceSen: 30000 },
    { slug: "forest", qty: 1, unitPriceSen: 10000 },
  ];
  const friday = "2026-12-04";
  const earn = (over = {}, paidSen = 40000, date = friday) => pointsFor({ lines, paidSen, date }, rules(over));
  assert.equal(earn(), 400);
  assert.equal(earn({ on: false }), 0);
  assert.equal(earn({ perTen: 6 }), 240, "3% back");
  assert.equal(earn({}, 38000), 380, "not on what points paid for");
  assert.equal(earn({}, 39999), 399, "whole points only");
  assert.equal(earn({ doubleDays: [5] }), 800);
  assert.equal(earn({ doubleDays: [4] }), 400);
  assert.equal(earn({ doubleDays: [5] }, 40000, ""), 400, "no day yet, or a pop-up");
  assert.equal(earn({ doubleCakes: ["mango"] }), 700);
  assert.equal(earn({ doubleCakes: ["mango"], doubleDays: [5] }), 800);
});

test("an order takes no more points than there are, than its share, or than its minimum allows", () => {
  const use = (/** @type {number} */ held, /** @type {number} */ subtotalSen, over = {}) =>
    usablePoints({ balance: held, subtotalSen }, rules(over));
  assert.equal(use(320, 30000), 320);
  assert.equal(worthSen(320), 1600);
  assert.equal(use(9000, 30000), 3000, "half of RM300");
  assert.equal(use(320, 30000, { minOrderSen: 30001 }), 0);
  assert.equal(use(-5, 30000), 0);
  assert.equal(use(320, 30000, { on: false }), 0);
});

// ---- The ledger ----

test("points arrive when the cake is collected, once, and go again if that is undone", async () => {
  const id = await place();
  await move(id, "paid");
  assert.equal(await balance(), 0);
  assert.equal((await pointsOf(h.db, WHO, new Date())).coming, 300);
  await move(id, "collected");
  assert.equal(await balance(), 300);
  await h.db.prepare("UPDATE orders SET status = status WHERE id = ?").bind(id).run();
  assert.equal(await rows(), 1, "nothing changed, so nothing is written");
  await move(id, "ready");
  assert.equal(await balance(), 0);
  await move(id, "collected");
  const p = await pointsOf(h.db, WHO, new Date());
  assert.deepEqual([p.balance, p.coming, p.history.length, p.history[0].points], [300, 0, 1, 300]);
});

test("points used are taken as checkout opens and come back if it is never paid", async () => {
  await give(500);
  const lapsed = await place({
    pointsSpent: 200,
    discountSen: 1000,
    holdUntil: new Date(Date.now() - 1).toISOString(),
  });
  assert.equal(await balance(), 300);
  await expireLapsed(h.db, new Date());
  assert.equal(await balance(), 500);
  assert.equal((await pointsOf(h.db, WHO, new Date())).history.length, 1, "a checkout nobody paid for isn't history");
  await move(lapsed, "paid");
  assert.equal(await balance(), 300, "paid late after all");
  const dropped = await place({ pointsSpent: 100, discountSen: 500 });
  await cancelUnpaid(h.env, { id: dropped, paymentId: null }, "customer", new Date());
  assert.equal(await balance(), 300);
});

test("a refund gives points back in the same share as the money", async () => {
  /** @param {Parameters<typeof settleRefund>[4]} how */
  const after = async (how) => {
    h = adminHarness();
    await setRules();
    await give(400);
    const id = await place({ totalSen: 28000, pointsSpent: 400, discountSen: 2000 });
    await move(id, "paid");
    await move(id, "cancelled");
    assert.equal(await balance(), 0, "nothing back until the refund is settled");
    assert.ok(await settleRefund(h.db, id, "marina", new Date(), how));
    return balance();
  };
  assert.equal(await after({ sen: 28000 }), 400);
  assert.equal(await after({ sen: 14000 }), 200);
  assert.equal(await after({}), 400, "marked by hand, amount not known");
  assert.equal(await after({ how: "kept" }), 0);
});

test("a cake nobody collects earns nothing and gives nothing back", async () => {
  await give(100);
  const id = await place({ pointsSpent: 100, discountSen: 500 });
  await move(id, "paid");
  await move(id, "ready");
  await setNoShow(h.db, id, true, "marina", new Date());
  assert.equal(await balance(), 0);
});

test("points taken back after they were used leave nothing, never less, and later points fill the gap", async () => {
  const first = await place();
  await move(first, "paid");
  await move(first, "collected");
  const second = await place({ pointsSpent: 300, discountSen: 1500, pointsEarn: 285 });
  await move(second, "paid");
  await move(first, "ready");
  assert.equal(await balance(), 0);
  await move(second, "collected");
  assert.equal(await balance(), 0);
  await move(first, "collected");
  assert.equal(await balance(), 285);
});

test("a balance runs out the set months after it last changed, and an order keeps all of it going", async () => {
  const start = new Date("2027-01-10T04:00:00.000Z");
  await give(100, start);
  await give(50, new Date("2027-06-10T04:00:00.000Z"));
  assert.equal((await pointsOf(h.db, WHO, start)).lastsUntil, "2028-06-10T04:00:00.000Z");
  const before = new Date("2028-06-10T03:59:00.000Z");
  assert.equal(await expirePoints(h.db, before), 0);
  assert.equal(await balance(WHO, before), 150);
  const after = new Date("2028-06-10T04:00:00.000Z");
  assert.equal(await balance(WHO, after), 0, "gone on time, even before the cron");
  assert.equal(await expirePoints(h.db, after), 1);
  assert.equal(await expirePoints(h.db, after), 0);
  assert.equal((await pointsOf(h.db, WHO, after)).history[0].kind, "expired");
  await setRules({ expiryMonths: 0 });
  await give(10, after);
  assert.deepEqual(
    [(await pointsOf(h.db, WHO, new Date("2090-01-01"))).lastsUntil, await balance(WHO, new Date("2090-01-01"))],
    [null, 10],
  );
});

test("a checkout nobody pays for doesn't keep a balance going, and a paid one does", async () => {
  const start = new Date(Date.now() - 100 * DAY);
  await give(500, start);
  const until = async () => (await pointsOf(h.db, WHO, new Date())).lastsUntil ?? "";
  const first = await until();
  const id = await place({ pointsSpent: 100, discountSen: 500, holdUntil: new Date(Date.now() - 1).toISOString() });
  await expireLapsed(h.db, new Date());
  assert.deepEqual([await balance(), await until()], [500, first]);
  await move(id, "paid");
  assert.equal(await balance(), 400);
  assert.ok((await until()) > first);
});

test("points spent elsewhere before a late payment are pointed out to Marina", async () => {
  await give(200);
  const id = await place({ pointsSpent: 200, discountSen: 1000, holdUntil: new Date(Date.now() - 1).toISOString() });
  await expireLapsed(h.db, new Date());
  await place({ pointsSpent: 150, discountSen: 750 });
  await move(id, "paid");
  assert.equal(await balance(), 0);
  assert.equal(await pointsShort(h.db, WHO), 150);
  /** @type {string[]} */
  const mails = [];
  const env = {
    ...h.env,
    DEV: "0",
    MAIL_FROM: "orders@bakedinchelsea.com",
    EMAIL: {
      send: async (/** @type {{ to: string, text: string }} */ mail) => void mails.push(`${mail.to} ${mail.text}`),
    },
  };
  await tellOfPayment(env, id);
  const hers = mails.find((m) => m.startsWith("marina@example.com"));
  assert.match(hers ?? "", /150 points it used had been spent or lost by then\. That is RM7\.50 off/);
  assert.doesNotMatch(mails.find((m) => m.startsWith(WHO)) ?? "", /had been spent or lost/);
});

test("the database falls back to the same months as the settings do", async () => {
  await h.db.prepare("DELETE FROM settings").run();
  await give(1, new Date("2027-01-31T00:00:00.000Z"));
  const months = DEFAULT_SETTINGS.points.expiryMonths;
  assert.equal(months, 12);
  assert.equal((await pointsOf(h.db, WHO, new Date("2027-02-01"))).lastsUntil, "2028-01-31T00:00:00.000Z");
});

// ---- Checkout ----

const ctx = { waitUntil() {}, passThroughOnException() {} };
/** Signed in as `email`, as a cookie header. */
async function signedIn(email = WHO) {
  await h.db
    .prepare("INSERT INTO account_sessions (id_hash, email, email_key, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(`secret-${email}`), email, email, new Date(Date.now() + 179 * DAY).toISOString())
    .run();
  return `bic_account=secret-${email}`;
}
/** Check out one Black Forest, RM480 in the starter menu. */
async function checkout(over = {}, { cookie = "", ip = "10.0.0.1" } = {}) {
  const get = async (/** @type {string} */ path, init = {}) => {
    const url = new URL(path, ORIGIN);
    const answer = await orderApi(new Request(url, init), h.env, ctx, url);
    return { status: answer.status, body: await answer.json() };
  };
  const { days } = (await get("/api/days")).body;
  return get("/api/orders", {
    method: "POST",
    headers: { origin: ORIGIN, cookie, "cf-connecting-ip": ip },
    body: JSON.stringify({
      lines: [{ slug: "black-forest", size: "9in", qty: 1 }],
      pickupDate: days.find((/** @type {{ status: string }} */ d) => d.status === "open").date,
      pickupSlot: "11-13",
      name: "Aisha",
      email: WHO,
      phone: "012-345 6789",
      note: "",
      ...over,
    }),
  });
}

test("checkout takes the points off the price, and the rest earns", async () => {
  await give(320);
  const placed = await checkout({ points: 320 }, { cookie: await signedIn() });
  assert.equal(placed.status, 200, placed.body.error);
  const order = await getOrder(h.db, placed.body.orderId);
  assert.deepEqual(
    [order?.totalSen, order?.discountSen, order?.pointsSpent, order?.pointsEarn],
    [46400, 1600, 320, 464],
  );
  assert.equal(await balance(), 0);
  assert.equal(await pointsForCheckout(h.db, WHO, new Date()), 320, "going back to checkout still offers them");
});

test("anyone's order earns, signed in or not; with points off, none does", async () => {
  const { body } = await checkout();
  assert.equal((await getOrder(h.db, body.orderId))?.pointsEarn, 480);
  await setRules({ on: false });
  const later = await checkout({ email: "b@example.com", phone: "012-345 6780" });
  assert.equal((await getOrder(h.db, later.body.orderId))?.pointsEarn, 0);
});

test("points are refused to anyone but their owner, and past what the rules allow", async () => {
  await give(320);
  const cookie = await signedIn();
  const refused = async (/** @type {object} */ over, /** @type {string} */ as, /** @type {RegExp} */ why) => {
    const answer = await checkout(over, { cookie: as });
    assert.ok(answer.status >= 400, JSON.stringify(over));
    assert.match(answer.body.error, why);
  };
  await refused({ points: 100 }, "", /Sign in/);
  await refused({ points: 100 }, await signedIn("eve@example.com"), /account email, eve@example\.com/);
  await refused({ points: 321 }, cookie, /points balance has changed/);
  for (const points of [-10, 1.5, "100", null]) await refused({ points }, cookie, /points balance has changed/);
  await setRules({ minOrderSen: 48001 });
  await refused({ points: 100 }, cookie, /points balance has changed/);
  await setRules({ on: false });
  await refused({ points: 100 }, cookie, /points balance has changed/);
  assert.equal(await balance(), 320);
});

test("two checkouts can't use the same points, and one that replaces another can", async () => {
  await give(320);
  const cookie = await signedIn();
  const first = await checkout({ points: 320 }, { cookie });
  assert.equal(first.status, 200, first.body.error);
  const elsewhere = await checkout({ points: 320 }, { cookie, ip: "10.9.9.9" });
  assert.equal(elsewhere.status, 400);
  assert.match(elsewhere.body.error, /points balance has changed/);
  const replaces = {
    id: first.body.orderId,
    key: new URL(first.body.orderUrl, ORIGIN).searchParams.get("k"),
  };
  const again = await checkout({ points: 320, replaces }, { cookie });
  assert.equal(again.status, 200, again.body.error);
  assert.equal((await getOrder(h.db, first.body.orderId))?.status, "cancelled");
  const { history } = await pointsOf(h.db, WHO, new Date());
  assert.deepEqual(
    history.map((e) => [e.kind, e.points, e.orderId]),
    [
      ["spent", -320, again.body.orderId],
      ["adjusted", 320, null],
    ],
  );
});

test("a custom quote earns too", async () => {
  await h.db
    .prepare(
      `INSERT INTO custom_requests (id, status, name, email, phone, wanted_date, servings, flavour, design, budget, created_at)
       VALUES ('REQ-ABC234', 'new', 'Aisha', ?1, '+60123456789', '2099-01-16', '20', 'Mango', 'A boat', '', ?2)`,
    )
    .bind(WHO, new Date().toISOString())
    .run();
  const quoted = await quoteNow(h.env, "REQ-ABC234", {
    totalSen: 55000,
    pickupDate: "2099-01-16",
    pickupSlot: "11-13",
    description: "A boat",
  });
  assert.ok(quoted.ok);
  assert.equal((await getOrder(h.db, quoted.orderId))?.pointsEarn, 550);
});

test("a pop-up pass earns the plain rate, even on a double day", async () => {
  await setRules({ doubleDays: [0, 1, 2, 3, 4, 5, 6] });
  const now = new Date(Date.now() - 60_000);
  const at = (/** @type {number} */ days) => `${new Date(Date.now() + days * DAY).toISOString().slice(0, 16)}:00+00:00`;
  const fields = {
    title: "The secret pop-up",
    venue: "Paolo Paolo",
    area: "Kuala Lumpur",
    mapsQuery: "",
    notes: [],
    partners: [],
    cover: "",
    startsAt: at(3),
    endsAt: at(3.1),
    opensAt: null,
    earlyHours: 0,
    listReserve: 0,
    cutoffAt: null,
    priceSen: 3500,
    perPersonMax: 2,
    walkinReserve: 0,
    windowMinutes: /** @type {const} */ (0),
    windowCapacity: 0,
    flavours: [{ slug: "black-forest", name: "Black Forest", stock: 6 }],
  };
  assert.ok(await insertPopup(h.db, "popup-02", fields, now));
  assert.ok(await setPopupStatus(h.db, "popup-02", ["draft"], "published", now));
  const url = new URL("/api/popup-orders", ORIGIN);
  const body = JSON.stringify({
    popupId: "popup-02",
    lines: [{ slug: "black-forest", qty: 2 }],
    windowId: "any",
    name: "Aisha",
    email: WHO,
    phone: "012-345 6789",
  });
  const request = new Request(url, {
    method: "POST",
    headers: { origin: ORIGIN, "cf-connecting-ip": "10.0.0.1" },
    body,
  });
  const answer = await popupRoutes(request, h.env, ctx, url);
  assert.equal(answer?.status, 200, await answer?.clone().text());
  const id = String(await h.db.prepare("SELECT id FROM orders").first("id"));
  await move(id, "paid");
  await move(id, "collected");
  assert.equal(await balance(), 70);
});

// ---- What customers see ----

/** @param {(request: Request, env: any, ctx: any, url: URL) => Promise<Response | null>} routes @param {string} path */
async function see(routes, path, cookie = "") {
  const url = new URL(path, ORIGIN);
  const response = await routes(new Request(url, { headers: { cookie } }), h.env, ctx, url);
  return { location: response?.headers.get("location"), body: (await response?.text()) ?? "" };
}

test("the account shows points with what they're worth, and nothing at all while they're off", async () => {
  const cookie = await signedIn();
  await give(320);
  await move(await place(), "paid");
  const { body } = await see(accountRoutes, "/account", cookie);
  assert.match(body, /320 points, RM16 off/);
  assert.match(body, /300 points<\/strong> pending/);
  assert.match(body, /Points added/);
  assert.doesNotMatch(body, /a gift/, "the reason is Marina's");
  assert.doesNotMatch(body, /passport/i, "no stamps, no stamp card");
  await setRules({ on: false });
  assert.doesNotMatch((await see(accountRoutes, "/account", cookie)).body, /320 points/);
});

test("checkout offers points to whoever is signed in, and signing in leads back to it", async () => {
  await give(320);
  const cookie = await signedIn();
  assert.match((await see(shopRoutes, "/checkout", cookie)).body, /Balance: 320 points \(RM16\)/);
  const guest = (await see(shopRoutes, "/checkout")).body;
  assert.match(guest, /href="\/account\?next=checkout"/);
  assert.doesNotMatch(guest, /id="use-points"/);
  assert.match((await see(accountRoutes, "/account?next=checkout")).body, /action="\/account\/sign-in\?next=checkout"/);
  assert.equal((await see(accountRoutes, "/account?next=checkout", cookie)).location, "/checkout");
  assert.doesNotMatch((await see(accountRoutes, "/account?next=//evil.example")).body, /evil/);
  await setRules({ on: false });
  assert.doesNotMatch((await see(shopRoutes, "/checkout", cookie)).body, /points/i);
});

test("a receipt and an order page show what the points took off", async () => {
  await give(400);
  const id = await place({ totalSen: 28000, pointsSpent: 400, discountSen: 2000, pointsEarn: 280 });
  await move(id, "paid");
  const receipt = (await see(accountRoutes, `/account/receipt/${id}`, await signedIn())).body;
  assert.match(receipt, /400 points redeemed<\/th><td>−RM20/);
  assert.match(receipt, /Total paid<\/th><td>RM280/);
  const page = (await see(shopRoutes, `/order/${id}?k=key`)).body;
  assert.match(page, /400 points redeemed<\/span><span>−RM20/);
  assert.match(page, /earn 280 points when you collect/);
});

// ---- The admin ----

const edit = (over = {}) =>
  form({
    perTen: "6",
    expiryMonths: "18",
    maxPercent: "30",
    minOrder: "RM100",
    doubleDay: ["3", "4"],
    doubleCake: ["black-forest", "not-a-cake"],
    ...over,
  });

test("Marina turns points on and sets the rules, and other settings stay as they are", async () => {
  await saveSettings(h.db, { ...DEFAULT_SETTINGS, pickupArea: "Bangsar" });
  assert.equal(landed(await setPointsOn(h.ctx(), form({ on: "1" }))).searchParams.get("m"), "points_on");
  landed(await savePoints(h.ctx(), edit()));
  const saved = await getSettings(h.db);
  assert.equal(saved.pickupArea, "Bangsar");
  assert.deepEqual(saved.points, {
    on: true,
    perTen: 6,
    expiryMonths: 18,
    maxPercent: 30,
    minOrderSen: 10000,
    doubleDays: [3, 4],
    doubleCakes: ["black-forest"],
    doubleBirthday: false,
  });
  for (const [name, value] of [
    ["perTen", "0"],
    ["perTen", "1.5"],
    ["maxPercent", "100"],
    ["expiryMonths", ""],
    ["minOrder", "lots"],
  ]) {
    const answer = await savePoints(h.ctx(), edit({ [name]: value }));
    assert.equal("field" in answer && answer.field, name);
  }
  landed(await savePoints(h.ctx(), edit({ minOrder: "" })));
  assert.equal((await getSettings(h.db)).points.minOrderSen, 0);
});

test("Marina adds and takes off points with a reason, once a form, and never below none", async () => {
  const id = await place();
  const view = await loadCustomer(h.ctx(), id);
  const ref = view?.points?.ref ?? "";
  const change = (over = {}) =>
    changePoints(h.ctx(), form({ id, ref, way: "give", points: "1,000", reason: "Sorry", ...over }));
  assert.equal("field" in (await change({ reason: " " })) && "reason", "reason");
  assert.ok("error" in (await change({ points: "0" })));
  assert.ok("error" in (await change({ points: "10001" })));
  landed(await change());
  landed(await change());
  assert.equal(await balance(), 1000);
  const over = await change({ ref: "another", way: "take", points: "1001" });
  assert.match("error" in over ? over.error : "", /1,000 points/);
  landed(await change({ ref: "a-third", way: "take", points: "1000" }));
  assert.equal(await balance(), 0);
  const history = (await loadCustomer(h.ctx(), id))?.points?.history ?? [];
  assert.deepEqual(
    history.map((e) => [e.title, e.points, e.reason]),
    [
      ["Deducted", -1000, "Sorry"],
      ["Added", 1000, "Sorry"],
    ],
  );
});

test("the points page says who comes back, what points cost, and who has gone quiet", async () => {
  const buy = async (/** @type {object} */ over, /** @type {string} */ day) => {
    const id = await place(over);
    await move(id, "paid");
    await move(id, "collected");
    await h.db.prepare("UPDATE orders SET pickup_date = ? WHERE id = ?").bind(day, id).run();
    return id;
  };
  const today = new Date().toISOString().slice(0, 10);
  await buy({}, "2020-01-01");
  await buy({ totalSen: 20000, pointsEarn: 200 }, today);
  const once = await buy({ email: "bala@example.com", name: "Bala", totalSen: 50000, pointsEarn: 500 }, "2020-01-01");
  await place({ email: "never@example.com" });
  const v = await loadPoints(h.ctx(new Date(Date.now() + 1000)));
  assert.deepEqual([v.customers, v.repeat, v.salesSen, v.returningSen], [2, 1, 100000, 20000]);
  assert.deepEqual([v.owed, v.holders, v.earned, v.spent], [1000, 2, 1000, 0]);
  assert.deepEqual(
    v.quiet.map((p) => [p.id, p.name, p.orders, p.spentSen, p.points]),
    [[once, "Bala", 1, 50000, 500]],
  );
});

test("points history goes with the last of a person's records, not before", async () => {
  const id = await place();
  await move(id, "paid");
  await move(id, "collected");
  const later = new Date(Date.now() + 500 * DAY);
  assert.equal((await removePersonalData(h.db, later)).points, 0, "their order is still kept");
  await h.db.prepare("UPDATE orders SET email = '', email_key = NULL WHERE id = ?").bind(id).run();
  assert.equal((await removePersonalData(h.db, later)).points, 1);
  assert.equal(await rows(), 0);
});
