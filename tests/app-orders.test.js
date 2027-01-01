// The Orders section's loaders and actions (worker/admin/orders.js), as the admin app's server functions call them.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  keepPayment,
  loadCancel,
  loadEdit,
  loadOrder,
  loadOrders,
  markRefunded,
  moveOrder,
  refundOrder,
  reinstate,
  resend,
  saveEdit,
  saveNote,
  startBaking,
} from "../worker/admin/orders.js";
import { nameOf } from "../worker/admin/shared/orders.js";
import { setDayOverride } from "../worker/db/calendar.js";
import { addEvent, getOrder, insertOrderIfRoom, moveOrder as setStatus } from "../worker/db/orders.js";
import { insertPassIfRoom } from "../worker/db/passes.js";
import { insertPopup, setPopupStatus } from "../worker/db/popups.js";
import { saveSettings } from "../worker/db/settings.js";
import { addDays, todayInMalaysia } from "../worker/domain/dates.js";
import { PAID_AFTER_CANCEL, REFUND_TIERS, refundByPolicy } from "../worker/domain/order.js";
import { emailKey } from "../worker/domain/popup.js";
import { DEFAULT_SETTINGS, slotText } from "../worker/domain/settings.js";
import { sendHeldEmails } from "../worker/orders/jobs.js";
import { ADMIN, adminHarness, form, landed } from "./support/admin.js";

console.log = () => {};
console.error = () => {};

/** The moves that bring a new, unpaid order to each status. */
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

/**
 * A harness whose customer emails go through env.EMAIL as in production, so a test can read them or make them fail.
 * @param {Parameters<typeof adminHarness>[0]} [over]
 */
function harness(over = {}) {
  /** @type {{ to: string, subject: string, text: string }[]} */
  const sent = [];
  let failNext = 0;
  const h = adminHarness({
    ...over,
    env: {
      DEV: "0",
      MAIL_FROM: "orders@example.com",
      REPLY_TO: "",
      EMAIL: {
        /** @param {{ to: string, subject: string, text: string }} mail */
        async send(mail) {
          if (failNext > 0) {
            failNext -= 1;
            throw new Error("send failed");
          }
          sent.push(mail);
        },
      },
      ...over.env,
    },
  });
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
      h.db,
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
            size: "9in",
            sizeLabel: '9"',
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
      await setStatus(h.db, id, [from], to, to === "paid" ? "payment" : ADMIN, now);
      from = to;
    }
    return id;
  }
  /**
   * Run an action as Marina and wait for the emails it leaves running.
   * @param {(c: import("../worker/admin/app.js").AdminCtx, f: FormData) => Promise<import("../worker/admin/app.js").ActionResult>} action
   * @param {Record<string, string>} fields
   */
  async function act(action, fields) {
    const result = await action(h.ctx(), form(fields));
    await h.settled();
    return result;
  }
  /** The order page's data, failing the test if the page isn't there. @param {string} id */
  async function page(id) {
    const v = await loadOrder(h.ctx(), id);
    if (!v || "redirect" in v) throw new Error(`Expected the order page for ${id}, got ${JSON.stringify(v)}`);
    return v;
  }
  const customerMail = (/** @type {string} */ id) => sent.filter((m) => m.subject.includes(id));
  /** The next customer email fails to send. */
  const failing = () => {
    failNext = 1;
  };
  return { ...h, sent, now, today, place, act, page, customerMail, failing };
}

/** @param {ReturnType<typeof harness>} h @param {string} id @param {string} from @param {string} to */
const move = (h, id, from, to, back = `/admin/orders/${id}`, undo = false) =>
  h.act(moveOrder, { id, from, to, back, ...(undo ? { undo: "1" } : {}) });

/** The path and query an action sends her to. @param {import("../worker/admin/app.js").ActionResult} result */
const to = (result) => {
  const url = landed(result);
  return `${url.pathname}${url.search}${url.hash}`;
};

// ---- Lists and search ----

test("cancelled and expired orders have their own list, newest first, and chip counts are counted", async () => {
  const h = harness();
  await h.place({ status: "paid", day: 3, name: "Booked Person" });
  await h.place({ status: "pending_payment", day: 3, name: "Paying Person" });
  const expired = await h.place({ status: "expired", day: 5, name: "Lapsed Person" });
  const cancelled = await h.place({ status: "cancelled", day: 4, name: "Cancelled Person" });
  await h.db
    .prepare("UPDATE orders SET updated_at = ? WHERE id = ?")
    .bind(new Date(h.now.getTime() - 60_000).toISOString(), expired)
    .run();
  const list = await loadOrders(h.ctx(), { show: "cancelled" });
  assert.equal(list.show, "cancelled");
  assert.deepEqual(
    list.orders.map((o) => o.id),
    [cancelled, expired],
    "latest change first",
  );
  assert.equal(list.orders[1].status, "expired", "shown as Expired");
  const upcoming = await loadOrders(h.ctx(), {});
  assert.equal(upcoming.show, "upcoming");
  assert.equal(
    upcoming.orders.some((o) => o.name === "Cancelled Person"),
    false,
  );
  assert.equal(upcoming.counts.upcoming, 1);
  assert.equal(upcoming.counts.waiting, 1);
});

test("an unknown list falls back to Upcoming, and the Unpaid list holds the unpaid orders", async () => {
  const h = harness();
  await h.place({ status: "pending_payment", day: 3, name: "Hannah Ong" });
  await h.place({ status: "paid", day: 3, name: "Paid Person" });
  assert.equal((await loadOrders(h.ctx(), { show: "constructor" })).show, "upcoming");
  const waiting = await loadOrders(h.ctx(), { show: "waiting" });
  assert.equal(waiting.show, "waiting");
  assert.deepEqual(
    waiting.orders.map((o) => o.name),
    ["Hannah Ong"],
  );
});

test("search finds orders by number, phone as typed, name or email, across every status", async () => {
  const h = harness();
  const id = await h.place({ status: "cancelled", day: -40, name: "Tan Wei Jie" });
  await h.place({ status: "paid", day: 2, name: "Someone Else" });
  const found = async (/** @type {string} */ q) => (await loadOrders(h.ctx(), { q })).orders.map((o) => o.id);
  assert.deepEqual(await found(id.slice(4).toLowerCase()), [id]);
  assert.deepEqual(await found("wei"), [id]);
  assert.deepEqual(await found("tan@EXAMPLE"), [id]);
  assert.equal((await found("012-345 6789")).length, 2);
  assert.deepEqual(await found("100%"), [], "wildcards are literal");
  const byName = await loadOrders(h.ctx(), { q: "  wei  " });
  assert.equal(byName.query, "wei");
  assert.equal(byName.byNumber, false, "a name search gets the privacy-period note");
  assert.equal((await loadOrders(h.ctx(), { q: id })).byNumber, true);
});

test("a search with more than it shows says so", async () => {
  const h = harness();
  for (let i = 0; i < 51; i++) await h.place({ status: "collected", day: -1 - i, name: `Nur ${i}` });
  const some = await loadOrders(h.ctx(), { q: "nur" });
  assert.deepEqual([some.orders.length, some.older], [50, true]);
  const all = await loadOrders(h.ctx(), { q: "nur 4" });
  assert.deepEqual([all.orders.length, all.older], [11, false]);
});

test("Upcoming lists every booked order, without paging", async () => {
  const h = harness();
  await saveSettings(h.db, { ...DEFAULT_SETTINGS, pickupWeekdays: [0, 1, 2, 3, 4, 5, 6] });
  for (let i = 0; i < 101; i++) await h.place({ status: "paid", day: 1 + (i % 30), name: `Booked ${i}` });
  const list = await loadOrders(h.ctx(), {});
  assert.equal(list.orders.length, 101);
  assert.equal(list.older, false);
});

test("Past pages back with Show older", async () => {
  const h = harness();
  for (let i = 0; i < 101; i++) await h.place({ status: "collected", day: -1 - i, name: `Past ${i}` });
  const first = await loadOrders(h.ctx(), { show: "past" });
  assert.equal(first.older, true);
  assert.equal(first.page, 1);
  assert.equal(first.orders.length, 100);
  assert.equal(
    first.orders.some((o) => o.name === "Past 100"),
    false,
  );
  const second = await loadOrders(h.ctx(), { show: "past", page: "2" });
  assert.deepEqual(
    second.orders.map((o) => o.name),
    ["Past 100"],
  );
  assert.equal(second.older, false);
  assert.equal((await loadOrders(h.ctx(), { show: "past", page: "-3" })).page, 1, "a nonsense page is the first");
});

// ---- The order page ----

test("an order's page knows its moves, and cancel waits behind a confirmation", async () => {
  const h = harness();
  const paid = await h.page(await h.place({ status: "paid", day: 2 }));
  assert.equal(paid.standing, "paid");
  assert.equal(paid.cancellable, true);
  assert.equal(paid.editable, true);
  assert.equal(paid.noShow, false);
  const ready = await h.page(await h.place({ status: "ready", day: 0 }));
  assert.equal(ready.cancellable, false);
  assert.equal(ready.editable, false, "a ready cake's plaque is piped");
  assert.equal(ready.noShow, true, "a ready cake on its day can close as No-show");
  assert.equal((await h.page(await h.place({ status: "ready", day: 2 }))).noShow, false);
  const cancelled = await h.page(await h.place({ status: "cancelled", day: 2 }));
  assert.equal(cancelled.cancellable, false);
  assert.equal(cancelled.printable, false);
  assert.equal(paid.printable, true, "a booked order has a box label to print");
  assert.equal(await loadOrder(h.ctx(), "BIC-ZZZZZZ"), null);
  assert.equal(await loadOrder(h.ctx(), "not-an-order"), null);
});

test("the order page's date line follows where the order stands, and its section and crumb follow its day", async () => {
  const h = harness();
  const word = async (/** @type {string} */ id) => (await h.page(id)).dateWord;
  assert.equal(await word(await h.place({ status: "paid", day: 2 })), "Collection");
  assert.equal(await word(await h.place({ status: "paid", day: -2 })), "Was due");
  assert.equal(await word(await h.place({ status: "collected", day: -2 })), "Collected");
  assert.equal(await word(await h.place({ status: "cancelled", day: 2 })), "Collection was");
  const todays = await h.place({ status: "paid", day: 0 });
  const onToday = await h.page(todays);
  assert.equal(onToday.section, "today");
  assert.deepEqual(onToday.crumb, { href: `/admin#o-${todays}`, label: "Dashboard" });
  const later = await h.page(await h.place({ status: "pending_payment", day: 3 }));
  assert.equal(later.section, "orders");
  assert.deepEqual(later.crumb, { href: "/admin/orders?show=waiting", label: "Orders" });
});

test("the history says who did what in Marina's words", async () => {
  const h = harness();
  const id = await h.place({ status: "baking", day: 2 });
  const { history } = await h.page(id);
  assert.deepEqual(
    history.map((e) => [e.what, e.by]),
    [
      ["Unpaid", "the customer"],
      ["Confirmed", "the payment"],
      ["Baking", "you"],
    ],
  );
});

test("a blanked order still loads, as Details removed", async () => {
  const h = harness();
  const id = await h.place({ status: "collected", day: -2 });
  await h.db.prepare("UPDATE orders SET name = '', email = '', phone = '' WHERE id = ?").bind(id).run();
  const v = await h.page(id);
  assert.equal(v.order.name, "");
  assert.match(v.whatsapp, /^Hi , it's Marina/);
  assert.equal(nameOf(v.order), "Details removed");
});

test("an order keeps the collection time it was booked with when settings rename the time", async () => {
  const h = harness();
  const kept = await h.place({ status: "paid", day: 2 });
  const old = await h.place({ status: "paid", day: 2, name: "Older Order" });
  await h.db.prepare("UPDATE orders SET pickup_slot_label = NULL WHERE id = ?").bind(old).run();
  await saveSettings(h.db, {
    ...DEFAULT_SETTINGS,
    slots: DEFAULT_SETTINGS.slots.map((s) => (s.id === "11-13" ? { ...s, label: "6–8pm" } : s)),
  });
  const a = await h.page(kept);
  assert.equal(slotText(a.settings, a.order), "11am–1pm");
  const b = await h.page(old);
  assert.equal(slotText(b.settings, b.order), "6–8pm", "older orders follow settings");
});

test("WhatsApp starts the chat with a message for where the order stands", async () => {
  const h = harness();
  const paid = await h.place({ status: "paid", day: 2 });
  assert.match((await h.page(paid)).whatsapp, new RegExp(`Your order ${paid} is booked for`));
});

test("a pop-up pass's pages go to its pop-up, and it can't be rescheduled through the order editor", async () => {
  const h = harness();
  const start = new Date(h.now.getTime() + 2 * 86_400_000);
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
      listReserve: 0,
      opensAt: null,
      cutoffAt: null,
      earlyHours: 0,
      startsAt: myt(start),
      endsAt: myt(new Date(start.getTime() + 3_600_000)),
      windowMinutes: 0,
      windowCapacity: 0,
      flavours: [{ slug: "mango", name: "Mango", stock: 5 }],
    },
    h.now,
  );
  await setPopupStatus(h.db, "edit-guard", ["draft"], "published", h.now);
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
      holdUntil: new Date(h.now.getTime() + 3_600_000).toISOString(),
      clientKey: null,
    },
    h.now,
  );
  await h.db
    .prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = 'BIC-PASS77'")
    .bind(h.now.toISOString())
    .run();
  assert.deepEqual(await loadOrder(h.ctx(), "BIC-PASS77"), { redirect: "/admin/popups/edit-guard" });
  assert.deepEqual(await loadEdit(h.ctx(), "BIC-PASS77"), { redirect: "/admin/orders/BIC-PASS77" });
  const before = await getOrder(h.db, "BIC-PASS77");
  const result = await h.act(saveEdit, {
    id: "BIC-PASS77",
    date: addDays(h.today, 9),
    slot: "11-13",
    confirm: addDays(h.today, 9),
  });
  assert.equal(to(result), "/admin/orders/BIC-PASS77?m=stale");
  const after = await getOrder(h.db, "BIC-PASS77");
  assert.equal(after?.pickupDate, before?.pickupDate);
  assert.equal(after?.pickupSlot, before?.pickupSlot);
});

// ---- Moving an order ----

test("status buttons move the order as the signed-in admin and land back on the card", async () => {
  /** @type {{ id: string, to: string, actor: string }[]} */
  const moves = [];
  const h = harness({
    orders: {
      move: async (_env, { orderId: id, to }, { actor }) => {
        moves.push({ id, to, actor });
        return to !== "baking" ? { ok: true } : { ok: false, code: "conflict", error: "stale" };
      },
    },
  });
  const ok = await h.act(moveOrder, { id: "BIC-ABC234", to: "ready", from: "baking", back: "/admin#o-BIC-ABC234" });
  assert.deepEqual(moves, [{ id: "BIC-ABC234", to: "ready", actor: ADMIN }]);
  assert.equal(to(ok), "/admin?m=moved&o=BIC-ABC234&s=ready#o-BIC-ABC234");
  const undone = await h.act(moveOrder, {
    id: "BIC-ABC234",
    to: "ready",
    from: "collected",
    undo: "1",
    back: "/admin/orders/BIC-ABC234",
  });
  assert.equal(to(undone), "/admin/orders/BIC-ABC234?m=undone&o=BIC-ABC234");
  moves.pop();
  const stale = await h.act(moveOrder, { id: "BIC-ABC234", to: "baking", from: "paid", back: "https://evil.example/" });
  assert.equal(to(stale), "/admin/orders/BIC-ABC234?m=stale&o=BIC-ABC234");
  await h.act(moveOrder, { id: "BIC-ABC234", to: "eaten", from: "paid" });
  assert.equal(moves.length, 2, "unknown statuses never reach the move command");
});

test("a ready cake nobody came for closes as No-show, quietly, and can be undone", async () => {
  const h = harness();
  const id = await h.place({ status: "ready", day: -1, name: "Jason Teoh" });
  assert.equal((await h.page(id)).noShow, true);
  const sentBefore = h.sent.length;
  const done = await move(h, id, "ready", "no_show");
  assert.equal(to(done), `/admin/orders/${id}?m=moved&o=${id}&s=no_show`);
  const stored = await getOrder(h.db, id);
  assert.deepEqual([stored?.status, stored?.closedReason], ["cancelled", "no_show"]);
  assert.equal(h.sent.length, sentBefore, "no cancellation email");
  const v = await h.page(id);
  assert.equal(v.standing, "no_show");
  assert.equal(v.dateWord, "No-show", "the date line says so too");
  assert.equal(v.refund, null, "they paid for a cake that was made");
  await move(h, id, "no_show", "ready", `/admin/orders/${id}`, true);
  const back = await getOrder(h.db, id);
  assert.deepEqual([back?.status, back?.closedReason], ["ready", null]);
});

test("a moved order says where the move left it, and a stale Undo is refused", async () => {
  const h = harness();
  const id = await h.place({ status: "paid", day: 2 });
  const moved = landed(await move(h, id, "paid", "baking"));
  assert.equal(moved.searchParams.get("s"), "baking");
  assert.equal((await h.page(id)).standing, "baking", "the flash's Undo shows while it stands here");
  await move(h, id, "baking", "ready");
  assert.notEqual((await h.page(id)).standing, moved.searchParams.get("s"), "and not after a later move");
  const stale = await move(h, id, "baking", "paid", `/admin/orders/${id}`, true);
  assert.equal(to(stale), `/admin/orders/${id}?m=stale&o=${id}`);
  assert.equal((await getOrder(h.db, id))?.status, "ready");
});

test("a day's orders start baking together, and one that has changed since is left alone", async () => {
  const h = harness();
  const ids = [await h.place({ status: "paid", day: 0 }), await h.place({ status: "paid", day: 0 })];
  const all = await h.act(startBaking, { ids: ids.join(), back: "/admin" });
  assert.equal(to(all), "/admin?m=all_baking");
  for (const id of ids) {
    assert.equal((await getOrder(h.db, id))?.status, "baking");
    assert.deepEqual(h.customerMail(id), [], "baking tells nobody");
  }
  const late = await h.place({ status: "paid", day: 0 });
  await move(h, ids[0], "baking", "ready");
  const some = await h.act(startBaking, { ids: [ids[0], late, "nonsense"].join(), back: "https://evil.example/" });
  assert.equal(to(some), "/admin/orders?m=some_baking");
  assert.equal((await getOrder(h.db, ids[0]))?.status, "ready", "never moved back");
  assert.equal((await getOrder(h.db, late))?.status, "baking");
});

test("the customer's email waits until after the answer", async () => {
  const h = harness();
  const id = await h.place({ status: "baking", day: 0 });
  const result = await moveOrder(h.ctx(), form({ id, from: "baking", to: "ready", back: "/admin" }));
  assert.equal(landed(result).searchParams.get("m"), "moved");
  assert.equal(h.customerMail(id).length, 0, "not sent while the admin answers");
  await h.settled();
  assert.equal(h.customerMail(id).length, 1);
});

test("an undo in time stops the customer's email, and says so", async () => {
  /** @type {(() => void)[]} */
  const held = [];
  const h = harness({ wait: () => new Promise((resolve) => void held.push(resolve)) });
  const id = await h.place({ status: "baking", day: 0 });
  const ready = landed(await moveOrder(h.ctx(), form({ id, from: "baking", to: "ready", back: "/admin" })));
  assert.ok(Number(ready.searchParams.get("due")) > Date.now(), "the page knows when the email goes");
  const undone = await moveOrder(h.ctx(), form({ id, from: "ready", to: "baking", undo: "1", back: "/admin" }));
  assert.equal(landed(undone).searchParams.get("told"), "0");
  for (const go of held.splice(0)) go();
  await h.settled();
  assert.equal(h.customerMail(id).length, 0);

  // Ready by mistake, back, and ready again: the first move's email must not go early for the second.
  const later = (/** @type {number} */ s) => h.ctx(new Date(Date.now() + s * 1000));
  await moveOrder(later(1), form({ id, from: "baking", to: "ready", back: "/admin" }));
  await moveOrder(later(2), form({ id, from: "ready", to: "baking", undo: "1", back: "/admin" }));
  await moveOrder(later(3), form({ id, from: "baking", to: "ready", back: "/admin" }));
  assert.equal(held.length, 2);
  held[0]();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(h.customerMail(id).length, 0);
  held[1]();
  await h.settled();
  assert.equal(h.customerMail(id).length, 1);

  const late = landed(await moveOrder(later(30), form({ id, from: "ready", to: "baking", undo: "1", back: "/admin" })));
  assert.equal(late.searchParams.get("told"), "1", "too late to stop it");
  const again = landed(await moveOrder(later(31), form({ id, from: "baking", to: "ready", back: "/admin" })));
  assert.equal(again.searchParams.get("due"), null, "it goes once, so there is nothing to wait for");
});

test("an email held when its Worker stopped goes with the next cron run, once", async () => {
  const h = harness({ wait: () => new Promise(() => {}) });
  const id = await h.place({ status: "baking", day: 0 });
  await moveOrder(h.ctx(), form({ id, from: "baking", to: "ready", back: "/admin" }));
  const inMinutes = (/** @type {number} */ n) => new Date(Date.now() + n * 60_000);
  await sendHeldEmails(h.env, new Date());
  assert.equal(h.customerMail(id).length, 0, "still inside the time to undo it");
  await sendHeldEmails(h.env, inMinutes(10));
  await sendHeldEmails(h.env, inMinutes(20));
  assert.equal(h.customerMail(id).length, 1);

  const failing = await h.place({ status: "baking", day: 0 });
  await moveOrder(h.ctx(), form({ id: failing, from: "baking", to: "ready", back: "/admin" }));
  h.failing();
  await sendHeldEmails(h.env, inMinutes(10));
  await sendHeldEmails(h.env, inMinutes(20));
  assert.equal(h.customerMail(failing).length, 0, "one that failed waits for Marina to send it again");
  await resend(h.ctx(), form({ id: failing, what: "ready" }));
  assert.equal(h.customerMail(failing).length, 1);
  await sendHeldEmails(h.env, inMinutes(30));
  assert.equal(h.customerMail(failing).length, 1, "and once she has, the cron doesn't send another");
});

test("an order already baking can still be cancelled, after a confirmation, and its refund is owed", async () => {
  const h = harness();
  const id = await h.place({ status: "baking", day: 3, name: "Hana Baking" });
  assert.equal((await h.page(id)).cancellable, true);
  const confirm = await loadCancel(h.ctx(), id);
  assert.ok(confirm && !("redirect" in confirm));
  assert.equal(confirm.standing, "baking");
  assert.equal(confirm.dateWord, "Collection");
  assert.match(confirm.when, /^\w+day \d+ \w+.*, 11am–1pm$/, "the day the refund depends on");
  const cancelled = await move(h, id, "baking", "cancelled");
  assert.equal(landed(cancelled).searchParams.get("s"), "cancelled");
  assert.equal((await getOrder(h.db, id))?.status, "cancelled");
  assert.ok((await h.page(id)).refund, "Refund due");
});

test("cancelling asks first: the confirmation changes nothing, and an order past cancelling has nothing to confirm", async () => {
  const h = harness();
  const id = await h.place({ status: "pending_payment", day: 0, name: "Aisyah" });
  const confirm = await loadCancel(h.ctx(), id);
  assert.ok(confirm && !("redirect" in confirm));
  assert.equal(confirm.order.name, "Aisyah");
  assert.equal(confirm.standing, "pending_payment");
  assert.equal((await getOrder(h.db, id))?.status, "pending_payment");
  assert.ok((await loadCancel(h.ctx(), await h.place({ status: "paid", day: 2 }))) !== null);
  await setStatus(h.db, id, ["pending_payment"], "expired", "system", new Date());
  assert.deepEqual(await loadCancel(h.ctx(), id), { redirect: `/admin/orders/${id}` });
  assert.equal(await loadCancel(h.ctx(), "BIC-ZZZZZZ"), null);
  const cancelled = await move(h, await h.place({ status: "paid", day: 2 }), "paid", "cancelled");
  assert.equal(landed(cancelled).searchParams.get("s"), "cancelled");
});

// ---- Refunds ----

test("money paid after a cancel can be baked after all, with a warning when the day is full, or marked refunded", async () => {
  const h = harness();
  await saveSettings(h.db, { ...DEFAULT_SETTINGS, dailyCapacity: 1, pickupWeekdays: [0, 1, 2, 3, 4, 5, 6] });
  await h.place({ status: "paid", day: 3, name: "Already Booked" });
  const id = await h.place({ status: "unpaid_cancelled", day: 3, name: "Ravi Kumar" });
  await addEvent(h.db, id, "cancelled", PAID_AFTER_CANCEL, h.now);
  const { refund, history } = await h.page(id);
  assert.ok(refund);
  assert.equal(refund.late, true);
  assert.equal(refund.bakeable, true, "Reinstate order");
  assert.match(refund.overDay ?? "", /is at capacity: 1 of 1 cake booked\. This increases it to 2\./);
  assert.deepEqual(history.at(-1), { what: "Paid after it was cancelled", at: history.at(-1)?.at, by: null });
  assert.equal(to(await h.act(reinstate, { id })), `/admin/orders/${id}?m=reinstated`);
  const order = await getOrder(h.db, id);
  assert.equal(order?.status, "paid");
  assert.ok(
    order?.events.some((e) => e.status === "paid" && e.actor === ADMIN),
    "in the history",
  );
  assert.match(h.customerMail(id)[0].subject, /^Booked:/, "the confirmation they never had");
  assert.equal((await h.page(id)).refund, null);
  assert.equal(to(await h.act(reinstate, { id })), `/admin/orders/${id}?m=stale`, "a second tap changes nothing");

  const other = await h.place({ status: "unpaid_cancelled", day: 3, name: "Lee Mei Ling" });
  await addEvent(h.db, other, "cancelled", PAID_AFTER_CANCEL, h.now);
  assert.equal(to(await h.act(markRefunded, { id: other })), `/admin/orders/${other}?m=refunded`);
  assert.ok((await getOrder(h.db, other))?.refundedAt);
});

test("money paid after a cancel for a day that has passed can only be refunded", async () => {
  const h = harness();
  await saveSettings(h.db, { ...DEFAULT_SETTINGS, pickupWeekdays: [0, 1, 2, 3, 4, 5, 6] });
  const id = await h.place({ status: "unpaid_cancelled", day: -1 });
  await addEvent(h.db, id, "cancelled", PAID_AFTER_CANCEL, h.now);
  const { refund } = await h.page(id);
  assert.deepEqual(refund, { late: true, bakeable: false, overDay: null, policy: null });
});

test("a paid order Marina cancels shows a refund owed until she marks it refunded", async () => {
  const h = harness();
  const id = await h.place({ status: "cancelled", day: 4, name: "Priya Nair" });
  const never = await h.place({ status: "unpaid_cancelled", day: 4, name: "Never Paid" });
  assert.deepEqual((await h.page(id)).refund, {
    late: false,
    bakeable: true,
    overDay: null,
    policy: { days: 4, percent: 100, sen: 25800 },
  });
  assert.equal((await h.page(never)).refund, null);
  assert.equal(to(await h.act(markRefunded, { id })), `/admin/orders/${id}?m=refunded`);
  assert.equal((await h.page(id)).refund, null);
  const refundMail = () => h.customerMail(id).filter((m) => /refund is on its way/.test(m.subject)).length;
  assert.equal(refundMail(), 1, "the customer hears it's on its way");
  assert.equal(to(await h.act(markRefunded, { id: never })), `/admin/orders/${never}?m=refunded`);
  assert.equal(h.customerMail(never).length, 0, "nobody hears of a refund for money that was never paid");
  assert.ok((await h.page(id)).order.refundedAt, "the page says Refunded and when");
  assert.equal(to(await h.act(markRefunded, { id })), `/admin/orders/${id}?m=stale`);
  assert.equal(refundMail(), 1, "and only once");
});

test("a refund starts at what the policy gives back for the day it was cancelled", () => {
  const cake = { pickupDate: "2026-12-13", totalSen: 25850 };
  const on = (/** @type {string} */ day) => refundByPolicy(cake, day);
  assert.deepEqual(on("2026-12-10"), { days: 3, percent: 100, sen: 25850 });
  assert.deepEqual(on("2026-12-11"), { days: 2, percent: 50, sen: 12925 });
  assert.deepEqual(on("2026-12-12"), { days: 1, percent: 50, sen: 12925 });
  assert.deepEqual(on("2026-12-13"), { days: 0, percent: 0, sen: 0 });
  assert.equal(on("2026-12-15").sen, 0, "cancelled after its day");
});

test("the refund tiers are the ones the refunds page promises", () => {
  const page = readFileSync(new URL("../site/refunds/index.html", import.meta.url), "utf8");
  const tiers = [...page.matchAll(/<li><b>(\d+)%<\/b><span>([^<]+)<\/span>/g)].map((m) => [Number(m[1]), m[2]]);
  assert.deepEqual(tiers, [
    [100, "Cancel 3 or more days before your collection day."],
    [50, "Cancel 1 or 2 days before your collection day."],
    [0, "Cancel on your collection day."],
  ]);
  assert.deepEqual(REFUND_TIERS, [
    { days: 3, percent: 100 },
    { days: 1, percent: 50 },
    { days: 0, percent: 0 },
  ]);
});

/** A cancelled, paid order with a CHIP payment, and the refunds CHIP is asked for. */
async function owed(/** @type {import("node:test").TestContext} */ t) {
  const h = harness({ env: { CHIP_BRAND_ID: "brand", CHIP_SECRET_KEY: "sk_test" } });
  const id = await h.place({ status: "cancelled", day: 2, name: "Priya Nair" });
  await h.db.prepare("UPDATE orders SET payment_id = 'pay-1' WHERE id = ?").bind(id).run();
  /** @type {{ url: string, amount: number }[]} */
  const asked = [];
  /** `purchase` is the payment's own status; `status` how CHIP answers a refund. */
  const chip = { status: 200, purchase: "paid" };
  t.mock.method(globalThis, "fetch", async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
    if (!String(url).endsWith("/refund/")) return Response.json({ status: chip.purchase });
    if (chip.status !== 200) return Response.json({}, { status: chip.status });
    asked.push({ url: String(url), amount: JSON.parse(String(init.body)).amount });
    chip.purchase = "refunded";
    return Response.json({ type: "payment" });
  });
  return { h, id, asked, chip };
}

test("a cake's refund goes through CHIP once, for the amount she typed, and the history says how much", async (t) => {
  const { h, id, asked } = await owed(t);
  assert.equal((await h.page(id)).refund?.policy?.sen, 12900, "half, two days before");
  assert.equal(to(await h.act(refundOrder, { id, amount: "RM 129" })), `/admin/orders/${id}?m=order_refund_sent`);
  assert.deepEqual(asked, [{ url: "https://gate.chip-in.asia/api/v1/purchases/pay-1/refund/", amount: 12900 }]);
  const v = await h.page(id);
  assert.equal(v.refund, null);
  assert.deepEqual([v.history.at(-1)?.what, v.history.at(-1)?.by], ["Refunded", "you, RM129 via CHIP"]);
  assert.equal(h.customerMail(id).filter((m) => /refund is on its way/.test(m.subject)).length, 1);
  assert.equal(to(await h.act(refundOrder, { id, amount: "129" })), `/admin/orders/${id}?m=stale`);
  assert.equal(asked.length, 1, "a second tap sends nothing");
});

test("a refund that isn't an amount, or is more than they paid, is refused beside the box", async (t) => {
  const { h, id, asked } = await owed(t);
  for (const amount of ["", "lots", "0", "258.01"]) {
    const result = await h.act(refundOrder, { id, amount });
    assert.ok("error" in result && result.field === "amount", amount);
  }
  assert.equal(asked.length, 0);
  assert.ok((await h.page(id)).refund, "still owed");
});

test("a refund CHIP refuses stays owed, and nobody is told it is on its way", async (t) => {
  const { h, id, chip } = await owed(t);
  chip.status = 400;
  const result = await h.act(refundOrder, { id, amount: "129" });
  assert.ok("error" in result);
  assert.match(result.error, /CHIP rejected the refund for BIC-\w+ \(status 400\)/);
  const v = await h.page(id);
  assert.ok(v.refund);
  assert.ok(!v.order.events.some((e) => e.status === "refunded"), "no refund left in its history");
  assert.equal(h.customerMail(id).length, 0);
});

test("a part refund whose answer was lost is never sent twice", async (t) => {
  const { h, id, asked, chip } = await owed(t);
  for (const status of ["refunded", "pending_refund"]) {
    chip.purchase = status;
    const result = await h.act(refundOrder, { id, amount: "129" });
    assert.ok("error" in result && /already has a refund/.test(result.error), status);
  }
  assert.equal(asked.length, 0);
  assert.ok((await h.page(id)).refund, "still hers to mark as refunded");
  assert.equal(to(await h.act(markRefunded, { id })), `/admin/orders/${id}?m=refunded`);
});

test("a cancelled order can be closed without a refund, and the customer isn't told one is coming", async () => {
  const h = harness();
  const id = await h.place({ status: "cancelled", day: 0 });
  assert.equal(to(await h.act(keepPayment, { id })), `/admin/orders/${id}?m=refund_kept`);
  const v = await h.page(id);
  assert.deepEqual([v.refund, v.kept, v.history.at(-1)?.what], [null, true, "Closed without refund"]);
  assert.equal(h.customerMail(id).length, 0);
  assert.equal(to(await h.act(keepPayment, { id })), `/admin/orders/${id}?m=stale`);
});

test("a cancellation from before refund tracking still says so on its page", async () => {
  const h = harness();
  const id = await h.place({ status: "cancelled", day: 4, name: "Long Ago" });
  const old = new Date(h.now.getTime() - 40 * 86_400_000).toISOString();
  await h.db.prepare("UPDATE order_events SET at = ? WHERE order_id = ?").bind(old, id).run();
  assert.ok((await h.page(id)).refund, "Refund due");
});

// ---- Failed emails ----

test("a failed email shows on its order with a resend that sends once and clears it", async () => {
  const h = harness();
  const id = await h.place({ status: "baking", day: 0, name: "Daniel Lim" });
  h.failing();
  await move(h, id, "baking", "ready");
  assert.equal(h.customerMail(id).length, 0);
  const v = await h.page(id);
  assert.deepEqual(v.failed, [
    {
      what: "ready",
      title: "Ready for collection email failed",
      todo: "Notify the customer that the order is ready for collection.",
    },
  ]);
  assert.match(v.whatsapp, /^Hi Daniel Lim/);
  assert.equal(to(await h.act(resend, { id, what: "ready" })), `/admin/orders/${id}?m=resent`);
  assert.match(h.customerMail(id)[0].subject, /ready to collect/);
  assert.deepEqual((await h.page(id)).failed, []);
  assert.equal(to(await h.act(resend, { id, what: "ready" })), `/admin/orders/${id}`, "the page shows where it stands");
  assert.equal(h.customerMail(id).length, 1, "a second tap sends nothing");
});

test("a resend that fails again says so", async () => {
  const h = harness();
  const id = await h.place({ status: "baking", day: 0 });
  h.failing();
  await move(h, id, "baking", "ready");
  h.failing();
  assert.equal(to(await h.act(resend, { id, what: "ready" })), `/admin/orders/${id}?m=resend_failed`);
});

// ---- Marina's note ----

test("a private note is saved, capped, shows in lists, and can be removed", async () => {
  const h = harness();
  const id = await h.place({ status: "paid", day: 0, name: "Farah Hassan" });
  const saved = await h.act(saveNote, { id, note: `Sister collects. ${"x".repeat(400)}` });
  assert.equal(to(saved), `/admin/orders/${id}?m=noted`);
  assert.equal((await getOrder(h.db, id))?.adminNote.length, 300);
  const listed = (await loadOrders(h.ctx(), {})).orders.find((o) => o.id === id);
  assert.match(listed?.adminNote ?? "", /^Sister collects\./, "the row carries its Note marker");
  assert.equal(to(await h.act(saveNote, { id, note: "  " })), `/admin/orders/${id}?m=note_cleared`);
  assert.equal((await getOrder(h.db, id))?.adminNote, "");
});

test("actions on an order that isn't there land on its page, which says so", async () => {
  const h = harness();
  assert.equal(to(await h.act(saveNote, { id: "BIC-ZZZZZZ", note: "x" })), "/admin/orders/BIC-ZZZZZZ");
  assert.equal(to(await h.act(resend, { id: "BIC-ZZZZZZ", what: "ready" })), "/admin/orders/BIC-ZZZZZZ");
  assert.equal(to(await h.act(saveEdit, { id: "BIC-ZZZZZZ", date: h.today })), "/admin/orders/BIC-ZZZZZZ");
  assert.equal(to(await h.act(saveNote, { id: "../../evil", note: "x" })), "/admin/orders", "only order numbers");
});

// ---- Changing the day, time or plaque ----

test("the edit form offers the order's own time when settings no longer list it, and only while it can change", async () => {
  const h = harness();
  const id = await h.place({ status: "paid", day: 2, slot: "gone", message: "Hi" });
  const v = await loadEdit(h.ctx(), id);
  assert.ok(v && !("redirect" in v));
  assert.equal(v.today, h.today);
  assert.deepEqual(v.slots.at(-1), { id: "gone", label: "11am–1pm" });
  assert.equal(v.slots.length, DEFAULT_SETTINGS.slots.length + 1);
  const ready = await h.place({ status: "ready", day: 2 });
  assert.deepEqual(await loadEdit(h.ctx(), ready), { redirect: `/admin/orders/${ready}` });
  assert.equal(await loadEdit(h.ctx(), "BIC-ZZZZZZ"), null);
});

test("changing the day, time and plaque warns about a closed day, then saves, logs and emails the customer", async () => {
  const h = harness();
  const id = await h.place({ status: "paid", day: 2, message: "Happy Deepavali" });
  const closed = addDays(h.today, 5);
  await setDayOverride(h.db, closed, 0, "Wedding");
  const fields = { id, date: closed, slot: "16-18", "message-0": "Happy  Deepavali, Amma" };
  const warned = await h.act(saveEdit, fields);
  assert.equal("field" in warned && warned.field, "confirm");
  assert.match("error" in warned ? warned.error : "", /is closed \(Wedding\)\. This adds 1 cake\./);
  assert.equal((await getOrder(h.db, id))?.pickupDate, addDays(h.today, 2), "nothing saved until she confirms");
  const otherClosed = addDays(h.today, 6);
  await setDayOverride(h.db, otherClosed, 0, "Away");
  const again = await h.act(saveEdit, { ...fields, date: otherClosed, confirm: closed });
  assert.match(
    "error" in again ? again.error : "",
    /is closed \(Away\)\. This adds/,
    "a yes for one day doesn't carry to another",
  );
  assert.equal((await getOrder(h.db, id))?.pickupDate, addDays(h.today, 2));
  assert.equal(to(await h.act(saveEdit, { ...fields, confirm: closed })), `/admin/orders/${id}?m=changed`);
  const order = await getOrder(h.db, id);
  assert.deepEqual(
    [order?.pickupDate, order?.pickupSlot, order?.pickupSlotLabel, order?.items[0].message],
    [closed, "16-18", "4–6pm", "Happy Deepavali, Amma"],
  );
  assert.ok(order?.events.some((e) => e.status === "changed" && e.actor === ADMIN));
  const mail = h.customerMail(id).at(-1);
  assert.match(mail?.subject ?? "", /^Changed: collect .*, 4–6pm/);
  assert.match(mail?.text ?? "", /Happy Deepavali, Amma/);
  assert.equal(
    to(await h.act(saveEdit, { ...fields, date: closed, confirm: closed, "message-0": "Happy Deepavali, Amma" })),
    `/admin/orders/${id}?m=unchanged`,
  );
  const past = await h.act(saveEdit, { ...fields, date: addDays(h.today, -1) });
  assert.deepEqual(past, { error: "Select today or a future date.", field: "date" });
});

test("moving to a full day warns with how full it is", async () => {
  const h = harness();
  await saveSettings(h.db, { ...DEFAULT_SETTINGS, dailyCapacity: 1, pickupWeekdays: [0, 1, 2, 3, 4, 5, 6] });
  await h.place({ status: "paid", day: 4, name: "Already Booked" });
  const id = await h.place({ status: "paid", day: 2 });
  const warned = await h.act(saveEdit, { id, date: addDays(h.today, 4), slot: "11-13", "message-0": "" });
  assert.match("error" in warned ? warned.error : "", /is at capacity: 1 of 1 cake booked\. This increases it to 2\./);
  const kept = await h.act(saveEdit, { id, date: addDays(h.today, 2), slot: "16-18", "message-0": "" });
  assert.equal(to(kept), `/admin/orders/${id}?m=changed`, "its own day never asks");
});
