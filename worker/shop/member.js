// @ts-check
// Markup a customer's account shares with other pages: the box for the emailed code, which the waitlist's thank-you
// shows too, and the pop-up passport, which is also on every pass.

import { STAMPS_FOR_REWARD } from "../domain/popup.js";
import { html } from "../http.js";

/** @typedef {ReturnType<typeof import("../domain/popup.js").passport>} Passport */

/**
 * Signs in with the code emailed to this browser. site/js/shop/code.js sends it once it has six digits.
 * @param {string} [error] @param {string} [query]  Kept on the address, such as "?next=checkout".
 */
export const codeForm = (
  error = "",
  query = "",
) => html`<form class="code-form" action="/account/code${query}" method="post" novalidate>
  <label class="field__label" for="code">Verification code</label>
  <div class="code-form__row">
    <input class="input code-form__code" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" enterkeyhint="go" maxlength="12" required placeholder="6 digits" aria-describedby="code-error" ${error ? html`aria-invalid="true"` : ""}>
    <button class="btn btn--ink" type="submit">Continue</button>
  </div>
  <p class="field__error" id="code-error" role="alert" ${error ? "" : html`hidden`}>${error}</p>
</form>`;

/**
 * The passport. A card fills to five, shows full while its reward waits, and starts afresh once the reward is used, so
 * it never shows a full card for early access already spent.
 * @param {Passport} card
 */
export function passportCard(card) {
  const filled = card.rewards > 0 && card.onCard === 0 ? STAMPS_FOR_REWARD : card.onCard;
  return html`<section class="passport" aria-labelledby="passport-title">
  <h2 class="h4" id="passport-title">Pop-up passport</h2>
  <ol class="passport__stamps" aria-label="${filled} of ${STAMPS_FOR_REWARD} stamps on this card">
    ${Array.from({ length: STAMPS_FOR_REWARD }, (_, i) => html`<li class="passport__stamp ${i < filled ? "is-stamped" : ""}"></li>`)}
  </ol>
  <p class="passport__text">${
    card.rewards > 0
      ? html`<strong>Early access earned</strong> for the next pop-up.`
      : card.stamps === 0
        ? `Earn a stamp for each pop-up collection. ${STAMPS_FOR_REWARD} stamps unlock early access to the next pop-up.`
        : card.onCard === 0
          ? `Early access used. Collect ${STAMPS_FOR_REWARD} more stamps to earn it again.`
          : `${card.toNext} more ${card.toNext === 1 ? "stamp" : "stamps"} to unlock early access to the next pop-up.`
  }</p>
</section>`;
}
