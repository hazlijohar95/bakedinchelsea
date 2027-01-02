// @ts-check
// Markup for the pop-up page and the pass. site/js/shop/popup.js and pass.js bring them to life.

import { googleCalendarUrl } from "../../site/js/calendar.js";
import { icon } from "../../site/js/icons.js";
import { mapEmbedUrl, mapsUrl } from "../../site/js/maps.js";
import { qrSvg } from "../../site/js/qr.js";
import { format, timeRange } from "../../site/js/schedule.js";
import { nutsIn } from "../domain/catalog.js";
import { clock, dayMonth, shortMoment } from "../domain/dates.js";
import { onlyCollecting } from "../domain/live.js";
import { rm } from "../domain/money.js";
import { photoOf } from "../domain/photos.js";
import {
  BEARER_NOTE,
  DOOR_GRACE_MS,
  NO_SHOW_POLICY,
  passStage,
  sliceWord,
  walkinsToo,
  whenText,
  windowText,
} from "../domain/popup.js";
import { isPoster, posterWords } from "../domain/posters.js";
import { venueLogo } from "../domain/venues.js";
import { listingOf } from "../domain/waitlist.js";
import { html, raw } from "../http.js";
import { botCheckWidget, photo } from "../shop/layout.js";
import { passportCard } from "../shop/member.js";
import { COVERED, scene } from "../shop/scene.js";

/** @typedef {import("../../site/js/icons.js").IconName} IconName */
/** @typedef {import("../http.js").Html} Html */
/** @typedef {import("../domain/live.js").PublicPopup} PublicPopup */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/waitlist.js").Listing} Listing */
/** @typedef {import("../db/passes.js").Pass} Pass */
/** @typedef {ReturnType<typeof import("../domain/popup.js").passport>} Passport */

const external = raw('target="_blank" rel="noopener"');

/** What the pre-order panel says above the form, by phase. @param {PublicPopup} v @param {Invitee | null} invite */
function salesNote(v, invite) {
  if (onlyCollecting(v))
    return html`<div class="notice notice--action"><p><strong>Pre-orders are finished.</strong> ${invite ? "Your invitation can no longer be used. " : ""}If you have a pass, collect on ${whenText({ startsAt: v.start, endsAt: v.end })}.</p><a class="btn" href="/account">Find my pass</a></div>`;
  switch (v.phase) {
    case "early":
      return html`<div class="notice notice--action"><p><strong>${v.inviteOnly ? `By invitation only, until ${shortMoment(v.earlyUntil)}.` : `Early access until ${shortMoment(v.earlyUntil)}, then open to everyone.`}</strong> Open your invitation link to order${v.listOnly ? "" : ", or use a phone number with five passport stamps"}. No link? <a href="/account?next=popups/${v.id}">Sign in</a> and order with the same email.</p></div>`;
    case "open":
      return v.cutoffAt
        ? html`<p class="pop-sale__close">Pre-orders close ${shortMoment(v.cutoffAt)}, or when sold out.</p>`
        : "";
    case "sold_out":
      return html`<div class="notice"><p><strong>Pre-orders are sold out.</strong>${walkinsToo(v.walkins)}</p></div>`;
    case "closed":
    case "live":
      return html`<div class="notice"><p><strong>Pre-orders are closed.</strong>${walkinsToo(v.walkins)}</p></div>`;
    default:
      return "";
  }
}

/**
 * Which slices this visitor may choose from, by how they came: any, all but those kept for the priority list, with a
 * waitlist invitation, or those opened to the whole waitlist at once. site/js/shop/popup-counts.js counts the same way.
 * @typedef {"left" | "forOthers" | "forAll"} Share
 * @param {Invitee | null} [invite] @returns {Share}
 */
const shareOf = (invite) => (!invite || invite.onList ? "left" : invite.released ? "forAll" : "forOthers");

/**
 * What's left of a flavour for this visitor, in words: to pre-order, or once pre-orders have closed, at the table.
 * site/js/shop/popup-counts.js counts the same way as the page stays open.
 * @param {PublicPopup} v @param {PublicPopup["flavours"][number]} f @param {Share} share
 */
function leftText(v, f, share) {
  if (v.phase === "closed" || v.phase === "live") return f.atTable === 0 ? "Sold out" : `${f.atTable} left`;
  return f.left === 0
    ? "Sold out"
    : f[share] === 0
      ? share === "forAll"
        ? "All gone"
        : "Currently unavailable"
      : `${f[share]} left`;
}

/** Only the slices kept for the priority list are left. @param {PublicPopup} v */
const onlyListLeft = (v) => v.flavours.some((f) => f.left > 0) && v.flavours.every((f) => f.forOthers === 0);

/**
 * The whole cake a flavour's slices come from: the photo that leads its page on the menu. One we have no photo of stays
 * under its cover.
 * @param {{ slug: string, name: string }} flavour @param {Listing[]} menu @param {string} sizes
 */
function flavourPhoto(flavour, menu, sizes) {
  const cover = photoOf(flavour, menu);
  return cover
    ? html`<span class="pop-cake">${photo(cover, "", sizes)}</span>`
    : html`<span class="pop-cake pop-cake--covered"><img src="${COVERED}" width="310" height="326" alt="" loading="lazy" decoding="async"></span>`;
}

const ANY_SLICE = "Every cake contains egg, dairy and gluten, and our kitchen handles nuts.";

/**
 * What a slice's link opens: its photo, what's in it and its allergens, in the menu's words. Only the description's
 * first paragraph, because Marina keeps notes on ordering a whole cake under it. A flavour the menu says nothing about
 * says so. site/js/shop/popup.js opens the sheet; without it the link leads to the allergens page.
 * @param {{ slug: string, name: string }} flavour @param {Listing[]} menu
 */
function sliceSheet(flavour, menu) {
  const listing = listingOf(flavour, menu);
  const about = listing?.description.trim().split(/\n\s*\n/)[0] ?? "";
  const nuts = listing ? nutsIn(listing) : "";
  return html`<template id="slice-about-${flavour.slug}" data-title="${flavour.name}">
    <div class="pop-sheet pop-slice">
      ${flavourPhoto(flavour, menu, "(min-width: 641px) 464px, 90vw")}
      ${about ? html`<p>${about}</p>` : ""}
      ${listing?.inside ? html`<p>${listing.inside}</p>` : ""}
      ${about || listing?.inside ? "" : html`<p>No description available. If you have an allergy, contact us before ordering.</p>`}
      <div class="pop-slice__allergens">
        ${nuts ? html`<p><strong>Contains nuts: ${nuts}.</strong></p>` : ""}
        <p>${listing?.allergens ? html`<strong>Allergens:</strong> ${listing.allergens}` : ANY_SLICE}</p>
      </div>
      <p class="pop-sheet__note"><a href="/allergens/">Allergen information</a> or <a href="/contact/">contact us</a>.</p>
    </div>
  </template>`;
}

/** What makes a link open a slice's sheet. @param {{ slug: string }} flavour */
const opensSlice = (flavour) => html`href="/allergens/" data-sheet="slice-about-${flavour.slug}"`;

/** The way to a slice's sheet from its row in the form. @param {{ slug: string, name: string }} flavour @param {Listing[]} menu */
const aboutSlice = (flavour, menu) =>
  html`<a class="pop-flavour__more" ${opensSlice(flavour)}>Ingredients<span class="visually-hidden">: ${flavour.name}</span></a>${sliceSheet(flavour, menu)}`;

/**
 * The slices to choose from. With one each, the whole row is the button; with more, each has a count. While nobody can
 * pre-order they are only a list, with nothing to press.
 * @param {PublicPopup} v @param {boolean} enabled @param {Listing[]} menu @param {Share} share
 */
function flavourRows(v, enabled, menu, share) {
  const canTake = (/** @type {PublicPopup["flavours"][number]} */ f) => f[share] > 0;
  const kept = (/** @type {PublicPopup["flavours"][number]} */ f) =>
    f.left > 0 && f[share] === 0 ? raw("data-kept") : "";
  if (!enabled)
    return html`<ul class="pop-flavours" id="pop-flavours">
  ${v.flavours.map(
    (f) => html`<li class="pop-flavour" data-slug="${f.slug}">
    ${flavourPhoto(f, menu, "56px")}
    <span class="pop-flavour__name">${f.name}</span>
    <span class="pop-flavour__left" data-left ${kept(f)}>${leftText(v, f, share)}</span>
    ${aboutSlice(f, menu)}
  </li>`,
  )}
</ul>`;
  if (v.perPersonMax === 1)
    return html`<ul class="pop-flavours" id="pop-flavours">
  ${v.flavours.map(
    (f) => html`<li class="pop-flavour pop-flavour--one" data-slug="${f.slug}">
    <input type="radio" name="slice" id="slice-${f.slug}" value="${f.slug}" aria-describedby="left-${f.slug}" autocomplete="off" ${canTake(f) ? "" : raw("disabled")}>
    ${flavourPhoto(f, menu, "56px")}
    <label class="pop-flavour__name" for="slice-${f.slug}">${f.name}</label>
    <span class="pop-flavour__left" id="left-${f.slug}" data-left ${kept(f)}>${leftText(v, f, share)}</span>
    ${aboutSlice(f, menu)}
    <span class="pop-flavour__mark" aria-hidden="true">${raw(icon("check"))}</span>
  </li>`,
  )}
</ul>`;
  return html`<ul class="pop-flavours" id="pop-flavours">
  ${v.flavours.map(
    (f) => html`<li class="pop-flavour" data-slug="${f.slug}">
    ${flavourPhoto(f, menu, "56px")}
    <span class="pop-flavour__name">${f.name}</span>
    <span class="pop-flavour__left" data-left ${kept(f)}>${leftText(v, f, share)}</span>
    ${aboutSlice(f, menu)}
    <div class="stepper stepper--sm" role="group" aria-label="${f.name} slices">
      <button class="stepper__btn" type="button" data-step="-1" aria-label="One fewer ${f.name}" aria-disabled="true">${raw(icon("minus"))}</button>
      <output class="stepper__value" data-qty>0</output>
      <button class="stepper__btn" type="button" data-step="1" aria-label="One more ${f.name}" aria-disabled="${String(!canTake(f))}">${raw(icon("plus"))}</button>
    </div>
  </li>`,
  )}
</ul>`;
}

/**
 * The flavours without counts or buttons, each opening its sheet: before this visitor can choose, and for pass holders
 * once there is nothing left to buy.
 * @param {PublicPopup} v @param {Listing[]} menu @param {Html | string} [facts]  The price and how to order, while there is something to order.
 * @param {Html | string} [after]
 */
const slicesShown = (
  v,
  menu,
  facts = "",
  after = "",
) => html`<section class="pop-slices" aria-labelledby="slices-title">
    <div class="pop-form__head">
      <h2 class="h2" id="slices-title">The slices</h2>
      ${facts && html`<p><strong>${rm(v.priceSen)}</strong> a slice</p>`}
    </div>
    ${facts}
    <ul class="pop-cakes">${v.flavours.map((f) => html`<li><a class="pop-cakes__slice" ${opensSlice(f)}>${flavourPhoto(f, menu, "(min-width: 900px) 280px, (min-width: 600px) 33vw, 50vw")}<span class="pop-cakes__more">${raw(icon("info"))}</span><span><span class="visually-hidden">View ingredients: </span>${f.name}</span></a>${sliceSheet(f, menu)}</li>`)}</ul>
    <p class="pop-in">${ANY_SLICE} Select a slice to view ingredients.</p>
    ${after}
    </section>`;

/** "About 60 slices": the day's slices to the nearest ten, because the bake can still change. @param {number} n */
const aboutSlices = (n) => (n < 20 ? `${n} slice${n === 1 ? "" : "s"}` : `About ${Math.round(n / 10) * 10} slices`);

/**
 * What's coming and how to get it, before this visitor can choose slices: the flavours without counts or buttons, and
 * who goes first. The step happening now is marked.
 * @param {PublicPopup} v @param {PageOptions} options
 */
function comingUp(v, { invite = null, menu = [], slicesOnly = false }) {
  const w = v.waitlist;
  const early = v.phase === "early";
  const listNow = v.listOnly && !invite;
  // With no slices listed yet, the opening time may be only when she published. Then the waitlist comes first.
  const opens = v.preorders || (w && Date.parse(v.opensAt ?? "") > Date.parse(w.closesAt)) ? v.opensAt : null;
  /** `now`: the step to act on. `on`: it's happening, so it says Now. @type {{ name: string, when: string, now: boolean, on?: boolean }[]} */
  const steps = [];
  if (w && !invite)
    steps.push({
      name: "Join the waitlist",
      when:
        w.phase === "before"
          ? `Opens ${shortMoment(w.opensAt)}`
          : w.phase === "open"
            ? `Open until ${shortMoment(w.closesAt)}`
            : "Closed. Invitations are sent by email",
      now: w.phase !== "closed",
      on: w.phase === "open",
    });
  if (v.earlyFrom)
    steps.push({
      name: invite ? "Your early access" : "Priority list access",
      when: early
        ? `Until ${shortMoment(v.earlyUntil)}`
        : listNow
          ? "By invitation link"
          : `From ${shortMoment(v.earlyFrom)}`,
      // While others can still join the waitlist, that is the step for them.
      now: early || (listNow && !steps.some((s) => s.now)),
      on: early || listNow,
    });
  // Their emails go once early access is on, after the priority list's, for what it leaves, so there is no time to promise.
  if (v.earlyFrom && w && !invite)
    steps.push({
      name: "Invited guest access",
      when: "Waitlist invitations, by email",
      now: false,
    });
  steps.push(
    v.inviteOnly
      ? { name: "Pre-orders close", when: `${shortMoment(v.earlyUntil)}. By invitation only`, now: false }
      : {
          name: "Open to everyone",
          when: opens ? `From ${shortMoment(opens)}, while slices last` : "After the waitlist, while slices last",
          now: false,
        },
  );
  return html`<div class="pop-soon">
    ${
      v.flavours.length
        ? slicesShown(
            v,
            menu,
            html`<ul class="badges">
      <li>${raw(icon("slice"))}${aboutSlices(v.slices)}</li>
      <li>${raw(icon("person"))}${v.perPersonMax === 1 ? "One" : `Up to ${v.perPersonMax}`} each</li>
      <li>${raw(icon("bag"))}Pay online, collect at the pop-up</li>
    </ul>`,
            slicesOnly ? SLICES_ONLY : "",
          )
        : ""
    }
    <section class="pop-how" aria-labelledby="how-title">
    <h2 class="h2" id="how-title">How to order</h2>
    <ol class="pop-steps">
      ${steps.map((s) => html`<li class="pop-step" ${s.now ? raw('aria-current="step"') : ""}><strong>${s.name}${s.on ? html` <span class="pop-now">Now</span>` : ""}</strong><span>${s.when}</span></li>`)}
    </ol>
    ${early || listNow ? html`<p class="pop-soon__early">On the priority list${listNow ? "" : " or have five passport stamps"}? Open your invitation link or <a href="/account?next=popups/${v.id}">sign in to pre-order</a></p>` : ""}
    </section>
  </div>`;
}

/**
 * Below a pop-up that is full: the cakes, with no price and no steps to a slice. The hero says the rest (see fullNote).
 * @param {PublicPopup} v @param {PageOptions} options
 */
const onlyCakes = (v, { menu = [], slicesOnly = false }) =>
  html`<div class="pop-soon">${slicesShown(v, menu, "", slicesOnly ? SLICES_ONLY : "")}</div>`;

const SLICES_ONLY = html`<p class="pop-only"><strong>Slices only for this one.</strong> Whole cakes are coming soon.</p>`;

/**
 * What people ask, answered on the page so they needn't message. While the website shows just the pop-up, the menu's
 * Questions lead here.
 * @param {PublicPopup} v @param {PageOptions} options
 */
function questions(v, { cancelled, invite = null, slicesOnly = false }) {
  const over = cancelled || v.phase === "done";
  const withSlices = !over && v.flavours.length > 0 && (onlyCollecting(v) || !finished(v, invite));
  /** @type {[string, string | import("../http.js").Html][]} */
  const all = [
    ...(slicesOnly
      ? /** @type {[string, string][]} */ ([
          ["Can I order a whole cake?", "Not yet. Opening dates are announced on Instagram."],
        ])
      : []),
    ...(over || !v.preorders
      ? []
      : /** @type {[string, string][]} */ ([
          [
            "Can I buy without a pre-order?",
            v.walkins ? "Yes. Walk-ins are welcome while slices last." : "No. Slices are sold by pre-order only.",
          ],
          ["Can someone else collect my order?", "Yes. Forward them your pass link to present at collection."],
          ["What if I can’t collect?", NO_SHOW_POLICY],
        ])),
    [
      "What allergens do the cakes contain?",
      html`Every cake contains egg, dairy and gluten, and our kitchen handles nuts. ${withSlices ? "Select a slice above to view its ingredients. " : ""}Read our <a href="/allergens/">allergen information</a> before you order.`,
    ],
  ];
  return html`<section class="pop-questions" id="questions" aria-labelledby="questions-title">
    <h2 class="h2" id="questions-title">FAQ</h2>
    <div>${all.map(([q, a]) => html`<details class="acc"><summary>${q}</summary><p>${a}</p></details>`)}</div>
  </section>`;
}

/** @param {PublicPopup} v */
function windowPicker(v) {
  if (!v.windows.length) return "";
  const full = v.windows.every((w) => w.left === 0);
  return html`<fieldset class="slots" id="pop-windows">
  <legend class="field__label">Collection time</legend>
  <div class="slots__list">
    ${v.windows.map(
      (w) =>
        html`<label class="pick"><input type="radio" name="windowId" value="${w.id}" ${w.left === 0 ? raw("disabled") : ""} required><span>${timeRange({ startAt: new Date(w.startsAt), endAt: new Date(w.endsAt) })}<small class="pop-slot__left" data-window="${w.id}">${w.left === 0 ? "Full" : `${w.left} left`}</small></span></label>`,
    )}
  </div>
  <p class="notice" id="pop-full" ${full ? "" : raw("hidden")}>All collection times are full.${walkinsToo(v.walkins)}</p>
</fieldset>`;
}

/**
 * `link`: their personal link's values, which checkout asks for. `onList`: it's a place on the priority list, not a
 * waitlist invitation. `released`: neither, but the link sent to the whole waitlist when slices opened to all of it. `told`: Marina has let them in already, so they may choose before early access. `pass`: their paid pass's link, once
 * they've pre-ordered.
 * @typedef {{ name: string, email: string, phone: string, link: { w: string, k: string } | { p: string }, onList: boolean, released: boolean, told: boolean, pass: string | null }} Invitee
 */

/**
 * Whether this visitor has nothing more to order here: they've paid, and their invitation or place was for one
 * pre-order, or one slice is all anyone may have. So they see their pass and no form.
 * @param {PublicPopup} v @param {Invitee | null} [invite]
 */
const finished = (v, invite) => Boolean(invite?.pass) && (v.phase === "early" || v.perPersonMax === 1);

/**
 * For a buyer who went back from paying: their slices are held, and the counts below take them as gone.
 * site/js/shop/popup.js fills it in, because only that tab knows its checkout.
 */
const openCheckout = html`<div class="notice notice--action" id="pop-paying" role="status" hidden><p></p><a class="btn btn--ink">Complete payment</a></div>`;

/** @param {PublicPopup} v @param {PageOptions} options */
function preorderForm(v, { turnstileSiteKey, invite = null, menu = [] }) {
  const enabled = v.selling;
  return html`<form class="pop-form" id="pop-form" data-popup="${v.id}" data-price="${v.priceSen}" data-max="${v.perPersonMax}" data-opens="${shortMoment(v.opensAt)}" data-share="${shareOf(invite)}" ${invite && !invite.pass ? html`data-invitee="${JSON.stringify({ name: invite.name, email: invite.email, phone: invite.phone, link: invite.link })}"` : ""} novalidate>
  <div class="pop-form__head">
    <h2 class="h2">${enabled ? `Choose your ${sliceWord(v.perPersonMax)}` : "The slices"}</h2>
    <p><strong>${rm(v.priceSen)}</strong> a slice</p>
  </div>
  ${enabled ? html`<p class="pop-limit" id="pop-limit">${v.perPersonMax === 1 ? "One slice" : `Up to ${v.perPersonMax} slices`} per person.</p>` : ""}
  ${flavourRows(v, enabled, menu, shareOf(invite))}
  ${enabled ? windowPicker(v) : ""}
  <div class="pop-details" ${enabled ? "" : raw("hidden")}>
    <p class="saved" id="saved" hidden>Using saved details. <button class="link-btn" type="button" id="forget">Clear saved details</button></p>
    <div class="fields pop-fields">
      <div class="field">
        <label class="field__label" for="name">Name on the pass</label>
        <input class="input" id="name" name="name" autocomplete="name" autocapitalize="words" enterkeyhint="next" required maxlength="100" aria-describedby="name-error">
        <p class="field__error" id="name-error" hidden></p>
      </div>
      <div class="field">
        <label class="field__label" for="email">Email</label>
        <input class="input" id="email" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" required maxlength="254" aria-describedby="email-hint email-error email-suggest">
        <p class="field__hint" id="email-hint">Your pass will be sent to this address.</p>
        <p class="field__suggest" id="email-suggest" hidden></p>
        <p class="field__error" id="email-error" hidden></p>
      </div>
      <div class="field field--wide">
        <label class="field__label" for="phone">Phone</label>
        <input class="input" id="phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" enterkeyhint="done" required maxlength="30" placeholder="012 345 6789" aria-describedby="phone-hint phone-error">
        <p class="field__hint" id="phone-hint">Used to look up your pass at collection.</p>
        <p class="field__error" id="phone-error" hidden></p>
      </div>
    </div>
  </div>
  <ul class="pop-terms" ${enabled ? "" : raw("hidden")}>
    <li>${raw(icon("gift"))}<span>${BEARER_NOTE}</span></li>
    <li>${raw(icon("clock"))}<span>${NO_SHOW_POLICY}</span></li>
  </ul>
  ${enabled && botCheckWidget(turnstileSiteKey, { quiet: true, dark: true })}
  <div class="bar pay-bar" ${enabled ? "" : raw("hidden")}>
    <p class="notice notice--error" id="pop-error" role="alert" hidden></p>
    <p class="visually-hidden" role="status" id="pop-status"></p>
    <p class="bar__amount" id="pop-amount" hidden><strong id="pop-total"></strong><span id="pop-count"></span></p>
    <button class="btn btn--ink" id="pop-pay" type="submit" disabled>Select a slice</button>
  </div>
</form>`;
}

/**
 * Greets someone who opened the page from their waitlist invitation or priority-list link, by phase: what they can do now and until when.
 * Someone who hasn't paid is only greeted before and during pre-orders. After that, the page's own note says it all.
 * @param {PublicPopup} v @param {Invitee} invite
 */
function invitation(v, invite) {
  if (invite.pass)
    return html`<div class="pop-invite" role="note">
    <h2 class="h3">Pre-order confirmed</h2>
    <p>Present your pass at collection.</p>
    <p><a class="btn btn--ink" href="${invite.pass}">View pass</a></p>
  </div>`;
  if (invite.released) {
    const gone = v.selling && v.flavours.every((f) => f.forAll === 0);
    return html`<div class="pop-invite" role="note">
    <h2 class="h3">${gone ? "They’ve all gone" : "Ready, set, cake"}, ${invite.name}</h2>
    <p>${gone ? "Every slice we opened to the waitlist has been taken. Thank you for being here. If someone doesn’t finish paying, their slice comes back, so it’s worth another look in a few minutes." : "These slices are open to everyone on the waitlist, and whoever pays first gets them. Your details are pre-filled. Your link is valid for one pre-order."}</p>
  </div>`;
  }
  const keptFromThem = v.phase === "early" && !invite.onList && onlyListLeft(v);
  const when = keptFromThem
    ? html`Remaining slices are reserved for the priority list.${v.othersFrom ? html` More open to you from <strong>${shortMoment(v.othersFrom)}</strong>, if it leaves any. We’ll email you.` : v.inviteOnly ? "" : html` Unsold slices open to everyone <strong>${shortMoment(v.opensAt)}</strong>.`}`
    : v.phase === "early"
      ? html`Early access is open until <strong>${shortMoment(v.earlyUntil)}</strong>, while slices last.`
      : v.phase === "upcoming" && v.earlyFrom
        ? html`Early access opens <strong>${shortMoment(v.earlyFrom)}</strong>.`
        : v.phase === "upcoming"
          ? html`Pre-orders open <strong>${shortMoment(v.opensAt)}</strong>.`
          : html`Pre-orders are open to everyone, while slices last.`;
  return html`<div class="pop-invite" role="note">
    <h2 class="h3">${invite.onList ? "You’re on the priority list" : "You’re invited"}, ${invite.name}</h2>
    <p>${when} ${v.selling && !(keptFromThem && v.othersFrom) ? "Your details are pre-filled." : "Use this link again when access opens."} Your ${invite.onList ? "place" : "invitation"} is valid for one pre-order.</p>
  </div>`;
}

/**
 * @typedef {object} PageOptions
 * @property {string} turnstileSiteKey
 * @property {boolean} cancelled
 * @property {Invitee | null} [invite]
 * @property {Listing[]} [menu]  The shop's cakes, hidden ones too, whose names lead to each flavour's drawing and words.
 * @property {boolean} [slicesOnly]  The website shows just the pop-up, so the page says whole cakes aren't on sale.
 * @property {boolean} [early]  They said they have early access, so the form shows. Checkout still checks.
 */

/**
 * Whether this visitor can't choose slices yet: before pre-orders, and in early access without an invitation.
 * @param {PublicPopup} v @param {Pick<PageOptions, "invite" | "early">} options
 */
const waiting = (v, { invite, early }) => v.phase === "upcoming" || (v.phase === "early" && !invite && !early);

/** Whether the page is asking them to join the waitlist. @param {PublicPopup} v @param {PageOptions} options */
const joinable = (v, options) =>
  !options.cancelled && !options.invite && waiting(v, options) && v.waitlist !== null && v.waitlist.phase !== "closed";

/**
 * Whether the pop-up is full for this visitor: only invited people may order, no slices are kept for walk-ins, and its
 * waitlist has closed or the slices have gone. Without a waitlist, it is by invitation until then, not full.
 * @param {PublicPopup} v @param {PageOptions} options
 */
export const isFull = (v, options) =>
  !options.cancelled &&
  !options.invite &&
  v.inviteOnly &&
  !v.walkins &&
  !joinable(v, options) &&
  ((v.waitlist && waiting(v, options)) || v.phase === "sold_out" || onlyCollecting(v));

/**
 * Whether there is nothing here for this visitor to buy, now or later, so the page offers them the next pop-up instead.
 * @param {PublicPopup} v @param {PageOptions} options
 */
const missed = (v, options) =>
  !options.cancelled &&
  !options.invite?.pass &&
  (isFull(v, options) ||
    onlyCollecting(v) ||
    v.phase === "done" ||
    (v.inviteOnly && !options.invite && waiting(v, options)));

/** Whether a phone has a bar pinned to the bottom: Pay, Join the waitlist, or the next pop-up. @param {PublicPopup} v @param {PageOptions} options */
export const hasBar = (v, options) =>
  !options.cancelled &&
  (joinable(v, options) || missed(v, options) || (v.selling && !waiting(v, options) && !finished(v, options.invite)));

/** The way to hear about the next pop-up, in the same place. @param {PublicPopup} v @param {PageOptions} options */
function nextBar(v, options) {
  const [what, how] = isFull(v, options)
    ? v.waitlist
      ? ["We’re full", "waitlist closed"]
      : ["This pop-up", "is full"]
    : v.phase === "done"
      ? ["This pop-up", "has ended"]
      : ["Pre-orders", onlyCollecting(v) ? "are finished" : "are by invitation"];
  return html`<div class="bar join-bar">
        <p class="bar__amount"><strong>${what}</strong><span>${how}</span></p>
        <a class="btn btn--ink" href="/account/news">Email me next time</a>
      </div>`;
}

/**
 * Says kindly that the pop-up is full and offers the next one. It never promises a place at it: the priority list is
 * the people Marina adds, with slices reserved for them. Anyone invited who came without their link still finds the way in.
 * @param {PublicPopup} v @param {PageOptions} options
 */
function fullNote(v, options) {
  const thanks = v.waitlist
    ? "Thank you to everyone who joined the waitlist. It’s now closed, and every slice is sold or set aside for invited guests."
    : onlyCollecting(v)
      ? "Thank you for all the support. Pre-orders are closed, and no slices will be on sale on the day."
      : "Thank you for all the support. Every slice is sold or set aside for invited guests.";
  const early = v.phase === "early";
  const invited =
    early || v.listOnly
      ? html`On the priority list${early ? ", invited, or have five passport stamps" : " or invited"}? Open your invitation link or <a href="/account?next=popups/${v.id}">sign in to order</a> by ${shortMoment(v.earlyUntil)}.`
      : v.phase === "upcoming" && v.earlyFrom
        ? html`Already invited? You can order from ${shortMoment(v.earlyFrom)}.`
        : "";
  return html`<div class="pop-full" role="note">
        <h2 class="h3">This pop-up is full</h2>
        <p>${thanks}</p>
        <p>Leave your email and you’ll be among the first to hear about the next one.</p>
        ${nextBar(v, options)}
        ${invited && html`<p class="pop-full__invited">${invited}</p>`}
      </div>`;
}

/** The way onto the waitlist, beside the details on a wide screen and pinned to the bottom of a phone's. @param {PublicPopup} v */
function joinBar(v) {
  const w = v.waitlist;
  if (!w) return "";
  const open = w.phase === "open";
  return html`<div class="bar join-bar" ${open ? html`data-waitlist-id="${w.id}"` : ""}>
        <p class="bar__amount"><strong>Waitlist</strong><span>${open ? `open until ${dayMonth(w.closesAt)}` : `opens ${dayMonth(w.opensAt)}`}</span></p>
        <a class="btn btn--ink" href="${w.url}">${open ? "Join the waitlist" : "View waitlist"}</a>
      </div>`;
}

/**
 * When and where, as two rows to tap: the date opens the ways to keep it, the place opens its map. Each is a link that
 * works alone, and site/js/shop/popup.js opens the sheet kept beside it instead. Once the pop-up is over they only say.
 * @param {PublicPopup} v @param {boolean} over
 */
function whenAndWhere(v, over) {
  const startAt = new Date(v.start);
  const endAt = new Date(v.end);
  const day = `${format.weekday.format(startAt)} ${format.dayOfMonth.format(startAt)} ${format.month.format(startAt)}`;
  const time = timeRange({ startAt, endAt });
  const logo = venueLogo(v.venue);
  const [weekday, date, month] = [format.weekday, format.dayOfMonth, format.month].map((f) => f.format(startAt));
  const leaf = html`<span class="pop-leaf" aria-hidden="true"><span>${month.slice(0, 3)}</span><b>${date}</b></span>`;
  const place = logo
    ? html`<img class="pop-fact__logo" src="${logo}" width="136" height="136" alt="">`
    : html`<span class="pop-fact__icon">${raw(icon("pin"))}</span>`;
  /**
   * @param {{ term: string, art: import("../http.js").Html, title: string, detail: string, action: string, href: string, sheet: string, attrs?: import("../http.js").Html }} row
   */
  const row = ({ term, art, title, detail, action, href, sheet, attrs }) => {
    const words = html`${art}<span class="pop-fact__words"><span class="visually-hidden">${term}: </span><strong>${title}</strong><span>${detail}</span></span>`;
    return over
      ? html`<li class="pop-fact">${words}</li>`
      : html`<li><a class="pop-fact" href="${href}" data-sheet="${sheet}" ${attrs ?? ""}>${words}<span class="pop-fact__action">${action}</span></a></li>`;
  };
  return html`${row({ term: "When", art: leaf, title: day, detail: time, action: "Add to calendar", href: `/popups/${v.id}/calendar.ics`, sheet: "sheet-when" })}
        ${row({ term: "Where", art: place, title: v.venue, detail: v.area, action: "View map", href: mapsUrl(v), sheet: "sheet-where", attrs: external })}
        ${
          over
            ? ""
            : html`<li hidden><template id="sheet-when" data-title="Add to calendar">
          <div class="pop-sheet">
            <div class="pop-sheet__date"><span>${weekday}</span><b>${date} ${month}</b><span>${time}</span></div>
            <p class="pop-sheet__note">${v.venue}, ${v.area}. Adding this event doesn’t reserve a slice.</p>
            <div class="sheet__actions">
              <a class="btn btn--ink" href="${googleCalendarUrl({ title: v.title, startAt, endAt, venue: v.venue, area: v.area }, { siteName: "Baked in Chelsea", pageUrl: `https://bakedinchelsea.com/popups/${v.id}` })}" ${external}>Google Calendar</a>
              <a class="btn" href="/popups/${v.id}/calendar.ics">Apple, Outlook or other</a>
            </div>
          </div>
        </template>
        <template id="sheet-where" data-title="${v.venue}">
          <div class="pop-sheet">
            <p class="pop-sheet__note">${v.area}</p>
            <iframe class="pop-map" src="${mapEmbedUrl(v)}" title="Map of ${v.venue}" referrerpolicy="no-referrer" allowfullscreen></iframe>
            <div class="sheet__actions"><a class="btn btn--ink" href="${mapsUrl(v)}" ${external}>Open in Google Maps<span class="visually-hidden"> (opens in a new tab)</span></a></div>
          </div>
        </template></li>`
        }`;
}

/** @param {PublicPopup} v @param {PageOptions} options */
export function popupPage(v, options) {
  const { cancelled, invite = null } = options;
  const soon = waiting(v, options);
  const start = new Date(v.start);
  const live = v.phase === "live";
  const state = cancelled ? "Cancelled" : live ? "On now" : v.phase === "done" ? "Past pop-up" : "";
  /** @param {IconName} name @param {string} term @param {string | import("../http.js").Html} detail */
  const fact = (name, term, detail) =>
    html`<li class="pop-fact"><span class="pop-fact__icon">${raw(icon(name))}</span><span class="pop-fact__words"><span class="visually-hidden">${term}: </span><span>${detail}</span></span></li>`;
  return html`<article class="pop" data-popup="${v.id}" data-phase="${v.phase}" ${v.asList ? raw("data-for-list") : ""} data-waitlist="${v.waitlist?.phase ?? ""}">
  <header class="pop-hero">
    <div class="pop-hero__art ${isPoster(v.cover) ? "pop-hero__art--poster" : ""}">
      ${v.cover ? photo(v.cover, posterWords(v.cover), "(max-width: 899px) 100vw, 620px", { eager: true }) : scene({ room: "blush", cake: "red-velvet-rose", title: [`${format.weekday.format(start)},`, `${format.dayOfMonth.format(start)} ${format.month.format(start)}.`], wide: false, heading: "p", evening: true })}
    </div>
    <div class="pop-hero__text">
      ${state ? html`<p class="tag ${live ? "tag--live" : ""}">${state}</p>` : ""}
      <h1 class="h1">${v.title}</h1>
      <ul class="pop-facts">
        ${whenAndWhere(v, cancelled || v.phase === "done")}
        ${v.notes.map((n) => fact(n.icon, "Note", n.text))}
        ${v.partners.map((p) => fact(p.icon, "With", html`${p.label} <a href="${p.url}" ${external}><strong>@${p.handle}</strong></a>`))}
      </ul>
      ${joinable(v, options) ? joinBar(v) : isFull(v, options) ? fullNote(v, options) : missed(v, options) ? nextBar(v, options) : ""}
    </div>
  </header>

  ${
    cancelled
      ? html`<div class="notice"><p><strong>This pop-up is cancelled.</strong> Pass holders have been emailed refund details.</p></div>`
      : v.phase === "done"
        ? html`<div class="notice"><p>This pop-up has ended. Upcoming pop-ups are announced on Instagram.</p></div>`
        : v.preorders || joinable(v, options)
          ? html`<section class="pop-sale" aria-labelledby="sale-title">
    <h2 class="visually-hidden" id="sale-title">Pre-order</h2>
    ${invite && (invite.pass || v.selling || v.phase === "upcoming") ? invitation(v, invite) : ""}
    ${soon ? (isFull(v, options) ? onlyCakes(v, options) : comingUp(v, options)) : html`<div id="pop-note">${invite && v.phase === "early" ? "" : salesNote(v, invite?.pass ? null : invite)}</div>`}
    ${live && v.walkins ? html`<p class="pop-table" id="pop-table" ${v.atTable > 0 ? "" : raw("hidden")}><span data-at-table>${v.atTable}</span> slices available on-site now.</p>` : ""}
    ${
      onlyCollecting(v)
        ? html`<div class="pop-soon">${slicesShown(v, options.menu ?? [])}</div>`
        : soon || finished(v, invite)
          ? ""
          : html`${openCheckout}${preorderForm(v, options)}`
    }
  </section>`
          : html`<div class="notice"><p><strong>Walk-in only.</strong> Pre-orders aren’t available. Slices are sold on-site while they last.</p></div>`
  }

  ${questions(v, options)}
</article>`;
}

// ---- The pass ----

/**
 * @param {{ popup: Popup, pass: Pass, link: string, passport: Passport, now: Date, justPaid?: boolean }} p
 *   justPaid: they've come from paying, so the page says it worked before it shows the ticket.
 */
export function passPage({ popup, pass, link, passport, now, justPaid = false }) {
  const stage = passStage(pass, popup, now);
  const window = windowText(popup, pass.windowId);
  const showCode = stage === "ready" || stage === "collected";
  const awake = {
    from: new Date(Date.parse(popup.startsAt) - DOOR_GRACE_MS).toISOString(),
    until: new Date(Date.parse(popup.endsAt) + DOOR_GRACE_MS).toISOString(),
  };
  return html`<article class="pass" data-stage="${stage}" data-pass="${pass.id}" data-awake-from="${awake.from}" data-awake-until="${awake.until}">
  ${
    justPaid && stage === "ready"
      ? html`<div class="pass__in" role="note">
    <p class="h2">Order confirmed</p>
    <p>Your ${sliceWord(pass.slices)} ${pass.slices === 1 ? "is" : "are"} reserved. Your pass is below and has been sent to your email.</p>
  </div>`
      : ""
  }
  <div class="pass__card">
    <header class="pass__head">
      <img src="/assets/brand/wordmark-icing.svg" width="587" height="93" alt="Baked in Chelsea">
      <h1 class="h1">${popup.title}</h1>
      <p class="pass__when">${whenText(popup)}</p>
    </header>
    <div class="pass__stub">
    ${
      showCode
        ? html`<div class="pass__qr ${stage === "collected" ? "is-used" : ""}">${raw(qrSvg(link, { label: `Pass ${pass.id}` }))}${stage === "collected" ? html`<span class="pass__used">Collected ${pass.collectedAt ? clock(pass.collectedAt) : ""}</span>` : ""}</div>`
        : ""
    }
    <p class="pass__code"><span class="visually-hidden">Pass code </span>${pass.id}</p>
    <p class="pass__name h2">${pass.name}</p>
    </div>
    <ul class="pass__slices">
      ${pass.lines.map((l) => html`<li><span class="pass__qty">${l.qty}</span> ${l.name}</li>`)}
    </ul>
    <dl class="pass__facts">
      ${window ? html`<div><dt>Collect</dt><dd>${window}</dd></div>` : ""}
      <div><dt>Where</dt><dd>${popup.venue}<br><span class="muted">${popup.area}</span></dd></div>
    </dl>
  </div>

  ${stage === "pay" ? html`<div class="notice notice--action"><p>Your ${sliceWord(pass.slices)} ${pass.slices === 1 ? "is" : "are"} held until ${shortMoment(pass.holdUntil)}. Complete payment to receive your pass.</p>${pass.paymentUrl ? html`<a class="btn btn--ink" href="${pass.paymentUrl}">Pay now</a>` : ""}</div>` : ""}
  ${stage === "lapsed" ? html`<div class="notice"><p><strong>This checkout expired.</strong> No payment was taken. <a href="/popups/${popup.id}">Pre-order again</a> while slices last.</p></div>` : ""}
  ${stage === "cancelled" ? html`<div class="notice"><p><strong>This pass is cancelled.</strong> If you paid, refund details have been sent by email.</p></div>` : ""}
  ${stage === "missed" ? html`<div class="notice"><p><strong>Not collected.</strong> This pop-up has ended. ${NO_SHOW_POLICY}</p></div>` : ""}
  ${
    stage === "ready"
      ? html`<div class="pass__help">
    <p><strong>Present this pass at collection.</strong> It’s also available offline.</p>
    <p>${BEARER_NOTE}</p>
  </div>`
      : ""
  }
  ${stage === "collected" ? html`<p class="pass__thanks">${raw(icon("slice"))}Collected. A stamp has been added to your passport.</p>` : ""}

  <p class="pass__links">
    <a class="btn" href="${mapsUrl(popup)}" ${external}>Directions<span class="visually-hidden"> (opens in a new tab)</span></a>
    ${stage === "ready" ? html`<a class="btn" href="/pass/${pass.id}/calendar.ics?k=${pass.accessKey}">Add to calendar</a>` : ""}
  </p>

  ${stage === "ready" || stage === "collected" ? passportCard(passport) : ""}
</article>`;
}
