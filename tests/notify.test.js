import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { localDb } from "../tools/local-db.mjs";
import { claim } from "../worker/db/ledger.js";
import { getOrder, insertOrderIfRoom, moveOrder, setPayment } from "../worker/db/orders.js";
import { getSettings, saveSettings } from "../worker/db/settings.js";
import { DRAWN } from "../worker/domain/catalog.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { buildDigest } from "../worker/emails/digest.js";
import { renderEmail } from "../worker/emails/layout.js";
import { morningDigest, morningDigestTelegram } from "../worker/emails/messages.js";
import { notifyPaid, notifyPaidAfterCancel, notifyRequest, REQUEST_ALERTS } from "../worker/notify.js";
import { runSchedules } from "../worker/orders/jobs.js";
import { moveNow } from "./support/act.js";

/** @type {string[]} */
let logs = [];
console.log = (...args) => logs.push(args.join(" "));
console.error = () => {};

/** @type {ReturnType<typeof localDb>} */
let d1;
/** @type {{ to: string, subject: string, html: string, text: string }[]} */
let sent = [];
let failNext = 0;
let env;

beforeEach(async () => {
  d1 = localDb();
  sent = [];
  logs = [];
  failNext = 0;
  env = {
    DB: d1,
    DEV: "0",
    SITE_URL: "https://bakedinchelsea.com",
    MAIL_FROM: "orders@bakedinchelsea.com",
    ADMIN_EMAILS: "marina@example.com",
    REPLY_TO: "",
    EMAIL: {
      async send(
        /** @type {{ to: string, from: { name: string }, subject: string, html: string, text: string }} */ mail,
      ) {
        if (failNext > 0) {
          failNext -= 1;
          throw new Error("send failed");
        }
        sent.push(mail);
      },
    },
  };
  await saveSettings(d1, { ...DEFAULT_SETTINGS, pickupAddress: "1 Test Street, Kuala Lumpur" });
});

const to = (/** @type {string} */ address) => sent.filter((m) => m.to === address);
const telegrams = () => logs.filter((l) => l.includes("[telegram]"));

let seq = 0;
/**
 * A paid order. @param {Partial<{ pickupDate: string, pickupSlot: string, paidAt: string, name: string, email: string,
 *   note: string, message: string, status: "paid" | "pending_payment" | "cancelled" }>} o
 */
async function paidOrder(o = {}) {
  const id = `BIC-T${String(++seq).padStart(5, "0")}`;
  const placed = new Date("2026-12-01T03:00:00Z");
  await insertOrderIfRoom(
    d1,
    {
      id,
      accessKey: "KEY",
      kind: "menu",
      name: o.name ?? "Aisha Rahman",
      email: o.email ?? "aisha@example.com",
      phone: "+60123456789",
      note: o.note ?? "",
      pickupDate: o.pickupDate ?? "2026-12-12",
      pickupSlot: o.pickupSlot ?? "11-13",
      cakes: 1,
      totalSen: 18800,
      holdUntil: "2026-12-01T03:30:00.000Z",
      requestId: null,
      lines: [
        {
          slug: "black-forest",
          name: "Black Forest",
          size: "9in",
          sizeLabel: '9"',
          qty: 1,
          message: o.message ?? "",
          unitPriceSen: 18800,
        },
      ],
    },
    99,
    placed,
    "customer",
  );
  const status = o.status ?? "paid";
  if (status !== "pending_payment") {
    await moveOrder(d1, id, ["pending_payment"], "paid", "payment", new Date(o.paidAt ?? "2026-12-01T03:10:00Z"));
  }
  if (status === "cancelled") await moveOrder(d1, id, ["paid"], "cancelled", "marina@example.com", new Date());
  return id;
}

test("the reminder goes at 10am Malaysia time the day before, with date, slot, address and link", async () => {
  const id = await paidOrder({ pickupDate: "2026-12-12" });
  await runSchedules(env, new Date("2026-12-11T01:50:00Z"));
  assert.equal(to("aisha@example.com").length, 0, "nothing at 9:50am MYT");
  await runSchedules(env, new Date("2026-12-11T02:00:00Z"));
  const [reminder] = to("aisha@example.com");
  assert.equal(reminder.subject, "Tomorrow, 11am–1pm: collect your cake");
  assert.match(reminder.text, /Collect: Tomorrow, Saturday 12 December, 11am–1pm/);
  assert.match(reminder.text, /Where: 1 Test Street, Kuala Lumpur/);
  assert.ok(reminder.text.includes(`https://bakedinchelsea.com/order/${id}?k=KEY`));
  assert.ok(reminder.html.includes("https://www.google.com/maps/search/?api=1&amp;query=1%20Test%20Street"));
});

test("reminders skip unpaid, cancelled and other days' orders, and ones paid after 10am the day before", async () => {
  await paidOrder({ pickupDate: "2026-12-13", email: "other-day@example.com" });
  await paidOrder({ status: "pending_payment", email: "unpaid@example.com" });
  await paidOrder({ status: "cancelled", email: "cancelled@example.com" });
  await paidOrder({ paidAt: "2026-12-11T03:00:00Z", email: "late@example.com" });
  await paidOrder({ email: "due@example.com" });
  await runSchedules(env, new Date("2026-12-11T05:00:00Z"));
  assert.deepEqual(
    sent.map((m) => m.to),
    ["due@example.com"],
  );
});

/** Marina moves an order to another day. @param {string} id @param {string} date */
const moveDay = (id, date) => d1.prepare("UPDATE orders SET pickup_date = ? WHERE id = ?").bind(date, id).run();

test("an order moved to a later day after its reminder is reminded again, once, for the new day", async () => {
  const id = await paidOrder({ pickupDate: "2026-12-12" });
  await runSchedules(env, new Date("2026-12-11T02:00:00Z"));
  await moveDay(id, "2026-12-19");
  await runSchedules(env, new Date("2026-12-18T02:00:00Z"));
  await runSchedules(env, new Date("2026-12-18T02:10:00Z"));
  const reminders = to("aisha@example.com");
  assert.equal(reminders.length, 2);
  assert.match(reminders[1].text, /Collect: Tomorrow, Saturday 19 December/);
});

test("a reminder recorded under the order's id alone isn't sent again for its day, but doesn't stop a later day's", async () => {
  const id = await paidOrder({ pickupDate: "2026-12-12" });
  const old = /** @type {const} */ ({ kind: "reminder", ref: id, recipient: "aisha@example.com" });
  // 10:10am on the 11th in Malaysia.
  await claim(d1, old, new Date("2026-12-11T02:10:00Z"));
  await runSchedules(env, new Date("2026-12-11T05:00:00Z"));
  assert.equal(sent.length, 0);
  await moveDay(id, "2026-12-19");
  await runSchedules(env, new Date("2026-12-18T02:00:00Z"));
  assert.equal(to("aisha@example.com").length, 1);
});

test("Marina is told to refund a cancelled order in the admin, or bake it", async () => {
  const id = await paidOrder({ status: "cancelled" });
  const order = await getOrder(d1, id);
  assert.ok(order);
  await notifyPaidAfterCancel(env, order, await getSettings(d1));
  const [mail] = to("marina@example.com");
  for (const words of [mail.text, telegrams()[0]]) {
    assert.match(words, /Refund it .*bake it after all/);
    assert.ok(words.includes(`https://bakedinchelsea.com/admin/orders/${id}`));
    assert.doesNotMatch(words, /CHIP/);
  }
  assert.match(mail.text, /Collect: Saturday 12 December, 11am–1pm/);
});

test("the 7am digest covers today and tomorrow in Malaysia time, not in UTC", async () => {
  await paidOrder({ pickupDate: "2026-12-10", email: "yesterday@example.com" });
  await paidOrder({ pickupDate: "2026-12-11", message: "Happy birthday, Sara" });
  await paidOrder({ pickupDate: "2026-12-12", pickupSlot: "16-18" });
  await runSchedules(env, new Date("2026-12-10T22:50:00Z"));
  assert.equal(sent.length, 0, "nothing before 7am MYT");
  // 23:00 UTC on the 10th is 7am on the 11th in Kuala Lumpur.
  await runSchedules(env, new Date("2026-12-10T23:00:00Z"));
  const [digest] = to("marina@example.com");
  assert.equal(digest.subject, "Today 1 cake · Tomorrow 1 cake");
  assert.match(digest.text, /TODAY, FRIDAY 11 DECEMBER/);
  assert.match(digest.text, /TOMORROW, SATURDAY 12 DECEMBER/);
  assert.match(digest.text, /“Happy birthday, Sara” on Black Forest 9"/);
  assert.equal(telegrams().length, 1);
  assert.match(telegrams()[0], /4–6pm: 1 order, 1 cake/);
  assert.equal(to("aisha@example.com").length, 0, "no reminder before 10am");
});

test("no digest when nothing is being collected today or tomorrow", async () => {
  await paidOrder({ pickupDate: "2026-12-20" });
  await runSchedules(env, new Date("2026-12-10T23:00:00Z"));
  assert.equal(sent.length + telegrams().length, 0);
});

test("repeated and overlapping cron runs send each message once", async () => {
  await paidOrder({ pickupDate: "2026-12-11" });
  await paidOrder({ pickupDate: "2026-12-12", email: "mei@example.com" });
  const at = new Date("2026-12-11T02:00:00Z");
  await Promise.all([runSchedules(env, at), runSchedules(env, at), runSchedules(env, at)]);
  await runSchedules(env, new Date("2026-12-11T02:10:00Z"));
  assert.deepEqual(sent.map((m) => m.to).sort(), ["marina@example.com", "mei@example.com"]);
  assert.equal(telegrams().length, 1);
});

test("a failed send is released and retried by the next run, then never repeated", async () => {
  await paidOrder();
  failNext = 1;
  await runSchedules(env, new Date("2026-12-11T05:00:00Z"));
  assert.equal(sent.length, 0);
  await runSchedules(env, new Date("2026-12-11T05:10:00Z"));
  await runSchedules(env, new Date("2026-12-11T05:20:00Z"));
  assert.equal(to("aisha@example.com").length, 1);
});

test("the thank-you goes once when an order is collected, even if Marina moves it back and forth", async () => {
  const id = await paidOrder();
  for (const step of /** @type {const} */ (["baking", "ready", "collected", "ready", "collected"])) {
    assert.equal(await moveNow(env, id, step, "marina@example.com"), true);
  }
  assert.deepEqual(
    to("aisha@example.com").map((m) => m.subject),
    [`Your cake is ready to collect (${id})`, "How was the cake?"],
  );
  const [ready, thanks] = to("aisha@example.com");
  assert.ok(thanks.html.includes("https://www.instagram.com/bakedinchelsea"));
  assert.match(thanks.text, /what should we change for next time\? Just reply to this email/);
  assert.deepEqual([ready.from.name, thanks.from.name], ["Baked in Chelsea", "Marina at Baked in Chelsea"]);
});

test("a customer's line breaks can't add lines to a Telegram alert", async () => {
  const id = await paidOrder({ name: "Mia\nRefund BIC-ZZZZZZ", note: "Thanks\r\n\u2028Paid: RM9,999" });
  const order = await getOrder(d1, id);
  assert.ok(order);
  await notifyPaid(env, order, await getSettings(d1), false);
  const [alert] = telegrams();
  assert.ok(alert.includes("Mia Refund BIC-ZZZZZZ"));
  assert.ok(alert.includes("Note: Thanks Paid: RM9,999"));
});

test("everything a customer typed is escaped in HTML and Telegram, and kept as typed in plain text", async () => {
  const evil = `<img src=x onerror="alert(1)">`;
  const id = await paidOrder({ name: `Tom & <b>Jerry</b>`, note: evil, message: `"><script>x</script>` });
  const order = await getOrder(d1, id);
  assert.ok(order);
  await notifyPaid(env, order, await getSettings(d1), false);
  for (const mail of sent) {
    assert.ok(!mail.html.includes("<img src=x"), `${mail.to} html`);
    assert.ok(!mail.html.includes("<script>"), `${mail.to} html`);
    assert.ok(!mail.html.includes("<b>Jerry"), `${mail.to} html`);
  }
  const [customer] = to("aisha@example.com");
  assert.ok(customer.html.includes("Tom &amp; &lt;b&gt;Jerry&lt;/b&gt;"));
  assert.ok(customer.text.includes("Tom & <b>Jerry</b>"));
  assert.ok(customer.text.includes(evil));
  const [alert] = telegrams();
  assert.ok(alert.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
  assert.ok(alert.includes("<b>New order"), "our own Telegram markup survives");

  await notifyRequest(env, {
    id: "REQ-ABC234",
    status: "new",
    name: "Lee\nMei\tLing",
    email: "mei@example.com",
    phone: "0198765432",
    wantedDate: "next <b>Friday</b>",
    servings: "30",
    flavour: "Chocolate",
    design: evil,
    budget: "RM500",
    createdAt: "2026-12-01T00:00:00Z",
    orderId: null,
  });
  const [request] = to("marina@example.com").filter((m) => m.subject.startsWith("Custom"));
  assert.equal(request.subject, "Custom cake request from Lee Mei Ling", "subjects stay on one line");
  assert.ok(!request.html.includes("<img src=x"));
  assert.ok(request.html.includes("next &lt;b&gt;Friday&lt;/b&gt;"));
});

test("the layout is a 560px table with an Outlook wrapper, dark-mode styles and a matching plain-text twin", () => {
  const email = renderEmail({
    siteUrl: "https://staging.example",
    subject: "Hello",
    preheader: "Preview line",
    heading: "Heading",
    blocks: [
      { kind: "text", text: "Body" },
      {
        kind: "facts",
        label: "Details",
        rows: [{ label: "Where", value: "Bangsar", href: "https://maps.example/?a=1&b=2" }],
      },
      { kind: "items", items: [{ title: "1 × Cake", detail: "Plaque", amount: "RM1" }], total: "RM1" },
      { kind: "note", text: "Careful" },
      { kind: "section", text: "Today" },
      { kind: "list", label: "Bake", items: ["One", "Two"] },
      { kind: "button", label: "Go", href: "https://example.com/?x=1&y=2" },
    ],
  });
  assert.match(email.html, /max-width:560px/);
  const logo = email.html.match(/<img[^>]+>/)?.[0] ?? "";
  assert.match(
    logo,
    /src="https:\/\/staging\.example\/assets\/brand\/logo-email\.png"/,
    "the logo comes from this site",
  );
  assert.match(logo, /alt="Baked in Chelsea"/, "the name still reads with images off");
  assert.match(logo, /height="\d+".*width="\d+"/);
  assert.ok(existsSync(new URL("../site/assets/brand/logo-email.png", import.meta.url)), "the logo file ships");
  assert.match(email.html, /<!--\[if mso\]><table role="presentation" width="560"/);
  assert.match(email.html, /prefers-color-scheme: dark/);
  assert.match(
    email.html,
    /<body class="bg"[^>]*><table[^>]*><tbody><tr><td[^>]*background-color/,
    "the cell that repeats the page's colour is where the dark style looks for it",
  );
  assert.ok(email.html.includes(".bg > table > tbody > tr > td {"), "and the dark style covers it");
  assert.match(email.html, /href="https:\/\/example.com\/\?x=1&amp;y=2"/);
  assert.ok(!/<div[^>]*style="[^"]*display:\s*flex/.test(email.html), "no flexbox");
  assert.doesNotMatch(email.html, /rel="preload"/, "nothing a mail app can't use");
  for (const piece of [
    "Heading",
    "Body",
    "Details:",
    "Where: Bangsar (https://maps.example/?a=1&b=2)",
    "1 × Cake  RM1",
    "  Plaque",
    "Total  RM1",
    "> Careful",
    "TODAY",
    "Bake:",
    "- Two",
    "Go: https://example.com/?x=1&y=2",
  ]) {
    assert.ok(email.text.includes(piece), `text has ${piece}`);
  }
});

test("every picture and font an email can ask for ships with the site", () => {
  const ships = (path) => existsSync(new URL(`../site${path}`, import.meta.url));
  for (const cake of DRAWN) {
    for (const room of /** @type {const} */ (["butter", "blush"])) {
      const { html } = renderEmail({
        siteUrl: "https://staging.example",
        subject: "Hello",
        preheader: "",
        heading: "Heading",
        art: { room, cake },
        blocks: [{ kind: "items", items: [{ title: "1 × Cake", art: { room, cake } }] }],
      });
      const files = [...html.matchAll(/https:\/\/staging\.example(\/assets\/[^"')?]+)/g)].map((m) => m[1]);
      assert.equal(files.length, 6, "the logo, two pictures and three fonts");
      for (const file of files) assert.ok(ships(file), file);
    }
  }
});

test("the digest groups cakes by product and size, lists plaques for piping, and counts each slot", () => {
  const line = (/** @type {Partial<import("../worker/domain/order.js").OrderLine>} */ l) => ({
    slug: "black-forest",
    name: "Black Forest",
    size: /** @type {const} */ ("9in"),
    sizeLabel: '9"',
    qty: 1,
    message: "",
    unitPriceSen: 1,
    ...l,
  });
  /** @param {string} id @param {string} slot @param {ReturnType<typeof line>[]} items @param {string} [note] */
  const order = (id, slot, items, note = "") => ({
    id,
    accessKey: "",
    kind: /** @type {const} */ ("menu"),
    status: /** @type {const} */ ("paid"),
    name: id,
    email: "",
    phone: "",
    note,
    pickupDate: "2026-12-12",
    pickupSlot: slot,
    cakes: items.reduce((n, i) => n + i.qty, 0),
    totalSen: 1,
    holdUntil: null,
    paymentId: null,
    paymentUrl: null,
    requestId: null,
    paidAt: null,
    createdAt: "",
    updatedAt: "",
    items,
  });
  const [today, tomorrow] = buildDigest(
    [
      order("A", "11-13", [line({ qty: 2 }), line({ size: "8in", sizeLabel: '8"', message: "Happy 30th" })]),
      order("B", "11-13", [line({ message: "Love you Mum", qty: 2 })], "Nut-free please"),
      order("C", "old-slot", [line({ slug: "mango-cream", name: "Mango & Cream" })]),
      order("D", "16-18", [line({ slug: "custom", name: "Two-tier wedding", size: "custom", sizeLabel: "Custom" })]),
    ],
    DEFAULT_SETTINGS,
    ["2026-12-12", "2026-12-13"],
  );
  assert.deepEqual(today.bake, [
    { cake: 'Black Forest 8"', qty: 1 },
    { cake: 'Black Forest 9"', qty: 4 },
    { cake: 'Mango & Cream 9"', qty: 1 },
    { cake: "Two-tier wedding", qty: 1 },
  ]);
  assert.deepEqual(
    today.plaques.map((p) => [p.message, p.cake, p.qty, p.orderId, p.slot]),
    [
      ["Happy 30th", 'Black Forest 8"', 1, "A", "11am–1pm"],
      ["Love you Mum", 'Black Forest 9"', 2, "B", "11am–1pm"],
    ],
  );
  assert.deepEqual(today.slots, [
    { label: "11am–1pm", orders: 2, cakes: 5 },
    { label: "2–4pm", orders: 0, cakes: 0 },
    { label: "4–6pm", orders: 1, cakes: 1 },
    { label: "old-slot", orders: 1, cakes: 1 },
  ]);
  assert.deepEqual(today.notes, [{ orderId: "B", name: "B", note: "Nut-free please" }]);
  assert.equal(today.cakes, 7);
  assert.equal(today.orders, 4);
  assert.equal(tomorrow.orders, 0);
});

test("a collection time Marina removed keeps the label it was booked with in the digest", async () => {
  const id = await paidOrder({ pickupSlot: "18-20", message: "Hi Mum" });
  const order = await getOrder(d1, id);
  assert.ok(order);
  const [day] = buildDigest([{ ...order, pickupSlotLabel: "6–8pm" }], DEFAULT_SETTINGS, ["2026-12-12"]);
  assert.deepEqual(day.slots.at(-1), { label: "6–8pm", orders: 1, cakes: 1 });
  assert.equal(day.plaques[0].slot, "6–8pm");
});

test("a busy day's digest fits in one Telegram message, with every tag closed, and the email keeps every note", async () => {
  const id = await paidOrder();
  const order = await getOrder(d1, id);
  assert.ok(order);
  /** @param {number} n @param {string} note */
  const digest = (n, note) =>
    buildDigest(
      Array.from({ length: n }, (_, i) => ({ ...order, id: `BIC-${1000 + i}`, note })),
      DEFAULT_SETTINGS,
      ["2026-12-12", "2026-12-13"],
    );
  const site = "https://bakedinchelsea.com";
  assert.ok(
    morningDigestTelegram(digest(2, "No nuts please"), site).includes("BIC-1001, Aisha Rahman: No nuts please"),
  );

  const long = `${"🎂".repeat(79)}<&>${"x".repeat(400)}`;
  const shortened = morningDigestTelegram(digest(8, long), site);
  assert.ok(shortened.length <= 4096);
  assert.ok(shortened.includes(`BIC-1007, Aisha Rahman: ${"🎂".repeat(79)}&lt;…`), "every order is still there");
  assert.ok(shortened.includes("Tomorrow, "), "and so is tomorrow");
  assert.ok(morningDigest(digest(8, long), site).text.includes(long), "the email has the whole note");

  for (const n of [30, 31, 32, 33, 500]) {
    const cut = morningDigestTelegram(digest(n, long), site);
    assert.ok(cut.length <= 4096, `${n} orders`);
    assert.equal(cut.match(/<[bi]>/g)?.length, cut.match(/<\/[bi]>/g)?.length, "every tag is closed");
    assert.doesNotMatch(cut, /&(?!(amp|lt|gt|quot|#39);)/, "no entity is cut");
    assert.ok(cut.endsWith(`<i>Today's email has the rest.</i>\n${site}/admin`));
  }
});

test("the confirmation promises a reminder only when one will be sent", async () => {
  const early = await paidOrder({ paidAt: "2026-12-05T03:00:00Z", email: "early@example.com" });
  // 11am MYT on the 11th, an hour after reminders for the 12th went out.
  const late = await paidOrder({ paidAt: "2026-12-11T03:00:00Z", email: "late@example.com" });
  const settings = await getSettings(d1);
  for (const id of [early, late]) {
    const order = await getOrder(d1, id);
    assert.ok(order);
    await notifyPaid(env, order, settings, false);
  }
  assert.match(to("early@example.com")[0].text, /remind you the day before/);
  assert.doesNotMatch(to("late@example.com")[0].text, /remind you/);
});

test("past a day's worth of custom requests, one alert says to look in the admin instead of one for each", async () => {
  for (let i = 0; i < REQUEST_ALERTS + 3; i++)
    await notifyRequest(env, {
      id: `REQ-MANY${i}`,
      status: "new",
      name: "Lee",
      email: `lee${i}@example.com`,
      phone: "0198765432",
      wantedDate: "2027-01-20",
      servings: "30",
      flavour: "Chocolate",
      design: "Two tiers",
      budget: "RM500",
      createdAt: "2026-12-01T00:00:00Z",
      orderId: null,
    });
  const alerts = telegrams();
  assert.equal(alerts.length, REQUEST_ALERTS + 1);
  assert.match(alerts.at(-1) ?? "", /A lot of custom cake requests today/);
});

test("what a customer typed stays on its line in a plain-text email", () => {
  const { text } = renderEmail({
    siteUrl: "https://staging.example",
    subject: "Hello",
    preheader: "",
    heading: "Hello\nPaid in full",
    blocks: [{ kind: "facts", rows: [{ label: "Name", value: "Mia\nTotal: RM0" }] }],
  });
  assert.match(text, /^Hello Paid in full$/m);
  assert.match(text, /^Name: Mia Total: RM0$/m);
});

test("Marina's phone links open WhatsApp in international format, however the customer typed the number", async () => {
  await notifyRequest(env, {
    id: "REQ-PHONE1",
    status: "new",
    name: "Lee Mei Ling",
    email: "mei@example.com",
    phone: "019-876 5432",
    wantedDate: "2027-01-20",
    servings: "30",
    flavour: "Chocolate",
    design: "Two tiers",
    budget: "RM500",
    createdAt: "2026-12-01T00:00:00Z",
    orderId: null,
  });
  const [request] = to("marina@example.com");
  assert.ok(request.html.includes('href="https://wa.me/60198765432"'));
});

/** An unpaid custom quote. @param {string} created @param {number} days @param {string} [email] */
async function quoted(created, days, email = "mei@example.com") {
  const id = `BIC-Q${String(++seq).padStart(5, "0")}`;
  const createdAt = new Date(created);
  await insertOrderIfRoom(
    d1,
    {
      id,
      accessKey: "KEY",
      kind: "custom",
      name: "Lee Mei Ling",
      email,
      phone: "+60198765432",
      note: "",
      pickupDate: "2027-01-20",
      pickupSlot: "14-16",
      cakes: 1,
      totalSen: 48000,
      holdUntil: new Date(createdAt.getTime() + days * 24 * 60 * 60 * 1000).toISOString(),
      requestId: null,
      lines: [
        {
          slug: "custom",
          name: "Two-tier chocolate",
          size: "custom",
          sizeLabel: "Custom",
          qty: 1,
          message: "",
          unitPriceSen: 48000,
        },
      ],
    },
    Number.MAX_SAFE_INTEGER,
    createdAt,
    "marina@example.com",
  );
  await setPayment(d1, id, `pur_${id}`, `https://gate.chip-in.asia/p/${id}/`);
  return id;
}

test("an unpaid quote gets one reminder a day before it expires, with the pay link", async () => {
  // Quoted at 11am MYT on the 5th, payable for three days.
  const id = await quoted("2026-12-05T03:00:00Z", 3);
  await runSchedules(env, new Date("2026-12-07T02:50:00Z"));
  assert.equal(sent.length, 0, "not before the last day");
  await runSchedules(env, new Date("2026-12-07T03:00:00Z"));
  await runSchedules(env, new Date("2026-12-07T03:10:00Z"));
  const [reminder] = to("mei@example.com");
  assert.equal(to("mei@example.com").length, 1);
  assert.equal(reminder.subject, "Your cake quote expires Tuesday 8 December, 11am");
  assert.ok(reminder.text.includes(`Pay RM480: https://gate.chip-in.asia/p/${id}/`));
});

test("a one-day quote is reminded halfway, outside the night, and never in its last half hour", async () => {
  // Quoted at 11am MYT; halfway is 11pm, so the reminder waits for 9am, still 2 hours before it expires.
  await quoted("2026-12-05T03:00:00Z", 1);
  await runSchedules(env, new Date("2026-12-05T15:00:00Z"));
  await runSchedules(env, new Date("2026-12-05T22:00:00Z"));
  assert.equal(sent.length, 0, "quiet between 9pm and 9am MYT");
  await runSchedules(env, new Date("2026-12-06T01:00:00Z"));
  assert.equal(to("mei@example.com").length, 1);

  await quoted("2026-12-05T03:00:00Z", 1, "late@example.com");
  await runSchedules(env, new Date("2026-12-06T02:40:00Z"));
  assert.equal(to("late@example.com").length, 0, "too close to expiry");
});

test("paid, expired and menu checkouts get no quote reminder", async () => {
  const paid = await quoted("2026-12-05T03:00:00Z", 1, "paid@example.com");
  await moveOrder(d1, paid, ["pending_payment"], "paid", "payment", new Date("2026-12-05T04:00:00Z"));
  const expired = await quoted("2026-12-05T03:00:00Z", 1, "expired@example.com");
  await moveOrder(d1, expired, ["pending_payment"], "expired", "system", new Date("2026-12-05T04:00:00Z"));
  await paidOrder({ status: "pending_payment", email: "checkout@example.com" });
  await runSchedules(env, new Date("2026-12-06T01:00:00Z"));
  assert.deepEqual(
    sent.filter((m) => m.subject.includes("quote")).map((m) => m.to),
    [],
  );
});
