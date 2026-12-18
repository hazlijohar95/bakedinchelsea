import assert from "node:assert/strict";
import { test } from "node:test";
import { localD1 } from "../tools/d1-local.mjs";
import { createAdminRoutes } from "../worker/admin/app.js";
import { addEvent, getOrder, insertOrderIfRoom, moveOrder, saveSettings, setDayOverride } from "../worker/db.js";
import { addDays, todayInMalaysia } from "../worker/domain/calendar.js";
import { emailKey } from "../worker/domain/popup.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import * as orders from "../worker/orders/commands.js";
import { PAID_AFTER_CANCEL } from "../worker/orders/commands.js";
import { insertPassIfRoom, insertPopup, setPopupStatus } from "../worker/popups/store.js";

console.log = () => {};
console.error = () => {};

const ORIGIN = "http://localhost:8787";
const ADMIN = "marina@example.com";
const PATH = {
  pending_payment: [],
  paid: ["paid"],
  baking: ["paid", "baking"],
  ready: ["paid", "baking", "ready"],
  collected: ["paid", "baking", "ready", "collected"],
  cancelled: ["paid", "cancelled"],
  unpaid_cancelled: ["cancelled"],
  expired: ["expired"],
};

function harness() {
  const db = localD1();
  /** Customer and Marina emails, as the Worker would send them. */
  const sent = [];
  let failNext = 0;
  const env = {
    DB: db,
    DEV: "0",
    ADMIN_EMAILS: ADMIN,
    SITE_URL: ORIGIN,
    MAIL_FROM: "orders@example.com",
    REPLY_TO: "",
    EMAIL: {
      async send(mail) {
        if (failNext > 0) {
          failNext -= 1;
          throw new Error("send failed");
        }
        sent.push(mail);
      },
    },
  };
  const links = [];
  const routes = createAdminRoutes({
    orders,
    sendEmail: async (_env, mail) => void links.push(mail),
  });
  let cookie = "";
  async function call(path, form) {
    const url = new URL(path, ORIGIN);
    const headers = new Headers({ cookie });
    let body;
    if (form) {
      headers.set("origin", ORIGIN);
      body = new URLSearchParams(form);
    }
    const pending = [];
    const response = await routes(
      new Request(url, { method: form ? "POST" : "GET", headers, body }),
      env,
      { waitUntil: (p) => pending.push(p) },
      url,
    );
    await Promise.all(pending);
    return response;
  }
  const text = async (path) => (await (await call(path)).text()).replace(/\s+/g, " ");
  async function signIn() {
    await call("/admin/login", { email: ADMIN });
    const token = new URL(links.at(-1).text.match(/http\S+/)[0]).searchParams.get("t");
    cookie = (await call("/admin/auth", { t: token })).headers.get("set-cookie").split(";")[0];
  }
  const now = new Date();
  const today = todayInMalaysia(now);
  let n = 0;
  /** An order placed by a customer and moved along to `status`. */
  async function place({
    status = "paid",
    day = 0,
    slot = "11-13",
    name = "Aisyah Rahman",
    message = "",
    cakes = 1,
  } = {}) {
    n += 1;
    const id = `BIC-T${String(n).padStart(5, "0")}`;
    await insertOrderIfRoom(
      db,
      {
        id,
        accessKey: "k".repeat(24),
        kind: "menu",
        name,
        email: `${name.split(" ")[0].toLowerCase()}@example.com`,
        phone: "+60123456789",
        note: "",
        pickupDate: addDays(today, day),
        pickupSlot: slot,
        pickupSlotLabel: "11am–1pm",
        cakes,
        totalSen: 25800,
        holdUntil: new Date(now.getTime() + 60_000).toISOString(),
        requestId: null,
        clientKey: null,
        lines: [
          {
            slug: "black-forest",
            name: "Black Forest",
            size: "6in",
            sizeLabel: '6"',
            qty: cakes,
            message,
            unitPriceSen: 25800,
          },
        ],
      },
      1000,
      now,
      "customer",
    );
    let from = "pending_payment";
    for (const to of PATH[status]) {
      await moveOrder(db, id, [from], to, to === "paid" ? "payment" : ADMIN, now);
      from = to;
    }
    return id;
  }
  const failing = (count = 1) => {
    failNext = count;
  };
  return { db, env, sent, call, text, signIn, place, today, now, failing };
}

const move = (h, id, from, to, back = `/admin/orders/${id}`, undo = false) =>
  h.call(`/admin/orders/${id}/status`, { from, to, back, ...(undo ? { undo: "1" } : {}) });

const customerMail = (h, id) => h.sent.filter((m) => m.subject.includes(id));

test("cancelled and expired orders have their own list, newest first, and chip counts are counted", async () => {
  const h = harness();
  await h.signIn();
  await h.place({ status: "paid", day: 3, name: "Booked Person" });
  await h.place({ status: "pending_payment", day: 3, name: "Paying Person" });
  const expired = await h.place({ status: "expired", day: 5, name: "Lapsed Person" });
  const cancelled = await h.place({ status: "cancelled", day: 4, name: "Cancelled Person" });
  await h.db
    .prepare("UPDATE orders SET updated_at = ? WHERE id = ?")
    .bind(new Date(h.now.getTime() - 60_000).toISOString(), expired)
    .run();
  const page = await h.text("/admin/orders?show=cancelled");
  assert.ok(page.indexOf("Cancelled Person") < page.indexOf("Lapsed Person"), "latest change first");
  assert.match(page, new RegExp(`href="/admin/orders/${cancelled}"`));
  assert.match(page, /Not paid in time/);
  const upcoming = await h.text("/admin/orders");
  assert.equal(upcoming.includes("Cancelled Person"), false);
  assert.match(upcoming, /Upcoming <span class="count">1<\/span>/);
  assert.match(upcoming, /Unpaid <span class="count">1<\/span>/);
});

test("a ready cake nobody came for closes as Didn't collect, quietly, and can be undone", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "ready", day: -1, name: "Jason Teoh" });
  assert.match(await h.text("/admin"), /Not marked collected/);
  const sentBefore = h.sent.length;
  const done = await move(h, id, "ready", "no_show");
  assert.equal(done.headers.get("location"), `/admin/orders/${id}?m=moved&o=${id}&s=no_show`);
  const stored = await getOrder(h.db, id);
  assert.deepEqual([stored.status, stored.closedReason], ["cancelled", "no_show"]);
  assert.equal(h.sent.length, sentBefore, "no cancellation email");
  assert.equal((await h.text("/admin")).includes("Not marked collected"), false);
  const page = await h.text(`/admin/orders/${id}`);
  assert.match(page, /<span class="pill off">Didn&#39;t collect<\/span>/);
  assert.match(page, /Didn&#39;t collect <strong>/, "the date line says so too");
  assert.equal(page.includes("Refund owed"), false, "they paid for a cake that was made");
  await move(h, id, "no_show", "ready", `/admin/orders/${id}`, true);
  const back = await getOrder(h.db, id);
  assert.deepEqual([back.status, back.closedReason], ["ready", null]);
});

test("money paid after a cancel can be baked after all, with a warning when the day is full, or marked refunded", async () => {
  const h = harness();
  await h.signIn();
  await saveSettings(h.db, { ...DEFAULT_SETTINGS, dailyCapacity: 1, pickupWeekdays: [0, 1, 2, 3, 4, 5, 6] });
  await h.place({ status: "paid", day: 3, name: "Already Booked" });
  const id = await h.place({ status: "unpaid_cancelled", day: 3, name: "Ravi Kumar" });
  await addEvent(h.db, id, "cancelled", PAID_AFTER_CANCEL, h.now);
  const page = await h.text(`/admin/orders/${id}`);
  assert.match(page, /is full: 1 of 1 cake booked\. Baking it makes 2\./);
  assert.match(page, /Bake it after all/);
  await h.call(`/admin/orders/${id}/reinstate`, {});
  const order = await getOrder(h.db, id);
  assert.equal(order.status, "paid");
  assert.ok(
    order.events.some((e) => e.status === "paid" && e.actor === ADMIN),
    "in the history",
  );
  assert.match(customerMail(h, id)[0].subject, /^Booked:/, "the confirmation they never had");
  assert.equal((await h.text("/admin")).includes("Paid after you cancelled"), false);

  const other = await h.place({ status: "unpaid_cancelled", day: 3, name: "Lee Mei Ling" });
  await addEvent(h.db, other, "cancelled", PAID_AFTER_CANCEL, h.now);
  await h.call(`/admin/orders/${other}/refunded`, {});
  assert.ok((await getOrder(h.db, other)).refundedAt);
  assert.equal((await h.text("/admin")).includes("Lee Mei Ling"), false);
});

test("an order already baking can still be cancelled, after a confirmation, and its refund is owed", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "baking", day: 3, name: "Hana Baking" });
  assert.match(await h.text(`/admin/orders/${id}`), new RegExp(`href="/admin/orders/${id}/cancel">Cancel order`));
  assert.match(await h.text(`/admin/orders/${id}/cancel`), /Cancel Hana Baking's order\?/);
  await h.call(`/admin/orders/${id}/status`, { from: "baking", to: "cancelled", back: `/admin/orders/${id}` });
  assert.equal((await getOrder(h.db, id)).status, "cancelled");
  assert.match(await h.text("/admin"), /Refund owed<\/strong><span class="muted">Hana Baking/);
});

test("a paid order Marina cancels stays in Needs you as a refund until she marks it refunded", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "cancelled", day: 4, name: "Priya Nair" });
  await h.place({ status: "unpaid_cancelled", day: 4, name: "Never Paid" });
  const home = await h.text("/admin");
  assert.match(home, /Refund owed<\/strong><span class="muted">Priya Nair · RM258/);
  assert.equal(home.includes("Never Paid"), false);
  assert.match(await h.text(`/admin/orders/${id}`), /Refund owed\./);
  await h.call(`/admin/orders/${id}/refunded`, {});
  assert.equal((await h.text("/admin")).includes("Refund owed"), false);
  assert.match(await h.text(`/admin/orders/${id}`), /Refunded \d/);
});

test("a failed email shows on its order with a resend that sends once and clears it; status emails alert too", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "baking", day: 0, name: "Daniel Lim" });
  h.failing();
  await move(h, id, "baking", "ready");
  assert.equal(customerMail(h, id).length, 0);
  assert.match(await h.text("/admin"), /Ready email didn&#39;t send<\/strong><span class="muted">Daniel Lim/);
  const page = await h.text(`/admin/orders/${id}`);
  assert.match(page, /Ready email didn&#39;t send\./);
  assert.match(page, /name="what" value="ready"/);
  assert.match(page, /wa\.me\/60123456789\?text=Hi%20Daniel%20Lim/);
  const resent = await h.call(`/admin/orders/${id}/resend`, { what: "ready" });
  assert.equal(resent.headers.get("location"), `/admin/orders/${id}?m=resent`);
  assert.match(customerMail(h, id)[0].subject, /ready to collect/);
  assert.equal((await h.text(`/admin/orders/${id}`)).includes("didn&#39;t send"), false);
  assert.equal((await h.text("/admin")).includes("Ready email"), false);
  await h.call(`/admin/orders/${id}/resend`, { what: "ready" });
  assert.equal(customerMail(h, id).length, 1, "a second tap sends nothing");
});

test("a moved flash offers Undo only while the order is where the move left it, and a stale Undo is refused", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "paid", day: 2 });
  const moved = (await move(h, id, "paid", "baking")).headers.get("location");
  assert.match(await h.text(moved), /now baking\.<\/span> <form/);
  await move(h, id, "baking", "ready");
  const refreshed = await h.text(moved);
  assert.equal(refreshed.includes("now baking"), false, "no Undo that would take back the later move");
  const stale = await move(h, id, "baking", "paid", `/admin/orders/${id}`, true);
  assert.equal(stale.headers.get("location"), `/admin/orders/${id}?m=stale&o=${id}`);
  assert.equal((await getOrder(h.db, id)).status, "ready");
});

test("Today says Undone and stale on the card the page lands on", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "paid", day: 0, name: "Nurul Izzati" });
  await move(h, id, "paid", "baking", `/admin#o-${id}`);
  const undone = (await move(h, id, "baking", "paid", `/admin#o-${id}`, true)).headers.get("location");
  const page = await h.text(undone);
  assert.match(page, new RegExp(`id="o-${id}" tabindex="-1" autofocus>.*Nurul Izzati</strong>: undone`));
  const stale = (await move(h, id, "baking", "paid", `/admin#o-${id}`, true)).headers.get("location");
  assert.match(await h.text(stale), new RegExp(`id="o-${id}"[^>]*>.*That order had already changed`));
});

test("cards say who gets emailed, and the customer's email waits until after the answer", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "baking", day: 0 });
  assert.match(
    await h.text("/admin"),
    /Ready to collect<\/button> <\/form>.*The customer gets an email that it&#39;s ready\./,
  );
  const later = [];
  const { move } = orders;
  assert.equal(
    (
      await move(
        h.env,
        { orderId: id, to: "ready", from: "baking" },
        { actor: ADMIN, now: new Date(), later: (p) => void later.push(p) },
      )
    ).ok,
    true,
  );
  assert.equal(customerMail(h, id).length, 0, "not sent while the admin answers");
  await Promise.all(later);
  assert.equal(customerMail(h, id).length, 1);
});

test("after a move the order page has one Undo, in the flash", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "paid", day: 2 });
  const moved = (await move(h, id, "paid", "baking")).headers.get("location");
  const page = await h.text(moved);
  assert.equal(page.match(/name="undo"/g).length, 1);
  assert.match(page, /class="flash" tabindex="-1" autofocus/);
  assert.equal((await h.text(`/admin/orders/${id}`)).match(/name="undo"/g).length, 1, "the bottom Undo is back");
});

test("the order page's date line follows where the order stands", async () => {
  const h = harness();
  await h.signIn();
  const lede = async (id) => (await h.text(`/admin/orders/${id}`)).match(/<p class="lede">(.*?) <strong>/)[1];
  assert.equal(await lede(await h.place({ status: "paid", day: 2 })), "Collecting");
  assert.equal(await lede(await h.place({ status: "paid", day: -2 })), "Was due");
  assert.equal(await lede(await h.place({ status: "collected", day: -2 })), "Collected");
  assert.equal(await lede(await h.place({ status: "cancelled", day: 2 })), "Was for");
});

test("search finds orders by number, phone as typed, name or email, across every status", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "cancelled", day: -40, name: "Tan Wei Jie" });
  await h.place({ status: "paid", day: 2, name: "Someone Else" });
  const found = async (q) =>
    [...(await h.text(`/admin/orders?q=${encodeURIComponent(q)}`)).matchAll(/href="\/admin\/orders\/(BIC-\w+)"/g)].map(
      (m) => m[1],
    );
  assert.deepEqual(await found(id.slice(4).toLowerCase()), [id]);
  assert.deepEqual(await found("wei"), [id]);
  assert.deepEqual(await found("tan@EXAMPLE"), [id]);
  assert.equal((await found("012-345 6789")).length, 2);
  assert.deepEqual(await found("100%"), [], "wildcards are literal");
  assert.match(await h.text("/admin/orders?q=wei"), /past the privacy period have no name/);
});

test("Upcoming lists every booked order, without paging", async () => {
  const h = harness();
  await h.signIn();
  await saveSettings(h.db, { ...DEFAULT_SETTINGS, pickupWeekdays: [0, 1, 2, 3, 4, 5, 6] });
  for (let i = 0; i < 101; i++) await h.place({ status: "paid", day: 1 + (i % 30), name: `Booked ${i}` });
  const page = await h.text("/admin/orders");
  assert.equal(page.match(/class="row-link"/g).length, 101);
  assert.equal(page.includes("Show older"), false);
});

test("an undo or a stale tap keeps the order page's own Undo", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "baking", day: 2 });
  const stale = (await move(h, id, "paid", "baking")).headers.get("location");
  const page = await h.text(stale);
  assert.match(page, /That order had already changed/);
  assert.match(page, /Undo: not baking yet/);
});

test("Past pages back with Show older", async () => {
  const h = harness();
  await h.signIn();
  for (let i = 0; i < 101; i++) await h.place({ status: "collected", day: -1 - i, name: `Past ${i}` });
  const first = await h.text("/admin/orders?show=past");
  assert.match(first, /href="\/admin\/orders\?show=past&amp;page=2">Show older/);
  assert.equal(first.includes("Past 100<"), false);
  const second = await h.text("/admin/orders?show=past&page=2");
  assert.match(second, /Past 100</);
  assert.equal(second.includes("Show older"), false);
});

test("a private note is saved, capped, and shows on Today's card and in lists", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "paid", day: 0, name: "Farah Hassan" });
  const saved = await h.call(`/admin/orders/${id}/note`, { note: `Sister collects. ${"x".repeat(400)}` });
  assert.equal(saved.headers.get("location"), `/admin/orders/${id}?m=noted`);
  assert.equal((await getOrder(h.db, id)).adminNote.length, 300);
  assert.match(await h.text("/admin"), /<span class="note-label">Your note<\/span>Sister collects\./);
  assert.match(await h.text("/admin/orders"), /Farah Hassan <span class="marker"/);
});

test("changing the day, time and plaque warns about a closed day, then saves, logs and emails the customer", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "paid", day: 2, message: "Happy Deepavali" });
  const closed = addDays(h.today, 5);
  await setDayOverride(h.db, closed, 0, "Wedding");
  const form = { date: closed, slot: "16-18", "message-0": "Happy  Deepavali, Amma" };
  const warned = await (await h.call(`/admin/orders/${id}/edit`, form)).text();
  assert.match(warned, /is closed\. Moving it there adds 1 cake anyway\./);
  assert.equal((await getOrder(h.db, id)).pickupDate, addDays(h.today, 2), "nothing saved until she confirms");
  assert.match(warned, new RegExp(`name="confirm" value="${closed}"`));
  const otherClosed = addDays(h.today, 6);
  await setDayOverride(h.db, otherClosed, 0, "Away");
  const moved = await (
    await h.call(`/admin/orders/${id}/edit`, { ...form, date: otherClosed, confirm: closed })
  ).text();
  assert.match(moved, /is closed\. Moving it there/, "a yes for one day doesn't carry to another");
  assert.equal((await getOrder(h.db, id)).pickupDate, addDays(h.today, 2));
  await h.call(`/admin/orders/${id}/edit`, { ...form, confirm: closed });
  const order = await getOrder(h.db, id);
  assert.deepEqual(
    [order.pickupDate, order.pickupSlot, order.pickupSlotLabel, order.items[0].message],
    [closed, "16-18", "4–6pm", "Happy Deepavali, Amma"],
  );
  assert.ok(order.events.some((e) => e.status === "changed" && e.actor === ADMIN));
  const mail = customerMail(h, id).at(-1);
  assert.match(mail.subject, /^Changed: collect .*, 4–6pm/);
  assert.match(mail.text, /Happy Deepavali, Amma/);
  const past = await (await h.call(`/admin/orders/${id}/edit`, { ...form, date: addDays(h.today, -1) })).text();
  assert.match(past, /Choose a day from today on\./);
});

test("WhatsApp buttons start the chat with a message for where the order stands", async () => {
  const h = harness();
  await h.signIn();
  await saveSettings(h.db, { ...DEFAULT_SETTINGS, pickupAddress: "12 Jalan Telawi" });
  const ready = await h.place({ status: "ready", day: 0, name: "Lee Mei Ling" });
  const wa = (page) =>
    decodeURIComponent(page.match(/href="https:\/\/wa\.me\/\d+\?text=([^"]+)"/)[1]).replaceAll("&#39;", "'");
  assert.equal(
    wa(await h.text("/admin")),
    "Hi Lee Mei Ling, it's Marina from Baked in Chelsea. Your cake is ready to collect today, 11am–1pm, at 12 Jalan Telawi.",
  );
  const paid = await h.place({ status: "paid", day: 2 });
  assert.match(wa(await h.text(`/admin/orders/${paid}`)), new RegExp(`Your order ${paid} is booked for`));
  assert.ok(ready);
});

test("the order page carries a box label for printing", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "paid", day: 2, message: "Love you Mum" });
  const page = await h.text(`/admin/orders/${id}`);
  assert.match(page, /data-print hidden>Print label/);
  assert.match(
    page,
    new RegExp(
      `<section class="print-label" aria-hidden="true"> <p class="print-label-id">${id}</p>.*<mark>Love you Mum</mark>`,
    ),
  );
});

test("Today says when orders are paused, keeps news out of the Needs you count, and says No collections once", async () => {
  const h = harness();
  await h.signIn();
  await saveSettings(h.db, { ...DEFAULT_SETTINGS, ordersOpen: false });
  await h.place({ status: "paid", day: 3 });
  await h.db.prepare("UPDATE orders SET paid_at = ?").bind(h.now.toISOString()).run();
  const page = await h.text("/admin");
  assert.match(
    page,
    /Orders paused\.<\/strong> Customers can't check out\. <a href="\/admin\/settings">Turn on in Settings/,
  );
  assert.match(page, /Nothing needs you right now/);
  assert.match(page, /1 new order since yesterday/);
  assert.equal(page.match(/No collections today/g).length, 1);
});

test("Today shows a pop-up on today or tomorrow with its hand-overs and door mode", async () => {
  const h = harness();
  await h.signIn();
  const start = h.now.getTime() + 60 * 60_000;
  const myt = (ms) => `${new Date(ms + 8 * 3_600_000).toISOString().slice(0, 16)}:00+08:00`;
  await insertPopup(
    h.db,
    "telawi",
    {
      title: "Slice night",
      venue: "Telawi",
      area: "Bangsar",
      mapsQuery: "",
      notes: [],
      partners: [],
      cover: "",
      priceSen: 3000,
      perPersonMax: 3,
      walkinReserve: 0,
      opensAt: null,
      cutoffAt: null,
      earlyHours: 0,
      startsAt: myt(start),
      endsAt: myt(start + 3 * 3_600_000),
      windowMinutes: 0,
      windowCapacity: 0,
      flavours: [{ slug: "mango", name: "Mango", stock: 10 }],
    },
    h.now,
  );
  await setPopupStatus(h.db, "telawi", ["draft"], "published", h.now);
  for (const [id, status] of [
    ["BIC-PASS01", "paid"],
    ["BIC-PASS02", "collected"],
  ]) {
    await insertPassIfRoom(
      h.db,
      {
        id,
        accessKey: `key-${id}`,
        popupId: "telawi",
        name: "Pass Holder",
        email: `${id}@example.com`,
        emailKey: emailKey(`${id}@example.com`),
        phone: "+60123456700",
        pickupDate: myt(start).slice(0, 10),
        windowId: "any",
        lines: [{ slug: "mango", name: "Mango", qty: 1 }],
        slices: 1,
        unitPriceSen: 3000,
        holdUntil: new Date(h.now.getTime() + 3_600_000).toISOString(),
        clientKey: null,
      },
      h.now,
    );
    await h.db
      .prepare("UPDATE orders SET status = ?, paid_at = ? WHERE id = ?")
      .bind(status, h.now.toISOString(), id)
      .run();
  }
  const page = await h.text("/admin");
  assert.match(page, /<a href="\/admin\/popups\/telawi">Slice night<\/a>/);
  assert.match(page, /1 of 2 passes collected/);
  assert.match(page, /href="\/admin\/popups\/telawi\/door">Door mode/);
});

test("an order collected today lights up Today in the nav", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "paid", day: 0 });
  assert.match(await h.text(`/admin/orders/${id}`), /<a class="nav-main" href="\/admin" aria-current="page">/);
  const later = await h.place({ status: "paid", day: 3 });
  assert.match(await h.text(`/admin/orders/${later}`), /href="\/admin\/orders" aria-current="page">/);
});

test("the Unpaid list leaves out the status pill every row would repeat", async () => {
  const h = harness();
  await h.signIn();
  await h.place({ status: "pending_payment", day: 3, name: "Hannah Ong" });
  const page = await h.text("/admin/orders?show=waiting");
  assert.match(page, /aria-current="page">Unpaid/);
  assert.match(page, /Hannah Ong/);
  assert.equal(page.includes('class="pill'), false);
});

test("a calendar day's order rows still carry the customer's note", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "paid", day: 3 });
  await h.db.prepare("UPDATE orders SET note = 'Candles in a separate bag' WHERE id = ?").bind(id).run();
  assert.match(await h.text(`/admin/calendar/${addDays(h.today, 3)}`), /Candles in a separate bag/);
});

test("a cancellation from before refund tracking doesn't come back asking for a refund", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place({ status: "cancelled", day: 4, name: "Long Ago" });
  const old = new Date(h.now.getTime() - 40 * 86_400_000).toISOString();
  await h.db.prepare("UPDATE order_events SET at = ? WHERE order_id = ?").bind(old, id).run();
  assert.equal((await h.text("/admin")).includes("Long Ago"), false);
  assert.match(await h.text(`/admin/orders/${id}`), /Refund owed\./, "the order page still says so");
});

test("a pop-up pass can't be rescheduled through the order editor", async () => {
  const h = harness();
  await h.signIn();
  const now = new Date();
  const start = new Date(now.getTime() + 2 * 86_400_000);
  const myt = (/** @type {Date} */ d) => `${new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(0, 16)}:00+08:00`;
  await insertPopup(
    h.db,
    "edit-guard",
    {
      title: "Guard",
      venue: "Venue",
      area: "Area",
      mapsQuery: "",
      notes: [],
      partners: [],
      cover: "",
      priceSen: 3000,
      perPersonMax: 3,
      walkinReserve: 0,
      opensAt: null,
      cutoffAt: null,
      earlyHours: 0,
      startsAt: myt(start),
      endsAt: myt(new Date(start.getTime() + 3_600_000)),
      windowMinutes: 0,
      windowCapacity: 0,
      flavours: [{ slug: "mango", name: "Mango", stock: 5 }],
    },
    now,
  );
  await setPopupStatus(h.db, "edit-guard", ["draft"], "published", now);
  await insertPassIfRoom(
    h.db,
    {
      id: "BIC-PASS77",
      accessKey: "k",
      popupId: "edit-guard",
      name: "Aisha",
      email: "aisha@example.com",
      emailKey: emailKey("aisha@example.com"),
      phone: "+60123456701",
      pickupDate: myt(start).slice(0, 10),
      windowId: "any",
      lines: [{ slug: "mango", name: "Mango", qty: 1 }],
      slices: 1,
      unitPriceSen: 3000,
      holdUntil: new Date(now.getTime() + 3_600_000).toISOString(),
      clientKey: null,
    },
    now,
  );
  await h.db
    .prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = 'BIC-PASS77'")
    .bind(now.toISOString())
    .run();
  const before = await getOrder(h.db, "BIC-PASS77");
  await h.call("/admin/orders/BIC-PASS77/edit", {
    date: addDays(todayInMalaysia(now), 9),
    slot: "11-13",
    confirm: "1",
  });
  const after = await getOrder(h.db, "BIC-PASS77");
  assert.equal(after?.pickupDate, before?.pickupDate);
  assert.equal(after?.pickupSlot, before?.pickupSlot);
});
