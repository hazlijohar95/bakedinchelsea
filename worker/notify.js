// @ts-check
// Emails to customers and Marina, and Telegram alerts to Marina. A failed notification is logged, never fatal to the order.

import { rm } from "./domain/money.js";
import { STATUSES } from "./domain/order.js";
import { escapeHtml } from "./http.js";

/** @typedef {import("./env.js").Env} Env */
/** @typedef {import("./db.js").Order} Order */
/** @typedef {import("./db.js").CustomRequest} CustomRequest */
/** @typedef {import("./domain/settings.js").Settings} Settings */
/** @typedef {{ to: string, subject: string, html: string, text: string }} Mail */

/** @param {Env} env */
export const adminEmails = (env) =>
  env.ADMIN_EMAILS.split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

/** @param {Env} env @param {Mail} mail */
export async function sendEmail(env, mail) {
  if (env.DEV === "1") {
    console.log(`\n[email] to ${mail.to}: ${mail.subject}\n${mail.text}\n`);
    return;
  }
  await env.EMAIL.send({
    from: { email: env.MAIL_FROM, name: "Baked in Chelsea" },
    to: mail.to,
    subject: mail.subject,
    replyTo: env.REPLY_TO || undefined,
    html: mail.html,
    text: mail.text,
  });
}

/** @param {Env} env @param {string} text  Telegram HTML: escape anything a customer typed. */
async function telegram(env, text) {
  if (env.DEV === "1" || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    console.log(`\n[telegram] ${text}\n`);
    return;
  }
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  if (!response.ok) throw new Error(`Telegram ${response.status}: ${await response.text()}`);
}

/** Run every send; log failures instead of throwing. @param {Promise<unknown>[]} sends */
async function settle(sends) {
  for (const result of await Promise.allSettled(sends)) {
    if (result.status === "rejected") console.error("notification failed", result.reason);
  }
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
/** "Saturday 12 December". @param {string} date */
export const longDate = (date) => dateFormat.format(new Date(`${date}T00:00:00Z`));

/** @param {Settings} settings @param {string} slotId */
const slotLabel = (settings, slotId) => settings.slots.find((s) => s.id === slotId)?.label ?? slotId;

/** @param {Order} order */
const itemLines = (order) =>
  order.items.map(
    (i) =>
      `${i.qty} × ${i.name}${i.size === "custom" ? "" : ` (${i.sizeLabel})`}${i.message ? ` · plaque: “${i.message}”` : ""}`,
  );

/** @param {Env} env @param {Order} order */
const orderLink = (env, order) => `${env.SITE_URL}/order/${order.id}?k=${order.accessKey}`;

/**
 * Plain, warm email layout. `paragraphs` are trusted HTML built here from escaped values.
 * @param {string} heading @param {string[]} paragraphs @param {{ href: string, label: string }} [button]
 */
function layout(heading, paragraphs, button) {
  return `<!doctype html><html><body style="margin:0;background:#faf7f0;font-family:Helvetica,Arial,sans-serif;color:#1a1714">
<div style="max-width:520px;margin:0 auto;padding:32px 24px">
<p style="font-family:Georgia,serif;font-size:15px;letter-spacing:.04em;margin:0 0 24px">Baked in Chelsea</p>
<h1 style="font-family:Georgia,serif;font-weight:400;font-size:28px;line-height:1.2;margin:0 0 16px">${heading}</h1>
${paragraphs.map((p) => `<p style="font-size:16px;line-height:1.6;margin:0 0 14px">${p}</p>`).join("\n")}
${button ? `<p style="margin:24px 0"><a href="${escapeHtml(button.href)}" style="display:inline-block;background:#1a1714;color:#faf7f0;text-decoration:none;padding:14px 22px;border-radius:999px;font-size:16px">${escapeHtml(button.label)}</a></p>` : ""}
<p style="font-size:13px;color:#5e564d;margin:32px 0 0">Baked in Chelsea · Kuala Lumpur · <a href="https://www.instagram.com/bakedinchelsea" style="color:#5e564d">@bakedinchelsea</a></p>
</div></body></html>`;
}

/** @param {Order} order @param {Settings} settings */
function orderSummary(order, settings) {
  return [
    `<strong>Order ${escapeHtml(order.id)}</strong>`,
    itemLines(order).map(escapeHtml).join("<br>"),
    `Total ${rm(order.totalSen)}`,
    `Collection: ${escapeHtml(longDate(order.pickupDate))}, ${escapeHtml(slotLabel(settings, order.pickupSlot))}`,
  ];
}

/**
 * Payment confirmed. `late` means it arrived after the hold lapsed, so the day may now be over capacity.
 * @param {Env} env @param {Order} order @param {Settings} settings @param {boolean} late
 */
export async function notifyPaid(env, order, settings, late) {
  const address = settings.pickupAddress || settings.pickupArea;
  const customer = {
    to: order.email,
    subject: `Order ${order.id} confirmed: ${longDate(order.pickupDate)}`,
    html: layout(
      `Thank you, ${escapeHtml(order.name.split(" ")[0])}. Your cake is booked.`,
      [...orderSummary(order, settings), `Collect from: ${escapeHtml(address)}`, "We'll email you when it's ready."],
      { href: orderLink(env, order), label: "View your order" },
    ),
    text: [
      `Thank you, ${order.name}. Your order ${order.id} is confirmed.`,
      ...itemLines(order),
      `Total ${rm(order.totalSen)}`,
      `Collection: ${longDate(order.pickupDate)}, ${slotLabel(settings, order.pickupSlot)}`,
      `Collect from: ${address}`,
      orderLink(env, order),
    ].join("\n"),
  };
  const alert = [
    `🎂 <b>New order ${escapeHtml(order.id)}</b> · ${rm(order.totalSen)}`,
    `${escapeHtml(longDate(order.pickupDate))}, ${escapeHtml(slotLabel(settings, order.pickupSlot))}`,
    ...itemLines(order).map(escapeHtml),
    `${escapeHtml(order.name)} · ${escapeHtml(order.phone)}`,
    order.note ? `Note: ${escapeHtml(order.note)}` : "",
    late ? "⚠️ Paid after the checkout hold expired. Check this day's capacity." : "",
    `${env.SITE_URL}/admin/orders/${order.id}`,
  ]
    .filter(Boolean)
    .join("\n");
  await settle([
    sendEmail(env, customer),
    telegram(env, alert),
    ...adminEmails(env).map((to) =>
      sendEmail(env, {
        to,
        subject: `New order ${order.id} · ${rm(order.totalSen)} · ${longDate(order.pickupDate)}`,
        html: layout(
          `New order from ${escapeHtml(order.name)}`,
          [
            ...orderSummary(order, settings),
            `${escapeHtml(order.email)} · ${escapeHtml(order.phone)}`,
            order.note ? `Note: ${escapeHtml(order.note)}` : "",
            late ? "<strong>Paid after the checkout hold expired. Check this day's capacity.</strong>" : "",
          ].filter(Boolean),
          { href: `${env.SITE_URL}/admin/orders/${order.id}`, label: "Open in admin" },
        ),
        text: alert.replace(/<[^>]+>/g, ""),
      }),
    ),
  ]);
}

/** Tell the customer when Marina moves their order to a status they care about. @param {Env} env @param {Order} order @param {Settings} settings */
export async function notifyStatus(env, order, settings) {
  /** @type {Partial<Record<import("./domain/order.js").Status, { subject: string, heading: string, body: string }>>} */
  const messages = {
    ready: {
      subject: `Your cake is ready: order ${order.id}`,
      heading: "Your cake is ready to collect.",
      body: `See you ${escapeHtml(longDate(order.pickupDate))}, ${escapeHtml(slotLabel(settings, order.pickupSlot))}, at ${escapeHtml(settings.pickupAddress || settings.pickupArea)}.`,
    },
    cancelled: {
      subject: `Order ${order.id} cancelled`,
      heading: "Your order has been cancelled.",
      body: "If you've paid, we'll be in touch about your refund. Reply to this email with any questions.",
    },
  };
  const m = messages[order.status];
  if (!m) return;
  await settle([
    sendEmail(env, {
      to: order.email,
      subject: m.subject,
      html: layout(m.heading, [m.body, ...orderSummary(order, settings)], {
        href: orderLink(env, order),
        label: "View your order",
      }),
      text: `${m.heading}\n${m.body.replace(/&[a-z#0-9]+;/g, "")}\nOrder ${order.id}: ${STATUSES[order.status].label}\n${orderLink(env, order)}`,
    }),
  ]);
}

/** A custom-cake request arrived. @param {Env} env @param {CustomRequest} request */
export async function notifyRequest(env, request) {
  const lines = [
    `When: ${request.wantedDate}`,
    `Servings: ${request.servings}`,
    `Flavour: ${request.flavour}`,
    `Design: ${request.design}`,
    `Budget: ${request.budget}`,
    `${request.name} · ${request.email} · ${request.phone}`,
  ];
  await settle([
    telegram(
      env,
      [
        `✨ <b>Custom cake request ${escapeHtml(request.id)}</b>`,
        ...lines.map(escapeHtml),
        `${env.SITE_URL}/admin/requests/${request.id}`,
      ].join("\n"),
    ),
    ...adminEmails(env).map((to) =>
      sendEmail(env, {
        to,
        subject: `Custom cake request from ${request.name}`,
        html: layout(`Custom request from ${escapeHtml(request.name)}`, lines.map(escapeHtml), {
          href: `${env.SITE_URL}/admin/requests/${request.id}`,
          label: "Quote in admin",
        }),
        text: lines.join("\n"),
      }),
    ),
    sendEmail(env, {
      to: request.email,
      subject: "We've got your cake request",
      html: layout(`Thank you, ${escapeHtml(request.name.split(" ")[0])}.`, [
        "Marina will look at your request and reply with a quote and a payment link, usually within two days.",
        ...lines.slice(0, 5).map(escapeHtml),
      ]),
      text: `Thank you, ${request.name}. Marina will reply with a quote and a payment link, usually within two days.\n${lines.slice(0, 5).join("\n")}`,
    }),
  ]);
}

/** Marina quoted a custom cake; send the customer the payment link. @param {Env} env @param {Order} order @param {Settings} settings */
export async function notifyQuote(env, order, settings) {
  const due = order.holdUntil ? longDate(order.holdUntil.slice(0, 10)) : "";
  await settle([
    sendEmail(env, {
      to: order.email,
      subject: `Your cake quote: ${rm(order.totalSen)}`,
      html: layout(
        `Here's your quote, ${escapeHtml(order.name.split(" ")[0])}.`,
        [...orderSummary(order, settings), due ? `Pay by ${escapeHtml(due)} to confirm your date.` : ""].filter(
          Boolean,
        ),
        { href: order.paymentUrl ?? orderLink(env, order), label: `Pay ${rm(order.totalSen)}` },
      ),
      text: `Your quote for order ${order.id}: ${rm(order.totalSen)}\n${itemLines(order).join("\n")}\nCollection: ${longDate(order.pickupDate)}, ${slotLabel(settings, order.pickupSlot)}\nPay here: ${order.paymentUrl ?? orderLink(env, order)}`,
    }),
  ]);
}
