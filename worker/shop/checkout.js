// @ts-check
// GET /checkout: one page in three steps. The box lives in the browser, so this is the frame that
// site/js/shop/checkout.js fills in. Collection days come inlined, so the calendar paints without waiting on
// /api/days; the script asks again only to retry or recheck.

import { scenes } from "../../site/js/illustrations.js";
import { html, raw } from "../http.js";

/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {ReturnType<typeof import("../orders/availability.js").checkoutDays>} Days */

/** JSON that can sit inside a <script> element: nothing in it can close the element. @param {unknown} data */
const scriptJson = (data) => raw(JSON.stringify(data).replace(/</g, "\\u003c"));

/** @param {Settings} settings @param {Days} days */
export function checkoutPage(settings, days) {
  return html`<div class="checkout" id="checkout">
  <header class="checkout__head">
    <p class="label"><a href="/shop"><span aria-hidden="true">←</span> Back to the menu</a></p>
    <h1 class="shop-title shop-title--sm">Checkout</h1>
  </header>
  <script type="application/json" id="days-data">${scriptJson(days)}</script>

  <p class="checkout__loading" data-show="loading" hidden>Loading collection days…</p>
  <noscript><p class="notice">Checkout needs JavaScript. Please turn it on, or <a href="/contact/">get in touch</a> to order.</p></noscript>

  <div class="panel-note" data-show="empty" hidden>
    <div class="panel-note__art" aria-hidden="true">${raw(scenes.emptyBox())}</div>
    <div>
      <h2 class="h3">Your box is empty.</h2>
      <p>Choose a cake first, then come back to pick your collection day.</p>
      <a class="btn btn--ink" href="/shop">See the menu</a>
    </div>
  </div>

  <div class="panel-note" data-show="paused" hidden>
    <div class="panel-note__art" aria-hidden="true">${raw(scenes.emptyBox())}</div>
    <div>
      <h2 class="h3">Ordering is paused for now.</h2>
      <p>Your box is saved on this device. Check back soon.</p>
      <a class="btn btn--ink" href="/contact/">Get in touch</a>
    </div>
  </div>

  <div class="panel-note" data-show="error" hidden>
    <div>
      <h2 class="h3">We couldn’t load collection days.</h2>
      <p>Check your connection and try again.</p>
      <button class="btn btn--ink" type="button" id="retry">Try again</button>
    </div>
  </div>

  <form class="checkout__grid" id="checkout-form" data-show="ready" novalidate hidden>
    <button class="order-strip" type="button" id="order-strip">
      <span class="order-strip__thumbs" id="strip-thumbs" aria-hidden="true"></span>
      <span class="order-strip__text" id="strip-text"></span>
      <span class="order-strip__edit">Edit</span>
    </button>

    <div class="checkout__steps">
      <section class="step" aria-labelledby="step-day">
        <h2 class="step__title" id="step-day"><span class="step__num">1</span>Collection day</h2>
        <p class="step__hint" id="day-hint"></p>
        <div class="cal" id="cal"></div>
        <p class="visually-hidden" id="cal-status" role="status"></p>
        <fieldset class="slots" id="slots-group" disabled>
          <legend class="field__label">Collection time</legend>
          <div class="slots__list" id="slots"></div>
        </fieldset>
        <p class="step__error" id="day-error" role="alert"></p>
      </section>

      <section class="step" aria-labelledby="step-details">
        <h2 class="step__title" id="step-details"><span class="step__num">2</span>Your details</h2>
        <p class="saved" id="saved" hidden>Filled in from your last order on this device. <button class="link-btn" type="button" id="forget">Forget my details</button></p>
        <div class="fields">
          <div class="field">
            <label class="field__label" for="name">Name</label>
            <input class="input" id="name" name="name" autocomplete="name" autocapitalize="words" enterkeyhint="next" required maxlength="100" aria-describedby="name-error">
            <p class="field__error" id="name-error" hidden></p>
          </div>
          <div class="field">
            <label class="field__label" for="email">Email</label>
            <input class="input" id="email" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" required maxlength="254" aria-describedby="email-hint email-error email-suggest">
            <p class="field__hint" id="email-hint">Your receipt and order link go here.</p>
            <p class="field__suggest" id="email-suggest" hidden></p>
            <p class="field__error" id="email-error" hidden></p>
          </div>
          <div class="field">
            <label class="field__label" for="phone">Phone</label>
            <input class="input" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" enterkeyhint="done" required maxlength="30" placeholder="012 345 6789" aria-describedby="phone-hint phone-error">
            <p class="field__hint" id="phone-hint">A Malaysian mobile, in case we need to reach you on the day.</p>
            <p class="field__error" id="phone-error" hidden></p>
          </div>
          <details class="note-fold field--wide" id="note-fold">
            <summary>Add a note for Marina</summary>
            <div class="field">
              <label class="visually-hidden" for="note">Note for Marina</label>
              <textarea class="input" id="note" name="note" rows="3" maxlength="500" placeholder="Anything Marina should know"></textarea>
            </div>
          </details>
        </div>
      </section>
    </div>

    <aside class="summary" aria-labelledby="step-pay">
      <div class="summary__head">
        <h2 class="step__title" id="step-pay"><span class="step__num">3</span>Your order</h2>
        <button class="summary__edit" type="button" id="edit-box">Edit box</button>
      </div>
      <ul class="summary__lines" id="summary-lines"></ul>
      <dl class="summary__facts">
        <div><dt>Collection</dt><dd id="summary-when">Choose a day</dd></div>
        <div><dt>Where</dt><dd id="summary-where"></dd></div>
      </dl>
      <p class="summary__total"><span>Total</span><span id="summary-total"></span></p>
      <div class="pay-bar">
        <p class="step__error" id="pay-error" role="alert"></p>
        <p class="notice notice--offline" id="pay-offline" role="status" hidden>We can’t reach the shop right now, so Pay is off until we’ve checked the collection days again. <button class="link-btn" type="button" id="recheck">Check again</button></p>
        <div class="pay-bar__row">
          <p class="pay-bar__total"><span>Total</span><strong id="bar-total"></strong></p>
          <button class="btn btn--ink btn--block summary__pay" id="pay" type="submit">Choose a collection day</button>
        </div>
      </div>
      <p class="summary__fine">You’ll pay on CHIP’s secure page by FPX, card or e-wallet. We hold your collection day for ${settings.holdMinutes} minutes while you pay.</p>
    </aside>
  </form>
</div>`;
}
