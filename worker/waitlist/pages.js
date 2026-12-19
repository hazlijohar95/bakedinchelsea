// @ts-check
// Markup for the waitlist page. site/js/shop/waitlist.js turns the form into four short steps and sends it without a
// reload; without JavaScript every question shows at once and the form posts as it is.
//
// The page is built on a few well-tested ideas, applied honestly:
// - Easy questions first, contact details last: by then people have invested in their answers, so fewer drop off
//   (the "foot in the door" and the endowed progress of a visible step count).
// - Real scarcity and a real deadline only. Slices are limited and the close date is true; no invented numbers.
// - It says plainly it isn't first come, first served, which takes away the rush and asks for a considered answer.
// - Social proof only when it helps: the count of people waiting shows once it is past SHOW_COUNT_FROM.
// - A share link with a capped, stated reward, so referrals bring friends without letting anyone farm the list.

import { glyphs, mascot, spots, steps } from "../../site/js/illustrations.js";
import { BEEN, FLAVOURS_MAX, SHOW_COUNT_FROM, SLICES, SOURCES, WHY_MAX } from "../domain/waitlist.js";
import { html, raw } from "../http.js";

/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../domain/waitlist.js").WaitlistPhase} WaitlistPhase */
/** @typedef {import("../http.js").Html} Html */

const momentFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});
/** "Thu 7 Jan, 11:59 pm". @param {string} iso */
export const moment = (iso) => momentFormat.format(new Date(iso)).replace(" at ", ", ");

/**
 * What the form had in it, to show again after a refused post without JavaScript.
 * @typedef {{ values: Record<string, string | string[]>, error: string, field: string }} Refused
 */

/**
 * @typedef {object} PageView
 * @property {Waitlist} waitlist
 * @property {WaitlistPhase} phase
 * @property {number} count  Signups so far.
 * @property {string[]} flavours  The flavour choices.
 * @property {{ title: string, url: string } | null} popup  The pop-up it's for, once published.
 * @property {string} turnstileSiteKey
 * @property {Record<string, string>} carry  The share code and utm values the visitor arrived with.
 * @property {Refused | null} refused
 * @property {{ name: string, share: string | null } | null} done  Joined: the thank-you takes the form's place.
 */

/** @param {Record<string, string | string[]> | undefined} values @param {string} key */
const answersFor = (values, key) => {
  const v = values?.[key];
  return Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
};

/** @param {boolean} on */
const checked = (on) => (on ? raw("checked") : "");

/**
 * One step of the form: its own fieldset, so a screen reader hears the question as the group's name.
 * @param {number} n @param {string} legend @param {Html | Html[]} body @param {string} [hint]
 */
const step = (
  n,
  legend,
  body,
  hint,
) => html`<fieldset class="wl-step" data-step="${n}" ${hint ? html`aria-describedby="wl-hint-${n}"` : ""}>
  <legend class="wl-step__q"><span class="wl-step__n" aria-hidden="true">${n}</span>${legend}</legend>
  ${hint ? html`<p class="wl-hint" id="wl-hint-${n}">${hint}</p>` : ""}
  ${body}
</fieldset>`;

/** @param {string} name @param {Refused | null} refused */
const fieldError = (name, refused) =>
  html`<p class="field__error" id="${name}-error" ${refused?.field === name ? "" : raw("hidden")}>${refused?.field === name ? refused.error : ""}</p>`;

/** @param {PageView} v */
function form(v) {
  const values = v.refused?.values;
  const one = (/** @type {string} */ key) => answersFor(values, key)[0] ?? "";
  const many = (/** @type {string} */ key) => new Set(answersFor(values, key));
  return html`<form class="wl-form" id="wl-form" method="post" action="/waitlist" novalidate data-waitlist="${v.waitlist.id}">
  <div class="wl-progress" id="wl-progress" hidden>
    <p class="wl-progress__text" id="wl-progress-text" aria-live="polite">Question 1 of 4</p>
    <div class="wl-progress__bar" aria-hidden="true"><span id="wl-progress-bar"></span></div>
  </div>
  <p class="notice notice--error" id="wl-error" role="alert" ${v.refused && !v.refused.field ? "" : raw("hidden")}>${v.refused && !v.refused.field ? v.refused.error : ""}</p>

  ${step(
    1,
    "Have you had our cake before?",
    html`<div class="wl-cards" role="presentation">
      ${Object.entries(BEEN).map(
        ([code, label]) =>
          html`<label class="wl-card"><input type="radio" name="been" value="${code}" required ${checked(one("been") === code)}><span>${label}</span></label>`,
      )}
    </div>${fieldError("been", v.refused)}`,
  )}

  ${step(
    2,
    "What would you come for?",
    html`<div class="wl-chips" data-max="${FLAVOURS_MAX}">
      ${v.flavours.map(
        (f) =>
          html`<label class="wl-chip"><input type="checkbox" name="flavours" value="${f}" ${checked(many("flavours").has(f))}><span>${f}</span></label>`,
      )}
    </div>
    ${fieldError("flavours", v.refused)}
    <p class="wl-sub" id="wl-slices-q">How many slices would you want?</p>
    <div class="wl-chips wl-chips--row" role="radiogroup" aria-labelledby="wl-slices-q">
      ${SLICES.map(
        (n) =>
          html`<label class="wl-chip wl-chip--num"><input type="radio" name="slices" value="${n}" required ${checked(one("slices") === String(n))}><span>${n === 4 ? "4+" : n}</span></label>`,
      )}
    </div>
    ${fieldError("slices", v.refused)}`,
    `Choose up to ${FLAVOURS_MAX}. It helps us decide what to bake, and how much.`,
  )}

  ${step(
    3,
    "Why should we save you a slice?",
    html`<div class="field">
      <label class="visually-hidden" for="why">Why should we save you a slice?</label>
      <textarea class="input wl-why" id="why" name="why" rows="3" maxlength="${WHY_MAX}" placeholder="A birthday, a craving, a promise to a friend…" aria-describedby="wl-hint-3 why-count">${one("why")}</textarea>
      <p class="wl-count" id="why-count" aria-live="polite">${WHY_MAX} characters left</p>
    </div>
    <p class="wl-sub" id="wl-source-q">How did you find us? <span class="muted">Optional</span></p>
    <div class="wl-chips" role="radiogroup" aria-labelledby="wl-source-q">
      ${Object.entries(SOURCES).map(
        ([code, label]) =>
          html`<label class="wl-chip"><input type="radio" name="source" value="${code}" ${checked(one("source") === code)}><span>${label}</span></label>`,
      )}
    </div>`,
    "Optional, and one line is plenty. It's the answer we read most closely.",
  )}

  ${step(
    4,
    "Where should your invitation go?",
    html`<div class="fields">
      <div class="field">
        <label class="field__label" for="name">Name</label>
        <input class="input" id="name" name="name" autocomplete="name" autocapitalize="words" enterkeyhint="next" required maxlength="100" value="${one("name")}" aria-describedby="name-error">
        ${fieldError("name", v.refused)}
      </div>
      <div class="field">
        <label class="field__label" for="email">Email</label>
        <input class="input" id="email" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" required maxlength="254" value="${one("email")}" aria-describedby="email-hint email-error email-suggest">
        <p class="field__hint" id="email-hint">Your invitation comes here.</p>
        <p class="field__suggest" id="email-suggest" hidden></p>
        ${fieldError("email", v.refused)}
      </div>
      <div class="field field--wide">
        <label class="field__label" for="phone">Phone</label>
        <input class="input" id="phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" enterkeyhint="done" required maxlength="30" placeholder="012 345 6789" value="${one("phone")}" aria-describedby="phone-hint phone-error">
        <p class="field__hint" id="phone-hint">Use the number you'd pre-order with. With your email, it's how we know it's you.</p>
        ${fieldError("phone", v.refused)}
      </div>
    </div>
    <label class="wl-consent"><input type="checkbox" name="updates" value="1" ${checked(one("updates") === "1")}><span>Email me about future pop-ups too</span></label>
    <p class="wl-fine">We use your details for this waitlist and your invitation, and delete them within a year of it closing. <a href="/privacy/">Privacy</a></p>
    <div class="wl-trap" aria-hidden="true"><label for="website">Leave this empty</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div>
    ${Object.entries(v.carry).map(([k, val]) => html`<input type="hidden" name="${k}" value="${val}">`)}
    ${v.turnstileSiteKey ? html`<div class="cf-turnstile" data-sitekey="${v.turnstileSiteKey}" data-theme="light"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : ""}`,
  )}

  <div class="wl-nav" id="wl-nav">
    <button class="btn wl-back" type="button" id="wl-back" hidden>Back</button>
    <button class="btn btn--ink wl-next" type="button" id="wl-next" hidden>Continue</button>
    <button class="btn btn--ink wl-submit" type="submit" id="wl-submit">Join the waitlist</button>
  </div>
</form>`;
}

/**
 * The thank-you panel. The script draws the same markup after a sent form, so both read alike.
 * @param {{ name: string, share: string | null }} done @param {Waitlist} w
 */
export function joinedPanel(done, w) {
  return html`<div class="wl-done" id="wl-done" tabindex="-1">
  <div class="wl-done__art" aria-hidden="true">${raw(mascot({ pose: "cheer", face: "wow" }))}</div>
  <h2 class="wl-done__title">You're on the list${done.name ? html`, ${done.name.split(" ")[0]}` : ""}.</h2>
  <p>Check your inbox and tap <strong>Confirm my email</strong>, so your invitation reaches you. A confirmed email counts in your favour when we choose.</p>
  <p class="wl-fine">Nothing there after a few minutes? Check your spam folder, or join again with the same email and phone number and we'll send it once more.</p>
  ${
    done.share
      ? html`<div class="wl-share">
    <p class="wl-share__title">Bring a friend</p>
    <p>When a friend joins with your link and confirms their email, you move up our list. Up to three friends count.</p>
    <div class="wl-share__link">
      <label class="visually-hidden" for="wl-share-url">Your link</label>
      <input class="input" id="wl-share-url" value="${done.share}" readonly>
      <button class="btn" type="button" data-copy="${done.share}">Copy</button>
    </div>
    <p class="wl-share__actions">
      <a class="btn btn--ink" href="https://wa.me/?text=${encodeURIComponent(`I just joined the Baked in Chelsea ${w.title} waitlist. Join with my link: ${done.share}`)}" target="_blank" rel="noopener">Share on WhatsApp</a>
      <button class="btn" type="button" data-share="${done.share}" data-share-text="Join the Baked in Chelsea ${w.title} waitlist" hidden>More ways to share</button>
    </p>
  </div>`
      : ""
  }
  <ol class="wl-next-steps">
    <li>The waitlist closes <strong>${moment(w.closesAt)}</strong>.</li>
    <li>We read every answer. It isn't first come, first served.</li>
    <li>Invitations go out by email, with your own link to choose your slices before anyone else.</li>
  </ol>
</div>`;
}

/** @param {PageView} v */
function sideNote(v) {
  if (v.phase === "before")
    return html`<p class="wl-when"><span class="wl-when__k">Opens</span> <time datetime="${v.waitlist.opensAt}" data-countdown="${v.waitlist.opensAt}">${moment(v.waitlist.opensAt)}</time></p>`;
  if (v.phase === "open")
    return html`<p class="wl-when"><span class="wl-when__k">Closes</span> <time datetime="${v.waitlist.closesAt}" data-countdown="${v.waitlist.closesAt}">${moment(v.waitlist.closesAt)}</time></p>
    ${v.count >= SHOW_COUNT_FROM ? html`<p class="wl-count-people"><strong>${v.count.toLocaleString("en-GB")}</strong> people are already waiting</p>` : ""}`;
  return html`<p class="wl-when"><span class="wl-when__k">Closed</span> ${moment(v.waitlist.closesAt)}</p>`;
}

/** @param {PageView} v */
function body(v) {
  if (v.phase === "before")
    return html`<div class="wl-panel wl-panel--quiet">
  <p class="wl-panel__title">The waitlist opens ${moment(v.waitlist.opensAt)}.</p>
  <p>Come back then. It stays open until ${moment(v.waitlist.closesAt)}, and joining on the last day counts the same as the first.</p>
</div>`;
  if (v.phase === "closed")
    return html`<div class="wl-panel wl-panel--quiet">
  <p class="wl-panel__title">The waitlist is closed.</p>
  <p>Thank you to everyone who joined${v.count >= SHOW_COUNT_FROM ? html`, all ${v.count.toLocaleString("en-GB")} of you` : ""}. We're reading every answer, and invitations go out by email.</p>
  ${v.popup ? html`<p><a class="btn btn--ink" href="${v.popup.url}">See ${v.popup.title}</a></p>` : ""}
</div>`;
  return html`<div class="wl-panel" id="wl-panel">${v.done ? joinedPanel(v.done, v.waitlist) : form(v)}</div>`;
}

/** @param {PageView} v */
export function waitlistPage(v) {
  const w = v.waitlist;
  return html`<article class="wl" data-phase="${v.phase}">
  <header class="wl-hero">
    <div class="wl-hero__text">
      <p class="label">${w.title} · Waitlist</p>
      <h1 class="shop-title wl-title">Save me <em>a slice.</em></h1>
      <p class="wl-lede">Every slice is cut by hand, so there are only so many. This time there's no race: join the waitlist, tell us a little about you, and we'll email personal invitations to pre-order before anyone else.</p>
      <div class="wl-meta">${sideNote(v)}</div>
    </div>
    <div class="wl-hero__art" aria-hidden="true">${raw(mascot({ pose: "wave", face: "happy" }))}</div>
  </header>

  <ol class="wl-how" aria-label="How it works">
    <li><span class="wl-how__art" aria-hidden="true">${raw(glyphs.heart())}</span><span><strong>Join</strong> by ${moment(w.closesAt)}. Four quick steps.</span></li>
    <li><span class="wl-how__art" aria-hidden="true">${raw(spots.slice())}</span><span><strong>We read every answer.</strong> Not first come, first served.</span></li>
    <li><span class="wl-how__art" aria-hidden="true">${raw(steps.bag())}</span><span><strong>Invitations by email.</strong> Pick your slices, pay, and collect with your pass. No queue.</span></li>
  </ol>

  <section class="wl-main" aria-label="Join the waitlist">${body(v)}</section>

  <section class="wl-faq" aria-labelledby="wl-faq-title">
    <h2 class="wl-faq__title" id="wl-faq-title">Good to know</h2>
    <details><summary>Is it first come, first served?</summary><p>No. Joining on the last day counts the same as the first. We read every answer, then invite people by email, a few at a time.</p></details>
    <details><summary>Who gets invited?</summary><p>People on our priority list from the last pop-up come first, then regulars and the answers that make us smile. Confirming your email, and friends who join with your link, help too.</p></details>
    <details><summary>What does an invitation get me?</summary><p>Your own link to choose your slices and pay before pre-orders open to everyone. Your pass comes by email; on the day, show it at the table and collect. Slices go in the order people pay, so don't wait too long.</p></details>
    <details><summary>What if I'm not invited?</summary><p>If slices are left after invitations, pre-orders open to everyone, and walk-ins can buy what's left at the table.</p></details>
    <details><summary>What do you do with my details?</summary><p>We use them for this waitlist and your invitation, and delete them within a year of it closing. We only email you about future pop-ups if you tick the box. The <a href="/privacy/">privacy page</a> has the rest.</p></details>
  </section>
</article>`;
}

/**
 * The page after the confirmation link: done, or a link that doesn't work.
 * @param {{ ok: boolean, name: string, share: string | null }} r @param {Waitlist | null} w
 */
export function confirmPage(r, w) {
  if (!r.ok || !w)
    return html`<article class="wl wl--slim"><div class="wl-panel wl-panel--quiet">
  <h1 class="wl-panel__title">That link doesn't work.</h1>
  <p>It may have been copied only in part. Open it again from the email, or <a href="/waitlist">go to the waitlist</a>.</p>
</div></article>`;
  return html`<article class="wl wl--slim"><div class="wl-panel">
  <div class="wl-done__art" aria-hidden="true">${raw(mascot({ pose: "cheer", face: "happy" }))}</div>
  <h1 class="wl-done__title">Confirmed. Thank you${r.name ? html`, ${r.name.split(" ")[0]}` : ""}.</h1>
  <p>Your invitation will reach this inbox. The waitlist closes ${moment(w.closesAt)}.</p>
  ${
    r.share
      ? html`<div class="wl-share">
    <p class="wl-share__title">Bring a friend</p>
    <p>When a friend joins with your link and confirms their email, you move up our list. Up to three friends count.</p>
    <div class="wl-share__link">
      <label class="visually-hidden" for="wl-share-url">Your link</label>
      <input class="input" id="wl-share-url" value="${r.share}" readonly>
      <button class="btn" type="button" data-copy="${r.share}">Copy</button>
    </div>
    <p class="wl-share__actions"><a class="btn btn--ink" href="https://wa.me/?text=${encodeURIComponent(`I just joined the Baked in Chelsea ${w.title} waitlist. Join with my link: ${r.share}`)}" target="_blank" rel="noopener">Share on WhatsApp</a></p>
  </div>`
      : ""
  }
</div></article>`;
}
