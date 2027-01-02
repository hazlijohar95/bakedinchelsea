// Renders every email and Telegram message with fixture data, for checking in a browser and in mail clients.
// Usage: node tools/email-preview.mjs [out-dir]   (default: $TMPDIR/bakedinchelsea-emails)
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { signInCode } from "../worker/emails/account.js";
import { buildDigest } from "../worker/emails/digest.js";
import * as m from "../worker/emails/messages.js";
import * as pp from "../worker/emails/popups.js";
import * as pl from "../worker/emails/priority.js";
import * as wl from "../worker/emails/waitlist.js";

const out = resolve(process.argv[2] ?? join(tmpdir(), "bakedinchelsea-emails"));
mkdirSync(out, { recursive: true });

const settings = { ...DEFAULT_SETTINGS, pickupAddress: "[Pickup address from the admin settings]" };
const ctx = { siteUrl: "https://bakedinchelsea.com", settings };

const order = {
  id: "BIC-7KQ2MX",
  accessKey: "PREVIEWKEY",
  kind: "menu",
  status: "paid",
  name: "Aisha Rahman",
  email: "aisha@example.com",
  phone: "+60123456789",
  note: "Please write the plaque in pink if possible!",
  pickupDate: "2026-12-12",
  pickupSlot: "11-13",
  cakes: 3,
  totalSen: 68400,
  holdUntil: null,
  paymentId: "pur_preview",
  paymentUrl: null,
  requestId: null,
  paidAt: "2026-12-05T06:12:00.000Z",
  createdAt: "2026-12-05T06:02:00.000Z",
  updatedAt: "2026-12-05T06:12:00.000Z",
  items: [
    {
      slug: "black-forest",
      name: "Black Forest",
      size: "9in",
      sizeLabel: '9"',
      qty: 1,
      message: "Happy 30th, Sara!",
      unitPriceSen: 18800,
    },
    {
      slug: "mango-cream",
      name: "Mango & Cream",
      size: "8in",
      sizeLabel: '8"',
      qty: 2,
      message: "",
      unitPriceSen: 24800,
    },
  ],
};

const quoted = {
  ...order,
  id: "BIC-Q9TB4R",
  kind: "custom",
  status: "pending_payment",
  name: "Lee Mei Ling",
  email: "mei@example.com",
  note: "",
  pickupDate: "2027-01-20",
  pickupSlot: "14-16",
  cakes: 1,
  totalSen: 48000,
  holdUntil: "2026-12-08T07:45:00.000Z",
  paymentUrl: "https://gate.chip-in.asia/p/preview/",
  paidAt: null,
  items: [
    {
      slug: "custom",
      name: "Two-tier chocolate with fresh berries",
      size: "custom",
      sizeLabel: "Custom",
      qty: 1,
      message: "",
      unitPriceSen: 48000,
    },
  ],
};

const request = {
  id: "REQ-ABC234",
  status: "new",
  name: "Lee Mei Ling",
  email: "mei@example.com",
  phone: "+60198765432",
  wantedDate: "2027-01-20",
  servings: "30",
  flavour: "Chocolate, not too sweet",
  design: "Two tiers, white with fresh berries on top",
  budget: "Around RM500",
  createdAt: "2026-12-04T09:00:00.000Z",
  orderId: null,
};

const tomorrow = [
  {
    ...order,
    id: "BIC-3HW8PN",
    pickupDate: "2026-12-13",
    name: "Daniel Tan",
    note: "",
    cakes: 1,
    items: [order.items[0]],
  },
  {
    ...order,
    id: "BIC-M2D6RK",
    pickupDate: "2026-12-13",
    pickupSlot: "16-18",
    name: "Nurul Huda",
    note: "",
    cakes: 1,
    items: [
      { ...order.items[0], slug: "triple-chocolate", name: "Triple Chocolate", message: "Selamat Hari Jadi Ibu" },
    ],
  },
];
const digestDays = buildDigest(
  [
    order,
    {
      ...order,
      id: "BIC-8FJ3TA",
      pickupSlot: "14-16",
      name: "Hannah Lim",
      note: "",
      cakes: 1,
      items: [{ ...order.items[1], qty: 1 }],
    },
    ...tomorrow,
  ],
  settings,
  ["2026-12-12", "2026-12-13"],
);

const waitlist = {
  id: "waitlist-01",
  title: "Pop-up №2",
  opensAt: "2026-12-25T00:00:00+08:00",
  closesAt: "2027-01-07T23:59:00+08:00",
  popupId: "popup-02",
  flavours: [],
  createdAt: "2026-12-19T00:00:00+08:00",
  updatedAt: "2026-12-19T00:00:00+08:00",
};
const signup = {
  id: "00000000-0000-4000-8000-000000000000",
  waitlistId: "waitlist-01",
  accessKey: "PREVIEWKEY",
  code: "7KQ2MX",
  name: "Aisha Rahman",
  email: "aisha@example.com",
  popupId: "popup-02",
};
const popup = {
  id: "popup-02",
  status: /** @type {const} */ ("published"),
  title: "Pop-up №2",
  venue: "[Venue from the admin]",
  area: "Kuala Lumpur",
  mapsQuery: "",
  startsAt: "2027-01-17T11:00:00+08:00",
  endsAt: "2027-01-17T14:00:00+08:00",
  notes: [],
  partners: [],
  cover: "",
  priceSen: 3000,
  perPersonMax: 4,
  walkinReserve: 0,
  listReserve: 0,
  opensAt: "2027-01-12T20:00:00+08:00",
  cutoffAt: null,
  earlyHours: 48,
  windowMinutes: /** @type {const} */ (0),
  windowCapacity: 0,
  flavours: [{ slug: "black-forest", name: "Black Forest", stock: 10 }],
  publishedAt: "2027-01-08T09:00:00+08:00",
  cancelledAt: null,
  changedAt: null,
  listOpen: false,
  revision: 0,
  createdAt: "2027-01-08T08:00:00+08:00",
  updatedAt: "2027-01-08T08:00:00+08:00",
};
const pass = {
  id: "POP-7KQ2MX",
  accessKey: "PREVIEWKEY",
  popupId: "popup-02",
  status: /** @type {const} */ ("paid"),
  name: "Lee Mei Ling",
  email: "mei@example.com",
  phone: "+60198765432",
  windowId: "",
  totalSen: 9000,
  lines: [
    { slug: "black-forest", name: "Black Forest", qty: 2, unitPriceSen: 3000 },
    { slug: "mango-cream", name: "Mango & Cream", qty: 1, unitPriceSen: 3000 },
  ],
};
const inviteDay = new Date("2027-01-10T09:00:00+08:00");

const emails = {
  "order-confirmed": m.orderConfirmed(order, ctx),
  "collection-reminder": m.collectionReminder(order, ctx),
  "ready-to-collect": m.orderReady(order, ctx),
  "thank-you": m.thankYou(order, ctx.siteUrl),
  changed: m.orderChanged(order, ctx),
  "cancelled-paid": m.orderCancelled(order, ctx),
  "cancelled-unpaid": m.orderCancelled({ ...order, paidAt: null }, ctx),
  refunded: m.orderRefunded(order, ctx),
  "custom-request-received": m.requestReceived(request, ctx.siteUrl),
  quote: m.quote(quoted, ctx),
  "quote-reminder": m.quoteReminder(quoted, ctx),
  "marina-new-order": m.newOrderForMarina(order, ctx, false),
  "marina-new-order-late": m.newOrderForMarina(order, ctx, true),
  "marina-custom-request": m.newRequestForMarina(request, ctx.siteUrl),
  "marina-morning-digest": m.morningDigest(digestDays, ctx.siteUrl),
  "marina-morning-digest-waitlist": m.morningDigest(digestDays, ctx.siteUrl, {
    title: "Pop-up №2",
    open: true,
    total: 412,
    lastDay: 38,
    invited: 40,
    bought: 9,
  }),
  "account-code": signInCode("042993", ctx.siteUrl),
  "waitlist-joined": wl.joined(signup, waitlist, ctx.siteUrl, "042993"),
  "waitlist-joined-later": wl.joined(signup, waitlist, ctx.siteUrl, null),
  "waitlist-invitation": wl.invitation(signup, popup, { total: 640, invited: 120 }, ctx.siteUrl, inviteDay),
  "waitlist-invitation-automatic": wl.invitation(
    signup,
    popup,
    { total: 640, invited: 120 },
    ctx.siteUrl,
    inviteDay,
    "",
    "2027-01-11T22:00:00+08:00",
  ),
  "waitlist-everyone-at-once": wl.release(
    { ...signup, hears: false, invited: false, placeId: null },
    popup,
    {
      cakes: [
        { name: "Black Forest", photo: "08_november17_studio", art: "", detail: "5 slices" },
        { name: "The Vamp", photo: "the-vamp_studio", art: "", detail: "5 slices" },
      ],
      each: 5,
      slices: 10,
      people: 640,
    },
    ctx.siteUrl,
  ),
  "waitlist-slices-opened": wl.slicesOpened(signup, popup, "2027-01-11T22:00:00+08:00", ctx.siteUrl),
  "waitlist-turn-ending": wl.turnEnding(signup, popup, "2027-01-11T22:00:00+08:00", ctx.siteUrl),
  "waitlist-last-call": wl.lastCall(signup, popup, 6, ctx.siteUrl),
  "waitlist-not-this-time": wl.notThisTime(
    { ...signup, hears: false },
    waitlist,
    popup,
    false,
    ctx.siteUrl,
    new Date("2027-01-08T09:00:00+08:00"),
  ),
  "waitlist-popup-cancelled": wl.invitationOff(popup, ctx.siteUrl),
  "priority-turn-now": pl.yourTurnNow(signup, popup, { slices: 100, until: "2027-01-12T20:00:00+08:00" }, ctx.siteUrl),
  "priority-choose-first": pl.chooseFirst(
    signup,
    popup,
    { held: true, until: "2027-01-10T22:00:00+08:00" },
    ctx.siteUrl,
  ),
  "priority-choose-first-again": pl.chooseFirst(
    signup,
    popup,
    { held: true, until: "2027-01-10T22:00:00+08:00", again: true },
    ctx.siteUrl,
  ),
  "priority-choose-first-few": pl.chooseFirst(
    signup,
    popup,
    { held: false, until: "2027-01-10T22:00:00+08:00" },
    ctx.siteUrl,
  ),
  "priority-last-call": pl.lastTurn(signup, popup, 10, ctx.siteUrl),
  "priority-popup-cancelled": pl.turnOff(popup, ctx.siteUrl),
  "popup-pass": pp.passConfirmed(popup, pass, ctx.siteUrl),
  "popup-reminder": pp.passReminder(popup, pass, ctx.siteUrl),
  "popup-changed": pp.popupChanged(popup, pass, ctx.siteUrl),
  "popup-cancelled": pp.popupCancelled(popup, pass, ctx.siteUrl),
  "popup-pass-cancelled": pp.passCancelled(popup, pass, ctx.siteUrl),
  "popup-thank-you": pp.passThanks(popup, pass, ctx.siteUrl),
};
const telegrams = {
  "telegram-new-order": m.newOrderTelegram(order, ctx, false),
  "telegram-custom-request": m.newRequestTelegram(request, ctx.siteUrl),
  "telegram-morning-digest": m.morningDigestTelegram(digestDays, ctx.siteUrl),
};

for (const [name, email] of Object.entries(emails)) {
  writeFileSync(join(out, `${name}.html`), email.html);
  writeFileSync(join(out, `${name}.txt`), `Subject: ${email.subject}\n\n${email.text}\n`);
}
for (const [name, text] of Object.entries(telegrams)) writeFileSync(join(out, `${name}.txt`), `${text}\n`);

const link = (/** @type {string} */ href) => `<a href="${href}">${href}</a>`;
writeFileSync(
  join(out, "index.html"),
  `<!doctype html><meta charset="utf-8"><title>Email preview</title><body style="font:16px system-ui;margin:40px">
<h1>Baked in Chelsea emails</h1><ul>${Object.entries(emails)
    .map(([name, e]) => `<li>${link(`${name}.html`)} · ${link(`${name}.txt`)}<br><small>${e.subject}</small></li>`)
    .join("")}</ul><h2>Telegram</h2><ul>${Object.keys(telegrams)
    .map((name) => `<li>${link(`${name}.txt`)}</li>`)
    .join("")}</ul>`,
);
console.log(out);
