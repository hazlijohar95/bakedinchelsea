// @ts-check
// GET /order/:id?k=: where the customer follows their order. The address shows only once it is paid.

import { icon } from "../../site/js/icons.js";
import { pointsText } from "../../site/js/shop/points.js";
import { longDate, shortMoment } from "../domain/dates.js";
import { rm } from "../domain/money.js";
import { CONFIRMED, STATUSES } from "../domain/order.js";
import { slotText } from "../domain/settings.js";
import { html, raw } from "../http.js";
import { scene } from "./scene.js";

/** @typedef {import("../db/orders.js").Order} Order */
/** @typedef {import("../domain/order.js").Status} Status */
/** @typedef {import("../domain/settings.js").Settings} Settings */

/** @type {Status[]} */
export const TRACK = ["paid", "baking", "ready", "collected"];
/** @type {import("../../site/js/icons.js").IconName[]} */
const TRACK_ICONS = ["check", "cake", "bag", "slice"];

/**
 * What the customer can do about payment, decided once so the page has no tangle of status checks.
 * @param {Order} order @param {Date} now
 * @returns {"track" | "pay" | "lapsed" | "closed"}
 */
export function orderStage(order, now) {
  if (CONFIRMED.includes(order.status)) return "track";
  if (order.status === "expired") return "lapsed";
  if (order.status === "pending_payment") {
    const live = order.paymentUrl && order.holdUntil && Date.parse(order.holdUntil) > now.getTime();
    return live ? "pay" : "lapsed";
  }
  return "closed";
}

/** @param {Order} order @param {Settings} settings @param {Date} now */
export function orderPage(order, settings, now) {
  const stage = orderStage(order, now);
  const slot = slotText(settings, order);
  const reached = TRACK.indexOf(order.status);
  return html`<article class="order" data-order-id="${order.id}" data-order-date="${order.pickupDate}" data-order-status="${order.status}" data-order-stage="${stage}" data-order-summary="${order.items.map((i) => `${i.qty} × ${i.name}`).join(", ")}">
  ${
    stage === "track"
      ? html`${scene({ room: "butter", cake: order.items[0]?.slug ?? "", title: headline(order, stage), line: order.id })}
  <ol class="tracker" aria-label="Order progress">
    ${TRACK.map(
      (s, i) =>
        html`<li class="tracker__step ${i < reached ? "is-past" : ""}" ${i === reached ? raw('aria-current="step"') : ""}><span class="tracker__icon">${raw(icon(TRACK_ICONS[i]))}</span><span>${s === "ready" ? "Ready" : STATUSES[s].label}${i < reached ? html`<span class="visually-hidden">, done</span>` : ""}</span></li>`,
    )}
  </ol>`
      : html`<header class="order__head"><p class="label">${order.id}</p><h1 class="h1">${headline(order, stage).join(" ")}</h1></header>`
  }
  ${
    stage === "pay"
      ? html`<div class="notice notice--action"><p>Your collection date is held until ${shortMoment(order.holdUntil)}. Complete payment to confirm your order.</p><a class="btn btn--ink" href="${order.paymentUrl}">Complete payment</a></div>`
      : ""
  }
  ${stage === "lapsed" ? html`<div class="notice"><p><strong>This checkout expired.</strong> No payment was taken. ${order.kind === "custom" ? html`<a href="/contact/">Contact us</a> for a new payment link.` : html`<a href="/checkout">Order again</a> with a new collection date.`}</p></div>` : ""}
  ${stage === "closed" ? html`<div class="notice"><p>This order is ${STATUSES[order.status].label.toLowerCase()}. For help, <a href="/contact/">contact us</a>.</p></div>` : ""}

  <div class="order__grid">
    <section aria-labelledby="collect-title">
      <h2 class="h3" id="collect-title">Collection</h2>
      <dl class="rows">
        ${fact("calendar", "Date", longDate(order.pickupDate))}
        ${fact("clock", "Time", slot)}
        ${fact("pin", "Where", stage === "track" ? settings.pickupAddress || html`${settings.pickupArea}. See your confirmation email for the full address.` : html`${settings.pickupArea}. The full address is sent after payment.`)}
        ${fact("serves", "Name", order.name)}
      </dl>
    </section>

    <section aria-labelledby="items-title">
      <h2 class="h3" id="items-title">Items</h2>
      <ul class="lines-brief">
        ${order.items.map(
          (item) => html`<li>
          <span>${item.qty} × ${item.name}${item.size === "custom" ? "" : html` <span class="muted">${item.sizeLabel}</span>`}${item.message ? html`<span class="lines-brief__more">Plaque: “${item.message}”</span>` : ""}</span>
          <span>${rm(item.unitPriceSen * item.qty)}</span>
        </li>`,
        )}
      </ul>
      ${order.discountSen ? html`<p class="points-off"><span>${pointsText(order.pointsSpent)} redeemed</span><span>−${rm(order.discountSen)}</span></p>` : ""}
      <p class="total"><span>Total</span><span>${rm(order.totalSen)}</span></p>
      ${order.pointsEarn && stage === "track" ? html`<p class="muted small">${order.status === "collected" ? "You earned" : "You’ll earn"} ${pointsText(order.pointsEarn)}${order.status === "collected" ? "" : " when you collect"}. <a href="/account">View points</a></p>` : ""}
    </section>
  </div>
</article>`;
}

/**
 * @param {import("../../site/js/icons.js").IconName} name @param {string} term
 * @param {string | import("../http.js").Html} detail
 */
const fact = (name, term, detail) =>
  html`<div class="row"><dt>${raw(icon(name))}<span class="visually-hidden">${term}</span></dt><dd>${detail}</dd></div>`;

/** The page's title, a line at a time. @param {Order} order @param {ReturnType<typeof orderStage>} stage */
function headline(order, stage) {
  if (stage === "pay") return ["Payment pending"];
  if (stage === "lapsed") return ["Checkout expired"];
  if (stage === "closed") return [STATUSES[order.status].label];
  if (order.status === "ready") return ["Ready for", "collection"];
  if (order.status === "collected") return ["Order", "collected"];
  return ["Order", "confirmed"];
}
