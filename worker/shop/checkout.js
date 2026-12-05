// @ts-check
// GET /checkout: one page in three steps. The box lives in the browser and days come from /api/days,
// so this is the frame that site/js/shop/checkout.js fills in.

import { scenes } from "../../site/js/illustrations.js";
import { html, raw } from "../http.js";

/** @typedef {import("../domain/settings.js").Settings} Settings */

/** @param {Settings} settings */
export function checkoutPage(settings) {
  return html`<div class="checkout" id="checkout">
  <header class="checkout__head">
    <p class="label"><a href="/shop">← Back to the menu</a></p>
    <h1 class="shop-title shop-title--sm">Checkout</h1>
  </header>

  <p class="checkout__loading" data-show="loading">Loading collection days…</p>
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
        <div class="fields">
          <div class="field">
            <label class="field__label" for="name">Name</label>
            <input class="input" id="name" name="name" autocomplete="name" required maxlength="100" aria-describedby="name-error">
            <p class="field__error" id="name-error" hidden></p>
          </div>
          <div class="field">
            <label class="field__label" for="email">Email</label>
            <input class="input" id="email" name="email" type="email" autocomplete="email" required maxlength="254" aria-describedby="email-hint email-error">
            <p class="field__hint" id="email-hint">Your receipt and order link go here.</p>
            <p class="field__error" id="email-error" hidden></p>
          </div>
          <div class="field">
            <label class="field__label" for="phone">Phone</label>
            <input class="input" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="30" placeholder="012 345 6789" aria-describedby="phone-hint phone-error">
            <p class="field__hint" id="phone-hint">A Malaysian mobile, in case we need to reach you on the day.</p>
            <p class="field__error" id="phone-error" hidden></p>
          </div>
          <div class="field field--wide">
            <label class="field__label" for="note">Note <span class="field__optional">optional</span></label>
            <textarea class="input" id="note" name="note" rows="3" maxlength="500" placeholder="Anything Marina should know"></textarea>
          </div>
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
      <p class="step__error" id="pay-error" role="alert"></p>
      <p class="notice notice--offline" id="pay-offline" role="status" hidden>We can’t reach the shop right now, so Pay is off until we’ve checked the collection days again. <button class="link-btn" type="button" id="recheck">Check again</button></p>
      <button class="btn btn--ink btn--block summary__pay" id="pay" type="submit">Choose a collection day</button>
      <p class="summary__fine">You’ll pay on CHIP’s secure page by FPX, card or e-wallet. We hold your collection day for ${settings.holdMinutes} minutes while you pay.</p>
    </aside>
  </form>
</div>`;
}
