// @ts-check
// Markup for the pop-up page and the pass. site/js/shop/popup.js and pass.js bring them to life.

import { glyphs, mascot, spots, steps } from "../../site/js/illustrations.js";
import { qrSvg } from "../../site/js/qr.js";
import { format, timeRange } from "../../site/js/schedule.js";
import { rm } from "../domain/money.js";
import { BEARER_NOTE, DOOR_GRACE_MS, NO_SHOW_POLICY, STAMPS_FOR_REWARD } from "../domain/popup.js";
import { mapsUrl, whenText, windowText } from "../emails/popups.js";
import { html, raw } from "../http.js";
import { photo } from "../shop/layout.js";

/** @typedef {import("./live.js").PublicPopup} PublicPopup */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("./store.js").Pass} Pass */
/** @typedef {ReturnType<typeof import("../domain/popup.js").passport>} Passport */

const external = raw('target="_blank" rel="noopener"');

const momentFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});
/** @param {string | null} iso */
const moment = (iso) => (iso ? momentFormat.format(new Date(iso)).replace(" at ", ", ") : "");

/** What the pre-order panel says above the form, by phase. @param {PublicPopup} v */
function salesNote(v) {
  switch (v.phase) {
    case "upcoming":
      return html`<div class="notice"><p><strong>Pre-orders open ${moment(v.opensAt)}.</strong> Have a look at the flavours now.</p></div>`;
    case "early":
      return html`<div class="notice notice--action"><p><strong>Early access first.</strong> Invited from the waitlist, or on our priority list? Pre-order now with the email or phone number you signed up with. Five stamps on your pop-up passport? Use the email and phone you collected with. Everyone else from ${moment(v.opensAt)}.</p></div>`;
    case "open":
      return v.cutoffAt
        ? html`<p class="pop-sale__close">Pre-orders close ${moment(v.cutoffAt)}, or when the slices run out.</p>`
        : "";
    case "sold_out":
      return html`<div class="notice"><p><strong>Pre-orders are sold out.</strong> Walk-ins are welcome while slices last.</p></div>`;
    case "closed":
    case "live":
      return html`<div class="notice"><p><strong>Pre-orders closed.</strong> Walk-ins welcome while slices last.</p></div>`;
    default:
      return "";
  }
}

/** @param {number} n */
const leftText = (n) => (n === 0 ? "Sold out" : `${n} left`);

/** @param {PublicPopup} v @param {boolean} enabled */
function flavourRows(v, enabled) {
  return html`<ul class="pop-flavours" id="pop-flavours">
  ${v.flavours.map(
    (f) => html`<li class="pop-flavour" data-slug="${f.slug}">
    <span class="pop-flavour__name">${f.name}</span>
    <span class="pop-flavour__left" data-left>${leftText(f.left)}</span>
    <div class="stepper stepper--sm" role="group" aria-label="${f.name} slices">
      <button class="stepper__btn" type="button" data-step="-1" aria-label="One fewer ${f.name}" aria-disabled="true">−</button>
      <output class="stepper__value" data-qty>0</output>
      <button class="stepper__btn" type="button" data-step="1" aria-label="One more ${f.name}" aria-disabled="${String(!(enabled && f.left > 0))}">+</button>
    </div>
  </li>`,
  )}
</ul>`;
}

/** @param {PublicPopup} v */
function windowPicker(v) {
  if (!v.windows.length) return "";
  return html`<fieldset class="slots" id="pop-windows">
  <legend class="field__label">When will you collect?</legend>
  <p class="field__hint pop-hint">Each time has a few passes, so nobody waits at the table.</p>
  <div class="slots__list">
    ${v.windows.map(
      (w) =>
        html`<label class="slot"><input type="radio" name="windowId" value="${w.id}" ${w.left === 0 ? raw("disabled") : ""} required><span>${timeRange({ startAt: new Date(w.startsAt), endAt: new Date(w.endsAt) })}<small class="pop-slot__left" data-window="${w.id}">${w.left === 0 ? "Full" : `${w.left} left`}</small></span></label>`,
    )}
  </div>
</fieldset>`;
}

/** @typedef {{ name: string, email: string, phone: string, pass: string | null }} Invitee  `pass`: their paid pass's link, once they've pre-ordered. */

/** @param {PublicPopup} v @param {string} turnstileSiteKey @param {Invitee | null} invite */
function preorderForm(v, turnstileSiteKey, invite) {
  const enabled = v.selling;
  return html`<form class="pop-form" id="pop-form" data-popup="${v.id}" data-price="${v.priceSen}" data-max="${v.perPersonMax}" ${invite && !invite.pass ? html`data-invitee="${JSON.stringify({ name: invite.name, email: invite.email, phone: invite.phone })}"` : ""} novalidate>
  <div class="pop-form__head">
    <h2 class="pop-form__title">Choose your slices</h2>
    <p class="pop-form__price"><strong>${rm(v.priceSen)}</strong> a slice</p>
  </div>
  <p class="pop-limit" id="pop-limit">Up to <strong>${v.perPersonMax}</strong> slice${v.perPersonMax === 1 ? "" : "s"} per person, across all your passes. We check by email and phone, so everyone gets a fair share.</p>
  ${flavourRows(v, enabled)}
  ${windowPicker(v)}
  <div class="pop-details" ${enabled ? "" : raw("hidden")}>
    <p class="saved" id="saved" hidden>Filled in from your last order on this device. <button class="link-btn" type="button" id="forget">Forget my details</button></p>
    <div class="fields pop-fields">
      <div class="field">
        <label class="field__label" for="name">Name on the pass</label>
        <input class="input" id="name" name="name" autocomplete="name" autocapitalize="words" enterkeyhint="next" required maxlength="100" aria-describedby="name-error">
        <p class="field__error" id="name-error" hidden></p>
      </div>
      <div class="field">
        <label class="field__label" for="email">Email</label>
        <input class="input" id="email" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" required maxlength="254" aria-describedby="email-hint email-error email-suggest">
        <p class="field__hint" id="email-hint">Your pass goes here.</p>
        <p class="field__suggest" id="email-suggest" hidden></p>
        <p class="field__error" id="email-error" hidden></p>
      </div>
      <div class="field field--wide">
        <label class="field__label" for="phone">Phone</label>
        <input class="input" id="phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" enterkeyhint="done" required maxlength="30" placeholder="012 345 6789" aria-describedby="phone-hint phone-error">
        <p class="field__hint" id="phone-hint">If you lose your pass, we'll find you by this number at the table.</p>
        <p class="field__error" id="phone-error" hidden></p>
      </div>
    </div>
  </div>
  <ul class="pop-terms" ${enabled ? "" : raw("hidden")}>
    <li>${BEARER_NOTE}</li>
    <li>${NO_SHOW_POLICY}</li>
  </ul>
  ${enabled && turnstileSiteKey ? html`<div class="cf-turnstile" data-sitekey="${turnstileSiteKey}" data-theme="light"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : ""}
  <div class="pay-bar" ${enabled ? "" : raw("hidden")}>
    <p class="notice notice--error" id="pop-error" role="alert" hidden></p>
    <p class="visually-hidden" role="status" id="pop-status"></p>
    <div class="pay-bar__row">
      <p class="pay-bar__total"><span id="pop-count">0 slices</span><strong id="pop-total">${rm(0)}</strong></p>
      <button class="btn btn--ink btn--block summary__pay" id="pop-pay" type="submit" disabled>Choose a slice</button>
    </div>
  </div>
</form>`;
}

/**
 * Greets someone who opened the page from their waitlist invitation, by phase: what they can do now and until when.
 * @param {PublicPopup} v @param {Invitee} invite
 */
function invitation(v, invite) {
  const first = invite.name.split(" ")[0];
  if (invite.pass)
    return html`<div class="pop-invite" role="note">
    <p class="label">From the waitlist</p>
    <p class="pop-invite__title">You've pre-ordered, ${first}.</p>
    <p>Your slices are paid for. Show your pass at the table on the day and collect.</p>
    <p><a class="btn btn--ink" href="${invite.pass}">Open my pass</a></p>
  </div>`;
  const when =
    v.phase === "early"
      ? html`Your early access is open until <strong>${moment(v.opensAt)}</strong>, while slices last.`
      : v.phase === "upcoming" && v.earlyFrom
        ? html`Your early access opens <strong>${moment(v.earlyFrom)}</strong>, before everyone else.`
        : v.phase === "open"
          ? html`Pre-orders are open to everyone now, so choose soon while slices last.`
          : html`Pre-orders aren't open right now.`;
  return html`<div class="pop-invite" role="note">
    <p class="label">From the waitlist</p>
    <p class="pop-invite__title">You're invited, ${first}.</p>
    <p>${when} We've filled in your details from the waitlist. Keep the same email or phone number, as that's how we know it's you.</p>
  </div>`;
}

/**
 * @param {PublicPopup} v
 * @param {{ turnstileSiteKey: string, cancelled: boolean, invite?: Invitee | null }} options
 */
export function popupPage(v, { turnstileSiteKey, cancelled, invite = null }) {
  const start = new Date(v.start);
  const live = v.phase === "live";
  return html`<article class="pop" data-phase="${v.phase}">
  <header class="pop-hero">
    <div class="pop-hero__art">
      ${v.cover ? photo(v.cover, "", "(max-width: 760px) 92vw, 560px", { eager: true, className: "pop-hero__photo" }) : html`<div class="pop-hero__date"><span>${format.weekday.format(start)}</span><b>${format.dayOfMonth.format(start)}</b><span>${format.month.format(start)}</span></div>`}
    </div>
    <div class="pop-hero__text">
      <p class="label">${cancelled ? "Cancelled" : live ? "On now" : v.phase === "done" ? "Past pop-up" : "Pop-up"}</p>
      <h1 class="shop-title">${v.title}</h1>
      <dl class="pop-facts">
        <div><dt><span class="pop-glyph" aria-hidden="true">${raw(spots.clock())}</span><span class="visually-hidden">When</span></dt><dd>${whenText({ startsAt: v.start, endsAt: v.end })}</dd></div>
        <div><dt><span class="pop-glyph" aria-hidden="true">${raw(spots.pin())}</span><span class="visually-hidden">Where</span></dt><dd>${v.venue}<br><span class="muted">${v.area}</span></dd></div>
        ${v.notes.map((n) => html`<div><dt><span class="pop-glyph" aria-hidden="true">${raw(spots[n.icon]())}</span><span class="visually-hidden">Note</span></dt><dd>${n.text}</dd></div>`)}
      </dl>
      ${v.partners.length ? html`<ul class="pop-partners">${v.partners.map((p) => html`<li><a href="${p.url}" ${external}>${p.label} <strong>@${p.handle}</strong></a></li>`)}</ul>` : ""}
      <p class="pop-actions"><a class="btn" href="${mapsUrl({ mapsQuery: v.mapsQuery, venue: v.venue, area: v.area })}" ${external}>Directions <span aria-hidden="true">↗</span><span class="visually-hidden"> (opens in a new tab)</span></a></p>
    </div>
  </header>

  ${
    cancelled
      ? html`<div class="notice"><p><strong>This pop-up is cancelled.</strong> Everyone with a pass has been emailed about their refund.</p></div>`
      : v.phase === "done"
        ? html`<div class="notice"><p>This pop-up has ended. Thank you to everyone who came. The next one goes on Instagram first.</p></div>`
        : v.preorders
          ? html`<section class="pop-sale" aria-labelledby="sale-title">
    <h2 class="visually-hidden" id="sale-title">Pre-order</h2>
    <ol class="pop-steps">
      <li><span class="pop-steps__art" aria-hidden="true">${raw(steps.cake())}</span><span><strong>Pick your slices</strong> before the day.</span></li>
      <li><span class="pop-steps__art" aria-hidden="true">${raw(spots.slice())}</span><span><strong>Pay now</strong> and get a pass by email.</span></li>
      <li><span class="pop-steps__art" aria-hidden="true">${raw(steps.bag())}</span><span><strong>Show your pass</strong> at the table and collect. No queue to pay.</span></li>
    </ol>
    ${invite && v.phase !== "sold_out" ? invitation(v, invite) : ""}
    <div id="pop-note">${invite && v.phase === "early" ? "" : salesNote(v)}</div>
    ${live || v.phase === "closed" || v.phase === "sold_out" ? html`<p class="pop-table" id="pop-table" ${v.atTable > 0 ? "" : raw("hidden")}><span data-at-table>${v.atTable}</span> slices at the table right now.</p>` : ""}
    ${preorderForm(v, turnstileSiteKey, invite)}
  </section>`
          : html`<div class="notice"><p><strong>No pre-orders for this one.</strong> Come along and buy at the table while slices last.</p></div>`
  }
</article>`;
}

// ---- The pass ----

/**
 * @typedef {"pay" | "lapsed" | "ready" | "collected" | "missed" | "cancelled"} PassStage
 */

/** @param {Pass} pass @param {Popup} popup @param {Date} now @returns {PassStage} */
export function passStage(pass, popup, now) {
  if (pass.status === "collected") return "collected";
  if (pass.status === "cancelled" || popup.status === "cancelled") return "cancelled";
  if (pass.status === "pending_payment")
    return pass.holdUntil && Date.parse(pass.holdUntil) > now.getTime() ? "pay" : "lapsed";
  if (pass.status === "expired") return "lapsed";
  if (now.getTime() > Date.parse(popup.endsAt) + DOOR_GRACE_MS) return "missed";
  return "ready";
}

/**
 * The passport on a pass. A card fills to five, shows full while its reward waits, and starts afresh once the reward
 * is used, so it never shows a full card for early access already spent.
 * @param {Passport} card
 */
export function passportCard(card) {
  const filled = card.rewards > 0 && card.onCard === 0 ? STAMPS_FOR_REWARD : card.onCard;
  const more = `${card.toNext} more and the next pop-up opens to you early.`;
  return html`<section class="passport" aria-labelledby="passport-title">
  <h2 class="passport__title" id="passport-title">Pop-up passport</h2>
  <ol class="passport__stamps" aria-label="${filled} of ${STAMPS_FOR_REWARD} stamps on this card">
    ${Array.from({ length: STAMPS_FOR_REWARD }, (_, i) => html`<li class="passport__stamp ${i < filled ? "is-stamped" : ""}">${i < filled ? raw(glyphs.slice()) : ""}</li>`)}
  </ol>
  <p class="passport__text">${
    card.rewards > 0
      ? html`<strong>You've earned early access.</strong> Your next pop-up opens to you before everyone else.`
      : card.stamps === 0
        ? `Collect this pass for your first stamp. At ${STAMPS_FOR_REWARD}, the next pop-up opens to you early.`
        : card.onCard === 0
          ? `You've used your early access. ${STAMPS_FOR_REWARD} more stamps earn the next.`
          : `${card.onCard} of ${STAMPS_FOR_REWARD} stamps. ${more}`
  }</p>
</section>`;
}

const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});

/**
 * @param {{ popup: Popup, pass: Pass, link: string, passport: Passport, now: Date }} p
 */
export function passPage({ popup, pass, link, passport, now }) {
  const stage = passStage(pass, popup, now);
  const window = windowText(popup, pass.windowId);
  const showCode = stage === "ready" || stage === "collected";
  const awake = {
    from: new Date(Date.parse(popup.startsAt) - DOOR_GRACE_MS).toISOString(),
    until: new Date(Date.parse(popup.endsAt) + DOOR_GRACE_MS).toISOString(),
  };
  return html`<article class="pass" data-stage="${stage}" data-pass="${pass.id}" data-awake-from="${awake.from}" data-awake-until="${awake.until}">
  <div class="pass__card">
    <header class="pass__head">
      <p class="pass__brand">Baked in Chelsea</p>
      <h1 class="pass__title">${popup.title}</h1>
      <p class="pass__when">${whenText(popup)}</p>
    </header>
    ${
      showCode
        ? html`<div class="pass__qr ${stage === "collected" ? "is-used" : ""}">${raw(qrSvg(link, { label: `Pass ${pass.id}` }))}${stage === "collected" ? html`<span class="pass__used">Collected ${pass.collectedAt ? clock.format(new Date(pass.collectedAt)).replace(" ", "") : ""}</span>` : ""}</div>`
        : ""
    }
    <p class="pass__code"><span class="visually-hidden">Pass code </span>${pass.id}</p>
    <p class="pass__name">${pass.name}</p>
    <ul class="pass__slices">
      ${pass.lines.map((l) => html`<li><span class="pass__qty">${l.qty}</span> ${l.name}</li>`)}
    </ul>
    <dl class="pass__facts">
      ${window ? html`<div><dt>Collect</dt><dd>${window}</dd></div>` : ""}
      <div><dt>Where</dt><dd>${popup.venue}<br><span class="muted">${popup.area}</span></dd></div>
    </dl>
  </div>

  ${stage === "pay" ? html`<div class="notice notice--action"><p>Your slices are held until ${moment(pass.holdUntil)}. Pay to get your pass.</p>${pass.paymentUrl ? html`<a class="btn btn--ink" href="${pass.paymentUrl}">Pay now</a>` : ""}</div>` : ""}
  ${stage === "lapsed" ? html`<div class="notice"><p><strong>This checkout expired.</strong> No payment was taken. <a href="/popups/${popup.id}">Pre-order again</a> while slices last.</p></div>` : ""}
  ${stage === "cancelled" ? html`<div class="notice"><p><strong>This pass is cancelled.</strong> If you paid, we've emailed you about your refund.</p></div>` : ""}
  ${stage === "missed" ? html`<div class="notice"><p><strong>Not collected.</strong> This pop-up has ended. ${NO_SHOW_POLICY}</p></div>` : ""}
  ${
    stage === "ready"
      ? html`<div class="pass__help">
    <p><strong>At the table, show this screen.</strong> It still works if the venue has no signal, once you've opened it here.</p>
    <p>${BEARER_NOTE}</p>
  </div>`
      : ""
  }
  ${stage === "collected" ? html`<div class="pass__thanks"><div class="pass__mascot" aria-hidden="true">${raw(mascot({ pose: "cheer" }))}</div><p>Enjoy your slices. Your stamp is on your passport.</p></div>` : ""}

  ${stage === "ready" || stage === "collected" ? passportCard(passport) : ""}

  <p class="pass__links">
    <a class="btn" href="${mapsUrl(popup)}" ${external}>Directions <span aria-hidden="true">↗</span><span class="visually-hidden"> (opens in a new tab)</span></a>
    ${stage === "ready" ? html`<a class="btn" href="/pass/${pass.id}/calendar.ics?k=${pass.accessKey}">Add to calendar</a>` : ""}
  </p>
</article>`;
}
