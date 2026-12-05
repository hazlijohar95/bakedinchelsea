// Renders every email and Telegram message with fixture data, for checking in a browser and in mail clients.
// Usage: node tools/email-preview.mjs [out-dir]   (default: $TMPDIR/bakedinchelsea-emails)
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { buildDigest } from "../worker/emails/digest.js";
import * as m from "../worker/emails/messages.js";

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
      size: "6in",
      sizeLabel: '6"',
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

const emails = {
  "order-confirmed": m.orderConfirmed(order, ctx),
  "collection-reminder": m.collectionReminder(order, ctx),
  "ready-to-collect": m.orderReady(order, ctx),
  "thank-you": m.thankYou(order, ctx.siteUrl),
  cancelled: m.orderCancelled(order, ctx),
  "custom-request-received": m.requestReceived(request, ctx.siteUrl),
  quote: m.quote(quoted, ctx),
  "quote-reminder": m.quoteReminder(quoted, ctx),
  "marina-new-order": m.newOrderForMarina(order, ctx, false),
  "marina-new-order-late": m.newOrderForMarina(order, ctx, true),
  "marina-custom-request": m.newRequestForMarina(request, ctx.siteUrl),
  "marina-morning-digest": m.morningDigest(digestDays, ctx.siteUrl),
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
