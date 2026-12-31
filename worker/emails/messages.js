// @ts-check
// Every message's words, as pure functions of the order and the shop settings. notify.js decides when they go out.

import { pointsText, worthSen } from "../../site/js/shop/points.js";
import { DRAWN } from "../domain/catalog.js";
import { isDate, longDate, shortDate } from "../domain/dates.js";
import { rm } from "../domain/money.js";
import { REFUND_TIMING } from "../domain/popup.js";
import { slotText } from "../domain/settings.js";
import { html, mailto, normalisePhone } from "../http.js";
import { cakeName } from "./digest.js";
import { FROM_MARINA, INSTAGRAM, moment, ONE_QUESTION, oneLine, renderEmail } from "./layout.js";
import { getsReminder } from "./schedule.js";

/** @typedef {Omit<import("../db/orders.js").Order, "events">} Order */
/** @typedef {import("../db/requests.js").CustomRequest} CustomRequest */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("./layout.js").Block} Block */
/** @typedef {import("./layout.js").Rendered} Rendered */
/** @typedef {import("./digest.js").DigestDay} DigestDay */
/** @typedef {{ siteUrl: string, settings: Settings }} Context */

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
      // A custom cake has no drawing, and another cake's beside it would look like a mistake.
      art: DRAWN.includes(line.slug) ? { room: /** @type {const} */ ("butter"), cake: line.slug } : undefined,
    })),
    off:
      prices && order.discountSen
        ? { label: `${pointsText(order.pointsSpent)} used`, amount: `−${rm(order.discountSen)}` }
        : undefined,
    total: prices ? rm(order.totalSen) : undefined,
  };
}

/** @param {Context} ctx @param {Order} order @returns {Block} */
const viewOrder = (ctx, order) => ({ kind: "button", label: "View your order", href: orderLink(ctx, order) });

// ---- Customer emails ----

/** The cake they ordered, drawn. @param {Order} order */
const art = (order) => ({ room: /** @type {const} */ ("butter"), cake: order.items[0]?.slug ?? "" });

/** "cake is" or "cakes are". @param {Order} order */
const cakesAre = (order) => (order.cakes > 1 ? "cakes are" : "cake is");

const CARRY_TIP = "Carry the box flat, ideally on the car floor, and keep it cool on the way home.";

/** @param {Order} order @param {Context} ctx @returns {Rendered} */
export function orderConfirmed(order, ctx) {
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Booked: ${longDate(order.pickupDate)}, ${slotText(ctx.settings, order)} (${order.id})`,
    preheader: `Collect from ${where(ctx.settings, true).value}.`,
    art: art(order),
    heading: `Your ${cakesAre(order)} booked, ${order.name}.`,
    lede: `We've got your payment, and your slot is held. The baking's on us now.${getsReminder(order) ? " We'll remind you the day before." : ""}`,
    blocks: [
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
      ...(order.pointsEarn
        ? [
            {
              kind: /** @type {const} */ ("note"),
              text: `You'll earn ${pointsText(order.pointsEarn)} when you collect, worth ${rm(worthSen(order.pointsEarn))} off a later cake.`,
            },
          ]
        : []),
      viewOrder(ctx, order),
    ],
  });
}

/** @param {Order} order @param {Context} ctx @returns {Rendered} */
export function orderReady(order, ctx) {
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Your ${cakesAre(order)} ready to collect (${order.id})`,
    preheader: `See you ${longDate(order.pickupDate)}, ${slotText(ctx.settings, order)}.`,
    art: art(order),
    heading: `Your ${cakesAre(order)} ready, ${order.name}.`,
    lede: "All that's missing is you.",
    blocks: [
      {
        kind: "facts",
        rows: [when(ctx.settings, order), where(ctx.settings, true), { label: "Order", value: order.id }],
      },
      items(order, { prices: false }),
      { kind: "note", text: CARRY_TIP },
      viewOrder(ctx, order),
    ],
  });
}

/** @param {Order} order @param {Context} ctx @returns {Rendered} */
export function orderCancelled(order, ctx) {
  // An unpaid order says so, rather than leave them wondering about a refund. Money that arrives later is Marina's
  // to refund, and orderRefunded tells them when she has.
  const next = order.paidAt
    ? "We'll be in touch about your refund."
    : "No payment was taken, so there's nothing you need to do.";
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Cancelled: your order for ${longDate(order.pickupDate)} (${order.id})`,
    preheader: next,
    heading: `Your order is cancelled, ${order.name}.`,
    lede: `It was for ${longDate(order.pickupDate)}. ${next}`,
    blocks: [
      items(order, { prices: true }),
      viewOrder(ctx, order),
      { kind: "text", text: "Not what you expected? Reply to this email and we'll sort it out." },
    ],
  });
}

/**
 * Marina has refunded a cancelled order in CHIP. It names no amount: a late cancellation gets part of the total back,
 * and the shop doesn't know how much when the refund was made in the CHIP portal.
 * @param {Order} order @param {Context} ctx @returns {Rendered}
 */
export function orderRefunded(order, ctx) {
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Your refund is on its way (${order.id})`,
    preheader: REFUND_TIMING,
    heading: `Your refund is on its way, ${order.name}.`,
    lede: `We've sent it to the card or account you paid with. ${REFUND_TIMING}`,
    blocks: [
      {
        kind: "facts",
        rows: [
          { label: "Order", value: order.id },
          { label: "Was for", value: longDate(order.pickupDate) },
        ],
      },
      { kind: "text", text: "Not there after 14 days? Reply to this email and we'll chase it." },
    ],
  });
}

/** Marina moved the order to another day or time, or changed a plaque. @param {Order} order @param {Context} ctx @returns {Rendered} */
export function orderChanged(order, ctx) {
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Changed: collect ${longDate(order.pickupDate)}, ${slotText(ctx.settings, order)} (${order.id})`,
    preheader: "Here's your order as it stands now.",
    heading: `Your order has changed, ${order.name}.`,
    lede: "Here's how it stands now. Something not right? Reply to this email.",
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
export function collectionReminder(order, ctx) {
  const slot = slotText(ctx.settings, order);
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Tomorrow, ${slot}: collect your cake${order.cakes > 1 ? "s" : ""}`,
    preheader: `${longDate(order.pickupDate)}, ${slot}, at ${where(ctx.settings, true).value}.`,
    art: art(order),
    heading: `See you tomorrow, ${order.name}.`,
    lede: "Clear some space in the fridge.",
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
      { kind: "note", text: CARRY_TIP },
      viewOrder(ctx, order),
      { kind: "text", text: "Can't make it? Reply to this email and we'll see what we can do." },
    ],
  });
}

/** @param {Order} order @param {string} siteUrl @returns {Rendered} */
export function thankYou(order, siteUrl) {
  return renderEmail({
    siteUrl,
    fromName: FROM_MARINA,
    subject: "How was the cake?",
    preheader: ONE_QUESTION,
    art: art(order),
    heading: `Thanks for ordering, ${order.name}.`,
    lede: "We hope there were no leftovers.",
    blocks: [
      { kind: "note", text: `${ONE_QUESTION} Just reply to this email.` },
      ...(order.pointsEarn
        ? /** @type {Block[]} */ ([
            {
              kind: "text",
              text: `You earned ${pointsText(order.pointsEarn)}, worth ${rm(worthSen(order.pointsEarn))} off your next cake. Sign in with this email to use them.`,
            },
            { kind: "link", label: "See my points", href: `${siteUrl}/account` },
          ])
        : []),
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
    // Nobody has checked this address belongs to whoever wrote the request, so nothing they typed is repeated here.
    heading: "We've got your request.",
    lede: "Marina will reply with a quote and a payment link, usually within two days.",
    blocks: [
      ...(isDate(request.wantedDate)
        ? [{ kind: /** @type {const} */ ("facts"), rows: [{ label: "Date", value: longDate(request.wantedDate) }] }]
        : []),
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
    lede: `Pay to make ${longDate(order.pickupDate)} yours. We'll send the collection address then.`,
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
      { kind: "text", text: "Want to change something first? Reply to this email." },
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
    lede: `We're holding ${longDate(order.pickupDate)} for you until ${payBy}. After that, the payment link stops working and the date goes back on the calendar.`,
    blocks: [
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

/**
 * An order whose checkout ran out gave its points back. Paid after that, it takes them again, spent elsewhere or not.
 * @param {number} short
 */
const shortOfPoints = (short) =>
  `It was paid after its checkout ran out, and ${pointsText(short)} it used had been spent or lost by then. That is ${rm(worthSen(short))} off they no longer had points for. The next points they earn make it up.`;

/** @param {Order} order @param {Context} ctx @param {boolean} late @param {number} [short]  See notifyPaid. @returns {Rendered} */
export function newOrderForMarina(order, ctx, late, short = 0) {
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
      ...(short ? [/** @type {Block} */ ({ kind: "note", text: shortOfPoints(short) })] : []),
      {
        kind: "facts",
        rows: [
          when(ctx.settings, order),
          { label: "Order", value: order.id },
          { label: "Email", value: order.email, href: mailto(order.email) },
          { label: "Phone", value: order.phone, href: phoneLink(order.phone) },
          ...(order.note ? [{ label: "Note", value: order.note }] : []),
        ],
      },
      items(order, { prices: true }),
      { kind: "button", label: "Open in admin", href: `${ctx.siteUrl}/admin/orders/${order.id}` },
    ],
  });
}

/** Where Marina refunds a cancelled order: a pass on its pop-up's page. @param {Order} order @param {Context} ctx */
const refundLink = (order, ctx) =>
  `${ctx.siteUrl}/admin/${order.popupId ? `popups/${order.popupId}#refunds` : `orders/${order.id}`}`;

/**
 * A customer paid for an order that was already cancelled, or for a pass that was cancelled or whose pop-up is over.
 * @param {Order} order @param {Context} ctx @returns {Rendered}
 */
export function paidAfterCancelForMarina(order, ctx) {
  const pass = order.kind === "popup";
  return renderEmail({
    siteUrl: ctx.siteUrl,
    subject: `Payment received for cancelled ${pass ? "pass" : "order"} ${order.id} · ${rm(order.totalSen)}`,
    preheader: pass
      ? "The customer paid too late for the pass. Refund them."
      : "The customer paid after the order was cancelled. Refund them or reinstate the cake.",
    heading: `${order.name} paid for a cancelled ${pass ? "pass" : "order"}`,
    blocks: [
      {
        kind: "note",
        text: pass
          ? "The payment came too late for this pass, so it's cancelled. Refund it in the admin."
          : "This order was cancelled, but the payment went through. Refund it in the admin, or contact the customer to bake it after all.",
      },
      {
        kind: "facts",
        rows: [
          pass ? { label: "Pop-up on", value: longDate(order.pickupDate) } : when(ctx.settings, order),
          { label: "Order", value: order.id },
          { label: "Email", value: order.email, href: mailto(order.email) },
          { label: "Phone", value: order.phone, href: phoneLink(order.phone) },
        ],
      },
      items(order, { prices: true }),
      { kind: "button", label: "Open in admin", href: refundLink(order, ctx) },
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
          { label: "Email", value: request.email, href: mailto(request.email) },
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
 * @param {WaitlistNews | null} [waitlist]  How the waitlist is going, when there is one.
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
            ...(waitlist.next ? [{ kind: /** @type {const} */ ("text"), text: inviteLine(waitlist) }] : []),
            { kind: /** @type {const} */ ("button"), label: "Open the waitlist", href: `${siteUrl}/admin/waitlist` },
          ]
        : []),
      { kind: "button", label: "Open orders", href: `${siteUrl}/admin` },
    ],
  });
}

// ---- Telegram, in its HTML mode. ----

/**
 * One line of a message. Every value is escaped and kept to the line, so what a customer typed can't add lines that
 * look like the shop's own.
 * @param {TemplateStringsArray} strings @param {import("../http.js").Interp[]} values
 */
const line = (strings, ...values) => html(strings, ...values.map((v) => (typeof v === "string" ? oneLine(v) : v)));

/** @param {Order} order @param {Context} ctx @param {boolean} late @param {number} [short]  See notifyPaid. */
export function newOrderTelegram(order, ctx, late, short = 0) {
  return [
    line`<b>New order ${order.id}</b> · ${rm(order.totalSen)}`,
    line`${longDate(order.pickupDate)}, ${slotText(ctx.settings, order)}`,
    ...order.items.map((l) => line`${l.qty} × ${cakeName(l)}${l.message ? line` · plaque: “${l.message}”` : ""}`),
    line`${order.name} · ${order.phone}`,
    order.note ? line`Note: ${order.note}` : null,
    late
      ? line`<b>Paid after the checkout hold expired, so ${longDate(order.pickupDate)} may now be over capacity.</b>`
      : null,
    short ? line`${shortOfPoints(short)}` : null,
    line`${ctx.siteUrl}/admin/orders/${order.id}`,
  ]
    .filter((line) => line !== null)
    .join("\n");
}

/** @param {Order} order @param {Context} ctx */
export function paidAfterCancelTelegram(order, ctx) {
  return [
    line`⚠️ <b>Paid after cancellation: ${order.id}</b> · ${rm(order.totalSen)}`,
    line`${order.name} · ${order.phone}`,
    order.kind === "popup"
      ? line`The payment came too late for this pass, so it's cancelled. Refund it here:`
      : line`Refund it here, or contact them to bake it after all:`,
    line`${refundLink(order, ctx)}`,
  ].join("\n");
}

/** @param {CustomRequest} request @param {string} siteUrl */
export function newRequestTelegram(request, siteUrl) {
  return [
    line`<b>Custom cake request ${request.id}</b>`,
    ...requestFacts(request).map((f) => line`${f.label}: ${f.value}`),
    line`${request.name} · ${request.email} · ${request.phone}`,
    line`${siteUrl}/admin/requests/${request.id}`,
  ].join("\n");
}

/** In place of an alert for each, once a day has had more requests than anyone could read. @param {string} siteUrl */
export const manyRequestsTelegram = (siteUrl) =>
  [
    line`⚠️ <b>A lot of custom cake requests today</b>`,
    line`More than usual have come in, so the rest won't each get a message. They are all in the admin.`,
    line`${siteUrl}/admin/requests`,
  ].join("\n");

/**
 * How the waitlist is going, and who to invite for the slices nobody has spoken for, when there is anyone.
 * @typedef {import("../db/waitlist.js").WaitlistDigest & { next?: { slices: number, people: number, until: string } | null }} WaitlistNews
 */

/** What to do about the waitlist this morning, for both digests. @param {WaitlistNews} w */
const inviteLine = ({ next }) =>
  next
    ? `${count(next.slices, "slice")} not spoken for yet. Invite the next ${next.people === 1 ? "person" : `${next.people} people`} before everyone can order, ${moment(next.until)}.`
    : "";

/** The waitlist in a sentence, for both digests. @param {WaitlistNews} w */
const waitlistLine = (w) =>
  [
    `${w.total} ${w.total === 1 ? "person" : "people"}${w.lastDay ? ` (+${w.lastDay} since yesterday)` : ""}${w.open ? "" : ", now closed"}`,
    w.invited ? `${w.invited} invited` : "",
    w.invited ? `${w.bought} pre-ordered` : "",
  ]
    .filter(Boolean)
    .join(" · ");

/** The most characters Telegram takes in one message. */
const TELEGRAM_MAX = 4096;
/** A customer's note in a digest too long for Telegram, in characters. */
const SHORT_NOTE = 80;

/** @param {string} note */
const shortNote = (note) => {
  // By character rather than code unit, so an emoji is never cut in half.
  const chars = [...note];
  return chars.length > SHORT_NOTE ? `${chars.slice(0, SHORT_NOTE).join("").trimEnd()}…` : note;
};

/**
 * The digest for Telegram, which refuses a message that is too long. A busy day's notes are shortened to fit, and past
 * that it stops at the end of a line, where no tag is open. The email always has everything.
 * @param {DigestDay[]} days  Today, then tomorrow.
 * @param {string} siteUrl
 * @param {WaitlistNews | null} [waitlist]
 */
export function morningDigestTelegram(days, siteUrl, waitlist = null) {
  const full = digestText(days, siteUrl, waitlist);
  if (full.length <= TELEGRAM_MAX) return full;
  const noted = days.map((d) => ({ ...d, notes: d.notes.map((n) => ({ ...n, note: shortNote(n.note) })) }));
  const short = digestText(noted, siteUrl, waitlist);
  if (short.length <= TELEGRAM_MAX) return short;
  const end = `\n\n<i>Today's email has the rest.</i>\n${siteUrl}/admin`;
  return `${short.slice(0, short.lastIndexOf("\n", TELEGRAM_MAX - end.length)).trimEnd()}${end}`;
}

/** @param {DigestDay[]} days @param {string} siteUrl @param {WaitlistNews | null} waitlist */
function digestText(days, siteUrl, waitlist) {
  const labels = ["Today", "Tomorrow"];
  const sections = days.map((day, i) => {
    const lines = [line`<b>${dayTitle(day, labels[i] ?? longDate(day.date))}</b>`];
    if (day.orders === 0) return [...lines, line`Nothing to collect.`].join("\n");
    lines.push(...day.bake.map((b) => line`${b.qty} × ${b.cake}`));
    if (day.plaques.length) lines.push(line`<i>Plaques</i>`, ...day.plaques.map((p) => line`- ${plaqueLine(p)}`));
    lines.push(
      line`<i>Slots</i>`,
      ...day.slots.map(
        (s) => line`${s.label}: ${s.orders ? `${count(s.orders, "order")}, ${count(s.cakes, "cake")}` : "none"}`,
      ),
    );
    if (day.notes.length)
      lines.push(line`<i>Notes</i>`, ...day.notes.map((n) => line`${n.orderId}, ${n.name}: ${n.note}`));
    return lines.join("\n");
  });
  const wl = waitlist
    ? [
        line`<b>${waitlist.title} waitlist</b>\n${[waitlistLine(waitlist), inviteLine(waitlist)].filter(Boolean).join("\n")}\n${siteUrl}/admin/waitlist`,
      ]
    : [];
  return [line`<b>Good morning. Here's the bake.</b>`, ...sections, ...wl, line`${siteUrl}/admin`].join("\n\n");
}

/**
 * Customer emails Marina hears about when they fail, so she can tell the customer herself.
 * @typedef {"confirmation" | "quote" | "ready" | "cancelled" | "refunded" | "thank_you" | "changed"} WatchedEmail
 */

/**
 * Problems Marina has to act on. Never a customer's details: the order id is enough to find them in the admin.
 * @typedef {{ kind: "chip_unreachable" }
 *   | { kind: "email_failed", orderId: string, what: WatchedEmail }
 *   | { kind: "site_error", section: string } | { kind: "admin_crash", section: string } | { kind: "cron_failed" }} OpsAlert
 */

/** What the customer missed, and what Marina does about it. @type {Record<WatchedEmail, string>} */
const MISSED = {
  confirmation: "The customer didn't get their order confirmation. Please let them know their order is booked.",
  quote: "The customer didn't get their quote and payment link. Please send it to them yourself.",
  ready: "The customer didn't get the email saying their cake is ready. Please let them know.",
  cancelled: "The customer didn't get the email saying their order is cancelled. Please let them know.",
  refunded: "The customer didn't get the email saying their refund is on its way. Please let them know.",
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
      line`⚠️ <b>CHIP isn't answering</b>`,
      line`Payment checks are failing, so checkout may not work. If this keeps happening, pause orders in Settings.`,
      line`${siteUrl}/admin/settings`,
    ].join("\n");
  if (alert.kind === "email_failed")
    return [
      line`⚠️ <b>Email not sent: ${alert.orderId}</b>`,
      line`${MISSED[alert.what]}`,
      line`${siteUrl}/admin/orders/${alert.orderId}`,
    ].join("\n");
  if (alert.kind === "cron_failed")
    return [
      line`⚠️ <b>A scheduled job failed</b>`,
      line`Payment checks, expiring unpaid checkouts, the morning digest or collection reminders may not have run. The logs have the details.`,
    ].join("\n");
  if (alert.kind === "admin_crash")
    return [
      line`⚠️ <b>A screen in the admin hit an error</b>`,
      line`If it looks stuck, reload the page. The logs have the details.`,
      line`${siteUrl}${alert.section}`,
    ].join("\n");
  return [
    line`⚠️ <b>Something went wrong on the site</b>`,
    line`A visitor to ${alert.section} saw an error page. The logs have the details.`,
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
