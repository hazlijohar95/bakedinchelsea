// @ts-check
// GET /order/:id?k=: where the customer follows their order. The address shows only once it is paid.

import { mascot, motifs, stages } from "../../site/js/illustrations.js";
import { rm } from "../domain/money.js";
import { CONFIRMED, STATUSES } from "../domain/order.js";
import { html, raw } from "../http.js";
import { longDate } from "../notify.js";

/** @typedef {import("../db.js").Order} Order */
/** @typedef {import("../domain/order.js").Status} Status */
/** @typedef {import("../domain/settings.js").Settings} Settings */

/** @type {Status[]} */
export const TRACK = ["paid", "baking", "ready", "collected"];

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
  const slot = settings.slots.find((s) => s.id === order.pickupSlot)?.label ?? order.pickupSlot;
  const reached = TRACK.indexOf(order.status);
  return html`<article class="order" data-order-id="${order.id}" data-order-date="${order.pickupDate}" data-order-status="${order.status}" data-order-stage="${stage}" data-order-summary="${order.items.map((i) => `${i.qty} × ${i.name}`).join(", ")}">
  <header class="order__head ${stage === "track" ? "order__head--hero" : ""}">
    ${stage === "track" ? html`<div class="order__mascot" aria-hidden="true">${raw(mascot({ pose: order.status === "paid" ? "cheer" : "wave" }))}</div>` : ""}
    <div>
      ${order.status === "paid" ? html`<div class="order__sprinkles" aria-hidden="true">${raw(motifs.sprinkles())}</div>` : ""}
      <p class="label">Order ${order.id}</p>
      <h1 class="shop-title shop-title--sm">${headline(order, stage)}</h1>
    </div>
  </header>

  ${
    stage === "track"
      ? html`<ol class="tracker" aria-label="Order progress">
    ${TRACK.map(
      (s, i) =>
        html`<li class="tracker__step ${i <= reached ? "is-done" : ""} ${i < reached ? "is-past" : ""}" ${i === reached ? raw('aria-current="step"') : ""}><span class="tracker__art" aria-hidden="true">${raw(stages[/** @type {keyof typeof stages} */ (s)]())}</span><span>${STATUSES[s].label}${i < reached ? html`<span class="tracker__tick" aria-hidden="true"> ✓</span><span class="visually-hidden">, done</span>` : ""}</span></li>`,
    )}
  </ol>`
      : ""
  }
  ${
    stage === "pay"
      ? html`<div class="notice notice--action"><p>Your collection day is held until ${holdTime(order.holdUntil)}. Complete payment to confirm it.</p><a class="btn btn--ink" href="${order.paymentUrl}">Complete payment</a></div>`
      : ""
  }
  ${stage === "lapsed" ? html`<div class="notice"><p><strong>This checkout expired.</strong> No payment was taken. ${order.kind === "custom" ? html`<a href="/contact/">Get in touch</a> and Marina can send a new payment link.` : html`You can <a href="/shop">order again</a> and choose a new day.`}</p></div>` : ""}
  ${stage === "closed" ? html`<div class="notice"><p>This order is ${STATUSES[order.status].label.toLowerCase()}. If that’s unexpected, please <a href="/contact/">get in touch</a>.</p></div>` : ""}

  <div class="order__grid">
    <section class="order__card" aria-labelledby="collect-title">
      <h2 class="order__subtitle" id="collect-title">Collection</h2>
      <dl class="facts">
        <div><dt>Day</dt><dd>${longDate(order.pickupDate)}</dd></div>
        <div><dt>Time</dt><dd>${slot}</dd></div>
        <div><dt>Where</dt><dd>${stage === "track" ? settings.pickupAddress || html`${settings.pickupArea}. The full address is in your confirmation email.` : html`${settings.pickupArea}. We send the exact address once you’ve paid.`}</dd></div>
        <div><dt>Name</dt><dd>${order.name}</dd></div>
      </dl>
    </section>

    <section class="order__card" aria-labelledby="items-title">
      <h2 class="order__subtitle" id="items-title">Your cakes</h2>
      <ul class="order__items">
        ${order.items.map(
          (item) => html`<li>
          <span class="order__item-name">${item.qty} × ${item.name}${item.size === "custom" ? "" : html` <span class="muted">${item.sizeLabel}</span>`}</span>
          <span class="order__item-price">${rm(item.unitPriceSen * item.qty)}</span>
          ${item.message ? html`<span class="order__plaque">Plaque: “${item.message}”</span>` : ""}
        </li>`,
        )}
      </ul>
      <p class="order__total"><span>Total</span><span>${rm(order.totalSen)}</span></p>
    </section>
  </div>
</article>`;
}

/** @param {Order} order @param {ReturnType<typeof orderStage>} stage */
function headline(order, stage) {
  if (stage === "pay") return "Almost there";
  if (stage === "lapsed") return "Checkout expired";
  if (stage === "closed") return STATUSES[order.status].label;
  if (order.status === "ready") return "Ready to collect";
  if (order.status === "collected") return "Enjoy your cake";
  return "Thank you, it’s booked";
}

const time = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});

/** @param {string | null} iso */
const holdTime = (iso) => (iso ? time.format(new Date(iso)) : "");
