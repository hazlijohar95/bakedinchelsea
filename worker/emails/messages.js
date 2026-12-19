// @ts-check
// Every message's words, as pure functions of the order and the shop settings. notify.js decides when they go out.

import { isDate } from "../domain/calendar.js";
import { rm } from "../domain/money.js";
import { slotText } from "../domain/settings.js";
import { html, normalisePhone } from "../http.js";
import { cakeName } from "./digest.js";
import { INSTAGRAM, renderEmail } from "./layout.js";
import { getsReminder } from "./schedule.js";

/** @typedef {Omit<import("../db.js").Order, "events">} Order */
/** @typedef {import("../db.js").CustomRequest} CustomRequest */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("./layout.js").Block} Block */
/** @typedef {import("./layout.js").Rendered} Rendered */
/** @typedef {import("./digest.js").DigestDay} DigestDay */
/** @typedef {{ siteUrl: string, settings: Settings }} Context */

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const shortDateFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const momentFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});

/** "Saturday 12 December". @param {string} date */
export const longDate = (date) => dateFormat.format(new Date(`${date}T00:00:00Z`));
/** "Sat 12 Dec". @param {string} date */
const shortDate = (date) => shortDateFormat.format(new Date(`${date}T00:00:00Z`));
/** "Tuesday 8 December, 3:45 pm" in Malaysia time. @param {string} iso */
const moment = (iso) =>
  momentFormat
    .format(new Date(iso))
    .replace(" at ", ", ")
    .replace(/ ([ap]m)$/, "\u00a0$1");

/** @param {Context} ctx @param {Order} order */
const orderLink = (ctx, order) => `${ctx.siteUrl}/order/${order.id}?k=${order.accessKey}`;
/** "1 cake", "3 cakes". @param {number} n @param {string} noun */
const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Where to collect. Unpaid orders only see the area; the address goes out once paid. @param {Settings} settings @param {boolean} paid @returns {import("./layout.js").Fact} */
function where(settings, paid) {
  const address = paid ? settings.pickupAddress : "";
  if (!address) return { label: "Where", value: settings.pickupArea };
  return {
    label: "Where",
    value: address,
    href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`,
  };
}

/** @param {Settings} settings @param {Order} order */
const when = (settings, order) => ({
  label: "Collect",
  value: `${longDate(order.pickupDate)}, ${slotText(settings, order)}`,
});

/** @param {Order} order @param {{ prices: boolean }} options @returns {Block} */
function items(order, { prices }) {
  return {
    kind: "items",
    items: order.items.map((line) => ({
      title: `${line.qty} × ${cakeName(line)}`,
      detail: line.message ? `Chocolate plaque: “${line.message}”` : undefined,
      amount: prices ? rm(line.unitPriceSen * line.qty) : undefined,
    })),
    total: prices ? rm(order.totalSen) : undefined,
  };
}

/** @param {Context} ctx @param {Order} order @returns {Block} */
const viewOrder = (ctx, order) => ({ kind: "button", label: "View your order", href: orderLink(ctx, order) });

// ---- Customer emails ----

/** @param {Order} order @param {Context} ctx @returns {Rendered} */
export function orderConfirmed(order, ctx) {
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Booked: ${longDate(order.pickupDate)}, ${slotText(ctx.settings, order)} (${order.id})`,
    preheader: `Collect from ${where(ctx.settings, true).value}.`,
    heading: `Your cake is booked, ${order.name}.`,
    blocks: [
      { kind: "text", text: "We've got your payment, and your slot is held." },
      {
        kind: "facts",
        rows: [
          when(ctx.settings, order),
          where(ctx.settings, true),
          { label: "Order", value: order.id },
          ...(order.note ? [{ label: "Your note", value: order.note }] : []),
        ],
      },
      items(order, { prices: true }),
      ...(getsReminder(order)
        ? [/** @type {Block} */ ({ kind: "text", text: "We'll remind you the day before." })]
        : []),
      viewOrder(ctx, order),
    ],
  });
}

/** @param {Order} order @param {Context} ctx @returns {Rendered} */
export function orderReady(order, ctx) {
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Your cake is ready to collect (${order.id})`,
    preheader: `See you ${longDate(order.pickupDate)}, ${slotText(ctx.settings, order)}.`,
    heading: `Your cake is ready, ${order.name}.`,
    blocks: [
      {
        kind: "facts",
        rows: [when(ctx.settings, order), where(ctx.settings, true), { label: "Order", value: order.id }],
      },
      items(order, { prices: false }),
      viewOrder(ctx, order),
    ],
  });
}

/** @param {Order} order @param {Context} ctx @returns {Rendered} */
export function orderCancelled(order, ctx) {
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Cancelled: your order for ${longDate(order.pickupDate)} (${order.id})`,
    preheader: "If you've paid, we'll be in touch about your refund.",
    heading: `Your order for ${longDate(order.pickupDate)} is cancelled.`,
    blocks: [
      { kind: "text", text: "If you've paid, we'll be in touch about your refund." },
      items(order, { prices: true }),
      viewOrder(ctx, order),
    ],
  });
}

/** Marina moved the order to another day or time, or changed a plaque. @param {Order} order @param {Context} ctx @returns {Rendered} */
export function orderChanged(order, ctx) {
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Changed: collect ${longDate(order.pickupDate)}, ${slotText(ctx.settings, order)} (${order.id})`,
    preheader: `Here's your order as it stands now.`,
    heading: `Your order has changed, ${order.name}.`,
    blocks: [
      { kind: "text", text: "Here's your order as it stands now." },
      {
        kind: "facts",
        rows: [when(ctx.settings, order), where(ctx.settings, true), { label: "Order", value: order.id }],
      },
      items(order, { prices: false }),
      { kind: "text", text: "Something not right? Reply to this email." },
      viewOrder(ctx, order),
    ],
  });
}

/** @param {Order} order @param {Context} ctx @returns {Rendered} */
export function collectionReminder(order, ctx) {
  const slot = slotText(ctx.settings, order);
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Tomorrow, ${slot}: collect your cake`,
    preheader: `${longDate(order.pickupDate)}, ${slot}, at ${where(ctx.settings, true).value}.`,
    heading: `See you tomorrow, ${order.name}.`,
    blocks: [
      {
        kind: "facts",
        rows: [
          { label: "Collect", value: `Tomorrow, ${longDate(order.pickupDate)}, ${slot}` },
          where(ctx.settings, true),
          { label: "Order", value: order.id },
        ],
      },
      items(order, { prices: false }),
      {
        kind: "text",
        text: "Can't make it? Reply to this email and we'll see what we can do.",
      },
      viewOrder(ctx, order),
    ],
  });
}

/** @param {Order} order @param {string} siteUrl @returns {Rendered} */
export function thankYou(order, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: "How was the cake?",
    preheader: "If you got a photo before the knife came out, we'd love to see it.",
    heading: `Thanks for ordering, ${order.name}.`,
    blocks: [
      { kind: "text", text: "We hope it went down well." },
      {
        kind: "text",
        text: "If you got a photo before the knife came out, tag @bakedinchelsea on Instagram. We'd love to see it.",
      },
      { kind: "button", label: "Tag @bakedinchelsea", href: INSTAGRAM },
    ],
  });
}

/** @param {string} value */
const wanted = (value) => (isDate(value) ? longDate(value) : value);

/** @param {CustomRequest} request @returns {import("./layout.js").Fact[]} */
const requestFacts = (request) => [
  { label: "Date", value: wanted(request.wantedDate) },
  { label: "Servings", value: request.servings },
  { label: "Flavour", value: request.flavour },
  { label: "Design", value: request.design },
  { label: "Budget", value: request.budget },
];

/** @param {CustomRequest} request @param {string} siteUrl @returns {Rendered} */
export function requestReceived(request, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: "We've got your cake request",
    preheader: "Marina will reply with a quote and a payment link.",
    heading: `We've got your request, ${request.name}.`,
    blocks: [
      { kind: "text", text: "Marina will reply with a quote and a payment link, usually within two days." },
      { kind: "facts", rows: requestFacts(request) },
      { kind: "text", text: "Your date isn't held until you've paid the quote." },
    ],
  });
}

/** @param {Order} order @param {Context} ctx @returns {Rendered} */
export function quote(order, ctx) {
  const pay = order.paymentUrl ?? orderLink(ctx, order);
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Your cake quote: ${rm(order.totalSen)} for ${longDate(order.pickupDate)}`,
    preheader: order.holdUntil
      ? `Pay by ${moment(order.holdUntil)} to book ${longDate(order.pickupDate)}.`
      : `Pay to book ${longDate(order.pickupDate)}.`,
    heading: `Here's your quote, ${order.name}.`,
    blocks: [
      items(order, { prices: true }),
      {
        kind: "facts",
        rows: [
          when(ctx.settings, order),
          where(ctx.settings, false),
          ...(order.holdUntil ? [{ label: "Pay by", value: moment(order.holdUntil) }] : []),
        ],
      },
      { kind: "button", label: `Pay ${rm(order.totalSen)}`, href: pay },
      { kind: "text", text: "The date is yours once you've paid. We'll send the collection address then." },
    ],
  });
}

/** @param {Order} order @param {Context} ctx @returns {Rendered} */
export function quoteReminder(order, ctx) {
  const payBy = order.holdUntil ? moment(order.holdUntil) : "";
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Your cake quote expires ${payBy}`,
    preheader: `Pay ${rm(order.totalSen)} to book ${longDate(order.pickupDate)}.`,
    heading: `Your quote is still open, ${order.name}.`,
    blocks: [
      {
        kind: "text",
        text: `We're holding ${longDate(order.pickupDate)} for you until ${payBy}. After that, the payment link stops working and the date goes back on the calendar.`,
      },
      items(order, { prices: true }),
      { kind: "facts", rows: [when(ctx.settings, order), { label: "Pay by", value: payBy }] },
      { kind: "button", label: `Pay ${rm(order.totalSen)}`, href: order.paymentUrl ?? orderLink(ctx, order) },
      {
        kind: "text",
        text: "Need more time, or want to change something? Reply to this email and we'll see what we can do.",
      },
    ],
  });
}

// ---- Emails to Marina ----

/** WhatsApp for a number we can make international, a plain call link otherwise. @param {string} phone */
const phoneLink = (phone) => {
  const international = normalisePhone(phone);
  return international ? `https://wa.me/${international.slice(1)}` : `tel:${phone.replace(/[^\d+]/g, "")}`;
};

/** @param {Order} order @param {Context} ctx @param {boolean} late @returns {Rendered} */
export function newOrderForMarina(order, ctx, late) {
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `New order ${order.id} · ${rm(order.totalSen)} · ${shortDate(order.pickupDate)}`,
    preheader: `${count(order.cakes, "cake")} for ${longDate(order.pickupDate)}, ${slotText(ctx.settings, order)}.`,
    heading: `New order from ${order.name}`,
    blocks: [
      ...(late
        ? [
            /** @type {Block} */ ({
              kind: "note",
              text: `Paid after the checkout hold expired, so ${longDate(order.pickupDate)} may now be over capacity.`,
            }),
          ]
        : []),
      {
        kind: "facts",
        rows: [
          when(ctx.settings, order),
          { label: "Order", value: order.id },
          { label: "Email", value: order.email, href: `mailto:${order.email}` },
          { label: "Phone", value: order.phone, href: phoneLink(order.phone) },
          ...(order.note ? [{ label: "Note", value: order.note }] : []),
        ],
      },
      items(order, { prices: true }),
      { kind: "button", label: "Open in admin", href: `${ctx.siteUrl}/admin/orders/${order.id}` },
    ],
  });
}

/** A customer paid for an order that was already cancelled. @param {Order} order @param {Context} ctx @returns {Rendered} */
export function paidAfterCancelForMarina(order, ctx) {
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Payment received for cancelled order ${order.id} · ${rm(order.totalSen)}`,
    preheader: "The customer paid after the order was cancelled. Refund them or reinstate the cake.",
    heading: `${order.name} paid for a cancelled order`,
    blocks: [
      {
        kind: "note",
        text: "This order was cancelled, but the payment went through. Refund it in the CHIP portal, or contact the customer to bake it after all.",
      },
      {
        kind: "facts",
        rows: [
          when(ctx.settings, order),
          { label: "Order", value: order.id },
          { label: "Email", value: order.email, href: `mailto:${order.email}` },
          { label: "Phone", value: order.phone, href: phoneLink(order.phone) },
        ],
      },
      items(order, { prices: true }),
      { kind: "button", label: "Open in admin", href: `${ctx.siteUrl}/admin/orders/${order.id}` },
    ],
  });
}

/** @param {CustomRequest} request @param {string} siteUrl @returns {Rendered} */
export function newRequestForMarina(request, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `Custom cake request from ${request.name}`,
    preheader: `${request.servings} servings, ${wanted(request.wantedDate)}.`,
    heading: `Custom request from ${request.name}`,
    blocks: [
      {
        kind: "facts",
        rows: [
          ...requestFacts(request),
          { label: "Email", value: request.email, href: `mailto:${request.email}` },
          { label: "Phone", value: request.phone, href: phoneLink(request.phone) },
        ],
      },
      { kind: "button", label: "Quote in admin", href: `${siteUrl}/admin/requests/${request.id}` },
    ],
  });
}

/** @param {DigestDay} day @param {string} when */
const dayTitle = (day, when) =>
  `${when}, ${longDate(day.date)}: ${count(day.cakes, "cake")}, ${count(day.orders, "order")}`;

/** @param {import("./digest.js").Plaque} p */
const plaqueLine = (p) => `“${p.message}”${p.qty > 1 ? ` ×${p.qty}` : ""} on ${p.cake} · ${p.orderId} · ${p.slot}`;

/**
 * @param {DigestDay[]} days  Today, then tomorrow.
 * @param {string} siteUrl
 * @param {import("../waitlist/store.js").WaitlistDigest | null} [waitlist]  How the waitlist is going, when there is one.
 * @returns {Rendered}
 */
export function morningDigest(days, siteUrl, waitlist = null) {
  const labels = ["Today", "Tomorrow"];
  /** @type {Block[]} */
  const blocks = days.flatMap((day, i) => {
    /** @type {Block[]} */
    const section = [{ kind: "section", text: dayTitle(day, labels[i] ?? longDate(day.date)) }];
    if (day.orders === 0) return [...section, { kind: "text", text: "Nothing to collect." }];
    section.push({ kind: "list", label: "Bake", items: day.bake.map((b) => `${b.qty} × ${b.cake}`) });
    if (day.plaques.length)
      section.push({ kind: "list", label: "Plaques to pipe", items: day.plaques.map(plaqueLine) });
    section.push({
      kind: "facts",
      label: "Collections",
      rows: day.slots.map((s) => ({
        label: s.label,
        value: s.orders ? `${count(s.orders, "order")}, ${count(s.cakes, "cake")}` : "None",
      })),
    });
    if (day.notes.length)
      section.push({ kind: "list", label: "Notes", items: day.notes.map((n) => `${n.orderId}, ${n.name}: ${n.note}`) });
    return section;
  });
  return renderEmail({
    siteUrl,
    subject: days.map((d, i) => `${labels[i]} ${count(d.cakes, "cake")}`).join(" · "),
    preheader: days[0]?.plaques.length
      ? `${count(days[0].plaques.length, "plaque")} to pipe today.`
      : "Here's the bake.",
    heading: "Good morning. Here's the bake.",
    blocks: [
      ...blocks,
      ...(waitlist
        ? [
            { kind: /** @type {const} */ ("section"), text: `${waitlist.title} waitlist` },
            { kind: /** @type {const} */ ("text"), text: waitlistLine(waitlist) },
            { kind: /** @type {const} */ ("button"), label: "Open the waitlist", href: `${siteUrl}/admin/waitlist` },
          ]
        : []),
      { kind: "button", label: "Open orders", href: `${siteUrl}/admin` },
    ],
  });
}

// ---- Telegram, in its HTML mode. The html tag escapes every value. ----

/** @param {Order} order @param {Context} ctx @param {boolean} late */
export function newOrderTelegram(order, ctx, late) {
  return [
    html`<b>New order ${order.id}</b> · ${rm(order.totalSen)}`,
    html`${longDate(order.pickupDate)}, ${slotText(ctx.settings, order)}`,
    ...order.items.map((l) => html`${l.qty} × ${cakeName(l)}${l.message ? html` · plaque: “${l.message}”` : ""}`),
    html`${order.name} · ${order.phone}`,
    order.note ? html`Note: ${order.note}` : null,
    late
      ? html`<b>Paid after the checkout hold expired, so ${longDate(order.pickupDate)} may now be over capacity.</b>`
      : null,
    html`${ctx.siteUrl}/admin/orders/${order.id}`,
  ]
    .filter((line) => line !== null)
    .join("\n");
}

/** @param {Order} order @param {Context} ctx */
export function paidAfterCancelTelegram(order, ctx) {
  return [
    html`⚠️ <b>Paid after cancellation: ${order.id}</b> · ${rm(order.totalSen)}`,
    html`${order.name} · ${order.phone}`,
    html`Refund in the CHIP portal, or contact them to bake it after all.`,
    html`${ctx.siteUrl}/admin/orders/${order.id}`,
  ].join("\n");
}

/** @param {CustomRequest} request @param {string} siteUrl */
export function newRequestTelegram(request, siteUrl) {
  return [
    html`<b>Custom cake request ${request.id}</b>`,
    ...requestFacts(request).map((f) => html`${f.label}: ${f.value}`),
    html`${request.name} · ${request.email} · ${request.phone}`,
    html`${siteUrl}/admin/requests/${request.id}`,
  ].join("\n");
}

/**
 * The waitlist in a sentence, for both digests.
 * @param {import("../waitlist/store.js").WaitlistDigest} w
 */
const waitlistLine = (w) =>
  [
    `${w.total} ${w.total === 1 ? "person" : "people"}${w.lastDay ? ` (+${w.lastDay} since yesterday)` : ""}${w.open ? "" : ", now closed"}`,
    w.invited ? `${w.invited} invited` : "",
    w.invited ? `${w.bought} pre-ordered` : "",
  ]
    .filter(Boolean)
    .join(" · ");

/**
 * @param {DigestDay[]} days  Today, then tomorrow.
 * @param {string} siteUrl
 * @param {import("../waitlist/store.js").WaitlistDigest | null} [waitlist]
 */
export function morningDigestTelegram(days, siteUrl, waitlist = null) {
  const labels = ["Today", "Tomorrow"];
  const sections = days.map((day, i) => {
    const lines = [html`<b>${dayTitle(day, labels[i] ?? longDate(day.date))}</b>`];
    if (day.orders === 0) return [...lines, html`Nothing to collect.`].join("\n");
    lines.push(...day.bake.map((b) => html`${b.qty} × ${b.cake}`));
    if (day.plaques.length) lines.push(html`<i>Plaques</i>`, ...day.plaques.map((p) => html`- ${plaqueLine(p)}`));
    lines.push(
      html`<i>Slots</i>`,
      ...day.slots.map(
        (s) => html`${s.label}: ${s.orders ? `${count(s.orders, "order")}, ${count(s.cakes, "cake")}` : "none"}`,
      ),
    );
    if (day.notes.length)
      lines.push(html`<i>Notes</i>`, ...day.notes.map((n) => html`${n.orderId}, ${n.name}: ${n.note}`));
    return lines.join("\n");
  });
  const wl = waitlist
    ? [html`<b>${waitlist.title} waitlist</b>\n${waitlistLine(waitlist)}\n${siteUrl}/admin/waitlist`]
    : [];
  return [html`<b>Good morning. Here's the bake.</b>`, ...sections, ...wl, html`${siteUrl}/admin`].join("\n\n");
}

/**
 * Customer emails Marina hears about when they fail, so she can tell the customer herself.
 * @typedef {"confirmation" | "quote" | "ready" | "cancelled" | "thank_you" | "changed"} WatchedEmail
 */

/**
 * Problems Marina has to act on. Never a customer's details: the order id is enough to find them in the admin.
 * @typedef {{ kind: "chip_unreachable" }
 *   | { kind: "email_failed", orderId: string, what: WatchedEmail }
 *   | { kind: "site_error", section: string } | { kind: "cron_failed" }} OpsAlert
 */

/** What the customer missed, and what Marina does about it. @type {Record<WatchedEmail, string>} */
const MISSED = {
  confirmation: "The customer didn't get their order confirmation. Please let them know their order is booked.",
  quote: "The customer didn't get their quote and payment link. Please send it to them yourself.",
  ready: "The customer didn't get the email saying their cake is ready. Please let them know.",
  cancelled: "The customer didn't get the email saying their order is cancelled. Please let them know.",
  thank_you: "The customer didn't get their thank-you email. Nothing else depends on it.",
  changed: "The customer didn't get the email with their order's new details. Please let them know.",
};

/** @param {string} what @returns {what is WatchedEmail} */
export const isWatchedEmail = (what) => Object.hasOwn(MISSED, what);

/** Every watched email, for error messages. */
export const WATCHED_EMAILS = Object.keys(MISSED);

/** @param {OpsAlert} alert @param {string} siteUrl */
export function opsAlertTelegram(alert, siteUrl) {
  if (alert.kind === "chip_unreachable")
    return [
      html`⚠️ <b>CHIP isn't answering</b>`,
      html`Payment checks are failing, so checkout may not work. If this keeps happening, pause orders in Settings.`,
      html`${siteUrl}/admin/settings`,
    ].join("\n");
  if (alert.kind === "email_failed")
    return [
      html`⚠️ <b>Email not sent: ${alert.orderId}</b>`,
      html`${MISSED[alert.what]}`,
      html`${siteUrl}/admin/orders/${alert.orderId}`,
    ].join("\n");
  if (alert.kind === "cron_failed")
    return [
      html`⚠️ <b>A scheduled job failed</b>`,
      html`Payment checks, expiring unpaid checkouts, the morning digest or collection reminders may not have run. The logs have the details.`,
    ].join("\n");
  return [
    html`⚠️ <b>Something went wrong on the site</b>`,
    html`A visitor to ${alert.section} saw an error page. The logs have the details.`,
  ].join("\n");
}

// ---- WhatsApp, written by Marina from her own phone ----

/**
 * The message a WhatsApp button starts with, so the chat doesn't open blank. Full names, as in every email: the first
 * word of a Malaysian Chinese name is the surname.
 * @param {Order} order @param {Settings} settings @param {string} today
 */
export function whatsappText(order, settings, today) {
  const slot = slotText(settings, order);
  const day = order.pickupDate === today ? "today" : longDate(order.pickupDate);
  const hello = `Hi ${order.name}, it's Marina from Baked in Chelsea.`;
  if (order.status === "ready")
    return `${hello} Your ${order.cakes > 1 ? "cakes are" : "cake is"} ready to collect ${day}, ${slot}, at ${settings.pickupAddress || settings.pickupArea}.`;
  if (order.status === "paid" || order.status === "baking")
    return `${hello} Your order ${order.id} is booked for ${day}, ${slot}.`;
  if (order.status === "pending_payment" && order.paymentUrl)
    return `${hello} Your order ${order.id} for ${day} isn't paid yet. You can pay here: ${order.paymentUrl}`;
  return `${hello} It's about your order ${order.id}.`;
}
