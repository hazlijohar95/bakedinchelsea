// @ts-check
// GET /checkout: one page in three steps. The box lives in the browser, so this is the frame that
// site/js/shop/checkout.js fills in. Collection days come inlined, so the calendar paints without waiting on
// /api/days; the script asks again only to retry or recheck.

import { icon } from "../../site/js/icons.js";
import { isTreat, pointsText, worthSen } from "../../site/js/shop/points.js";
import { monthName } from "../domain/dates.js";
import { rm } from "../domain/money.js";
import { theWaitlist } from "../domain/waitlist.js";
import { INSTAGRAM } from "../emails/layout.js";
import { html, raw } from "../http.js";
import { botCheckWidget } from "./layout.js";

/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {ReturnType<typeof import("../orders/availability.js").checkoutDays>} Days */

/** JSON that can sit inside a <script> element: nothing in it can close the element. @param {unknown} data */
const scriptJson = (data) => raw(JSON.stringify(data).replace(/</g, "\\u003c"));

const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/**
 * The collection days that earn double, said where the day is chosen.
 * @param {Settings} settings @param {import("../../site/js/shop/points.js").Birthday | null} birthday
 * @param {{ date: string }[]} bookable  A birthday month is only mentioned when one of these is in it.
 */
function doubleDaysHint({ points, pickupWeekdays }, birthday, bookable) {
  const days = points.on ? points.doubleDays.filter((d) => pickupWeekdays.includes(d)) : [];
  const when = days.length ? [`on ${new Intl.ListFormat("en-GB").format(days.map((d) => DAYS[d]))}`] : [];
  if (points.on && points.doubleBirthday && birthday && bookable.some((d) => isTreat(d.date, birthday)))
    when.push(`in ${monthName(birthday.month)}, your birthday month`);
  if (!when.length) return "";
  return html`<p class="step__hint"><strong>Double points</strong> when you collect ${when.join(", or ")}.</p>`;
}

/**
 * What Pay opens while cake orders are "opening soon" (docs/ordering-soon.md): said only here, once they've had the
 * whole shop to look round, with their box kept and a waitlist to join meanwhile.
 * @param {{ title: string } | null} waitlist  The waitlist, while it's open.
 */
const soonDialog = (waitlist) => html`<dialog class="soon" id="soon" aria-labelledby="soon-title">
    <img src="/assets/art/story/boxes.svg" width="260" height="200" alt="">
    <h2 class="h2" id="soon-title" tabindex="-1">Cake orders open soon</h2>
    <p>You haven’t been charged. Your cart and details are saved on this device.</p>
    ${
      waitlist
        ? html`<p>You can also join the waitlist for slices at ${waitlist.title}.</p>
    <a class="btn btn--ink" href="/waitlist#join">Join ${theWaitlist(waitlist.title)}</a>`
        : html`<p>The opening date will be announced on Instagram.</p>
    <a class="btn btn--ink" href="${INSTAGRAM}" target="_blank" rel="noopener">Follow @bakedinchelsea<span class="visually-hidden"> (opens in a new tab)</span></a>`
    }
    <form method="dialog"><button class="link-btn">Back to checkout</button></form>
  </dialog>`;

/**
 * @param {Settings} settings @param {Days} days @param {{ title: string } | null} waitlist
 * @param {{ turnstileSiteKey?: string, member?: { name: string, email: string, phone: string } | null,
 *   balance?: number, birthday?: import("../../site/js/shop/points.js").Birthday | null }} [options]
 *   `member`: the details of whoever is signed in, to fill the form in. `balance`: the points they can use.
 *   `birthday`: when theirs earns double.
 */
export function checkoutPage(
  settings,
  days,
  waitlist,
  { turnstileSiteKey = "", member = null, balance = 0, birthday = null } = {},
) {
  const { points } = settings;
  return html`<div class="checkout" id="checkout">
  <header class="checkout__head">
    <a class="icon-btn" href="/shop">${raw(icon("back"))}<span class="visually-hidden">Back to cakes</span></a>
    <h1 class="checkout__title">Checkout</h1>
  </header>
  <script type="application/json" id="days-data">${scriptJson(days)}</script>
  ${member ? html`<script type="application/json" id="member-data">${scriptJson(member)}</script>` : ""}
  ${points.on ? html`<script type="application/json" id="points-data">${scriptJson({ rules: points, balance, birthday })}</script>` : ""}

  <p class="muted" data-show="loading" hidden>Loading collection days…</p>
  <noscript><p class="notice">Checkout requires JavaScript. Enable it, or <a href="/contact/">contact us</a> to order.</p></noscript>

  <div class="empty" data-show="empty" hidden>
    <img src="/assets/art/story/boxes.svg" width="260" height="200" alt="">
    <h2 class="h2">Your cart is empty</h2>
    <p>Add a cake to your cart to continue.</p>
    <a class="btn btn--ink" href="/shop">Browse cakes</a>
  </div>

  <div class="empty" data-show="paused" hidden>
    <img src="/assets/art/story/boxes.svg" width="260" height="200" alt="">
    <h2 class="h2">Ordering is temporarily paused</h2>
    <p>Your cart is saved on this device. Try again later.</p>
    <a class="btn btn--ink" href="/contact/">Contact us</a>
  </div>

  <div class="empty" data-show="error" hidden>
    <h2 class="h2">Collection days failed to load</h2>
    <p>Check your connection and try again.</p>
    <button class="btn btn--ink" type="button" id="retry">Try again</button>
  </div>

  <form class="checkout__grid" id="checkout-form" data-show="ready" novalidate hidden>
    <button class="order-strip" type="button" id="order-strip">
      <span class="order-strip__thumbs" id="strip-thumbs" aria-hidden="true"></span>
      <span class="order-strip__text" id="strip-text"></span>
      <span class="link">Edit</span>
    </button>

    <div class="checkout__steps">
      <section class="step" aria-labelledby="step-day">
        <h2 class="h2" id="step-day">Collection date</h2>
        <p class="step__hint" id="day-hint"></p>
        ${doubleDaysHint(settings, birthday, days.days)}
        <div class="cal" id="cal"></div>
        <p class="visually-hidden" id="cal-status" role="status"></p>
        <fieldset class="slots" id="slots-group" disabled>
          <legend class="field__label">Time</legend>
          <div class="slots__list" id="slots"></div>
        </fieldset>
        <p class="step__error" id="day-error" role="alert"></p>
      </section>

      <section class="step" aria-labelledby="step-details">
        <h2 class="h2" id="step-details">Contact details</h2>
        <p class="saved" id="saved" hidden>${member ? html`Using your account details. <a class="link-btn" href="/account/details">Edit details</a>` : html`Using saved details. <button class="link-btn" type="button" id="forget">Clear saved details</button>`}</p>
        <div class="fields">
          <div class="field">
            <label class="field__label" for="name">Name</label>
            <input class="input" id="name" name="name" autocomplete="name" autocapitalize="words" enterkeyhint="next" required maxlength="100" aria-describedby="name-error">
            <p class="field__error" id="name-error" hidden></p>
          </div>
          <div class="field">
            <label class="field__label" for="email">Email</label>
            <input class="input" id="email" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" required maxlength="254" aria-describedby="email-error email-suggest">
            <p class="field__suggest" id="email-suggest" hidden></p>
            <p class="field__error" id="email-error" hidden></p>
          </div>
          <div class="field">
            <label class="field__label" for="phone">Phone</label>
            <input class="input" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" enterkeyhint="done" required maxlength="30" placeholder="012 345 6789" aria-describedby="phone-hint phone-error">
            <p class="field__hint" id="phone-hint">Used only for questions about your order.</p>
            <p class="field__error" id="phone-error" hidden></p>
          </div>
          <details class="acc note-fold field--wide" id="note-fold">
            <summary>Add order note</summary>
            <div class="field">
              <label class="visually-hidden" for="note">Order note</label>
              <textarea class="input" id="note" name="note" rows="3" maxlength="500" placeholder="Special instructions"></textarea>
            </div>
          </details>
        </div>
      </section>
    </div>

    <aside class="summary" aria-labelledby="step-pay">
      <div class="summary__head">
        <h2 class="h3" id="step-pay">Order summary</h2>
        <button class="link-btn" type="button" id="edit-box">Edit</button>
      </div>
      <ul class="lines-brief" id="summary-lines"></ul>
      <dl class="rows">
        <div class="row"><dt>${raw(icon("calendar"))}<span class="visually-hidden">Collection</span></dt><dd id="summary-when">Select a date</dd></div>
        <div class="row"><dt>${raw(icon("pin"))}<span class="visually-hidden">Where</span></dt><dd id="summary-where"></dd></div>
      </dl>
      ${
        points.on && balance > 0
          ? html`<div class="use-points">
        <label class="check"><input type="checkbox" id="use-points" aria-describedby="use-points-note"><span id="use-points-label">Redeem points</span></label>
        <p class="muted small" id="use-points-note">Balance: ${pointsText(balance)} (${rm(worthSen(balance))})</p>
      </div>
      <p class="points-off" id="points-off" hidden><span>Points</span><span id="points-off-amount"></span></p>`
          : ""
      }
      <p class="total"><span>Total</span><span id="summary-total"></span></p>
      ${points.on ? html`<p class="summary__fine"><span id="points-earn"></span>${member ? "" : html` <a href="/account?next=checkout">Sign in to use points</a>`}</p>` : ""}
      <p class="summary__fine">Secure payment via CHIP by FPX, card or e-wallet. Your collection date is held for ${settings.holdMinutes} minutes.</p>
      ${botCheckWidget(turnstileSiteKey, { quiet: true })}
      <div class="bar pay-bar">
        <p class="step__error" id="pay-error" role="alert"></p>
        <p class="notice" id="pay-offline" role="status" hidden>Connection lost. Payment is unavailable. <button class="link-btn" type="button" id="recheck">Retry</button></p>
        <p class="bar__amount"><strong id="bar-total"></strong><span id="bar-when">Total</span></p>
        <button class="btn btn--ink" id="pay" type="submit">Select a collection date</button>
      </div>
    </aside>
  </form>
  ${soonDialog(waitlist)}
</div>`;
}
