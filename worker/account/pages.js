// @ts-check
// Markup for signing in, the account and a receipt. site/js/shop/account.js brings them to life.

import { icon } from "../../site/js/icons.js";
import { qrSvg } from "../../site/js/qr.js";
import { pointsText, worthSen } from "../../site/js/shop/points.js";
import { dayMonthYear, fullMoment, isDate, longDate, shortMoment, todayInMalaysia } from "../domain/dates.js";
import { rm } from "../domain/money.js";
import { CONFIRMED, orderAgain, STATUSES } from "../domain/order.js";
import { BEARER_NOTE, passStage, sliceWord } from "../domain/popup.js";
import { slotText } from "../domain/settings.js";
import { waitlistPhase } from "../domain/waitlist.js";
import { passUrl, whenText, windowText } from "../emails/popups.js";
import { placeUrl } from "../emails/priority.js";
import { answersUrl, inviteUrl, shareOnWhatsApp, shareUrl } from "../emails/waitlist.js";
import { html, raw } from "../http.js";
import { botCheckWidget } from "../shop/layout.js";
import { codeForm, passportCard } from "../shop/member.js";
import { datesCard } from "./dates.js";

/** @typedef {import("../http.js").Html} Html */
/** @typedef {import("../db/accounts.js").AccountOrder} AccountOrder */
/** @typedef {import("../db/accounts.js").AccountRecords} AccountRecords */
/** @typedef {import("../db/accounts.js").AccountRequest} AccountRequest */
/** @typedef {import("../db/accounts.js").AccountSignup} AccountSignup */
/** @typedef {import("../domain/catalog.js").Product} Product */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("../popups/live.js").PublicPopup} PublicPopup */
/** @typedef {AccountOrder & { popup: NonNullable<AccountOrder["popup"]> }} AccountPass */

const DAY_MS = 24 * 60 * 60_000;
/** How long a request without a readable day stays on the page. */
const REQUEST_DAYS = 60;

// ---- Signing in ----

/**
 * The box for the code once one is on its way to `sentTo`, else the box for the email it goes to.
 * @param {{ sentTo: string | null, email?: string, error?: string, note?: string, query?: string, turnstileSiteKey: string }} v
 *   `note`: something to know first. `query`: where to go once signed in, as "?next=…", or "".
 */
export function signInPage({ sentTo, email = "", error = "", note = "", query = "", turnstileSiteKey }) {
  const said = note && html`<p class="notice" role="status">${note}</p>`;
  if (sentTo)
    return html`<article class="acct acct--slim">
  <h1 class="h1">Check your email</h1>
  <p class="lede">We’ve sent a 6-digit code to <strong class="acct__email">${sentTo}</strong>. It works for 15 minutes, in this browser.</p>
  ${said}
  ${codeForm(error, query)}
  <p class="muted">Nothing there? Check your spam folder, or <a href="/account?new${query.replace("?", "&")}">get a new code</a>.</p>
</article>`;
  return html`<article class="acct acct--slim">
  <h1 class="h1">Your account</h1>
  ${said}
  <p class="lede">Your waitlist place, passes and orders. There’s no password: we email you a code.</p>
  <form class="acct__sign-in" action="/account/sign-in${query}" method="post">
    <label class="field__label" for="email">Email</label>
    <input class="input" id="email" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" required maxlength="254" value="${email}" aria-describedby="email-hint email-error" ${error ? raw('aria-invalid="true"') : ""}>
    <p class="field__hint" id="email-hint">The one you joined or ordered with.</p>
    <p class="field__error" id="email-error" role="alert" ${error ? "" : raw("hidden")}>${error}</p>
    ${botCheckWidget(turnstileSiteKey, { quiet: true, dark: true })}
    <button class="btn btn--ink" type="submit">Email me a code</button>
  </form>
</article>`;
}

// ---- The account ----

/** @param {AccountOrder} o @returns {o is AccountPass} */
const isPass = (o) => o.kind === "popup" && o.popup !== null;

/** What this person could take of a flavour. Only a place on the priority list can take the slices kept for it. @param {PublicPopup["flavours"][number]} f @param {boolean} onList */
const leftFor = (f, onList) => (onList ? f.left : f.forOthers);

/**
 * @param {{ email: string, name: string, records: AccountRecords, popups: PublicPopup[], settings: Settings,
 *   menu: Product[] | null, points: import("../db/points.js").PointsAccount,
 *   occasions: import("../db/occasions.js").Occasion[],
 *   passport: import("../shop/member.js").Passport, stampsPhone: string | null, siteUrl: string, now: Date }} v
 *   `menu`: the cakes on sale, or null while the website shows just the pop-up. `stampsPhone`: the number their stamps
 *   are under, when it isn't the one their details would fill in.
 */
export function accountPage({
  email,
  name,
  records,
  popups,
  settings,
  menu,
  points,
  occasions,
  passport,
  stampsPhone,
  siteUrl,
  now,
}) {
  const { signups, orders, requests } = records;
  const passes = orders.filter(isPass);
  const unpaid = orders.filter((o) => o.status === "pending_payment");
  const ready = passes.filter((p) => passStage(p, p.popup, now) === "ready");
  const bought = new Set(passes.filter((p) => CONFIRMED.includes(p.status)).map((p) => p.popup.id));

  /** What is theirs before what is open to everyone. @type {Html[]} */
  const theirs = [];
  /** @type {Html[]} */
  const offers = [];
  /** Pop-ups with a card or a pass, whose waitlist has nothing left to say. */
  const settled = new Set(bought);
  const joined = new Set(signups.map((s) => s.waitlist.popupId));
  for (const v of popups) {
    if (bought.has(v.id)) continue;
    const way = wayIn(v, records, passport);
    // Once pre-orders have opened to everyone, or gone, no more invitations go out, so the pop-up's own card takes over.
    const invitesOver = v.phase !== "upcoming" && v.phase !== "early";
    if (!way && v.phase !== "open" && !(invitesOver && joined.has(v.id))) continue;
    settled.add(v.id);
    (way ? theirs : offers).push(popupCard(v, way, stampsPhone));
  }
  const waiting = signups.filter(({ waitlist: w }) => {
    if (w.popupOver || (w.popupId && settled.has(w.popupId))) return false;
    // One that was never for a pop-up is let go a month after it closes.
    return w.popupId !== null || now.getTime() < Date.parse(w.closesAt) + 30 * DAY_MS;
  });
  const current = [
    ...unpaid.map(unpaidCard),
    ...orders.filter(isComing).map((o) => cakeCard(o, settings)),
    ...ready.map((p) => passCard(p, siteUrl)),
    ...requests.filter((r) => isCurrent(r, now)).map(requestCard),
    ...theirs,
    ...waiting.map((s) => waitlistCard(s, popups.find((v) => v.id === s.waitlist.popupId) ?? null, siteUrl, now)),
    ...offers,
  ];
  const paid = orders.filter((o) => o.status !== "pending_payment");
  // Nothing at all is under this email, so it may not be the one they used.
  const unknown = ![signups, orders, requests, occasions].some((list) => list.length) && !records.placeId;
  const home = html`<p><a class="btn btn--ink" href="${menu ? "/shop" : "/"}">${menu ? "See the cakes" : "See what’s on"}</a></p>`;

  return html`<article class="acct">
  <header class="acct__head">
    <h1 class="h1">${name ? `Hello, ${name}.` : "Your account"}</h1>
    <div class="acct__who">
      <p class="acct__email">${email}</p>
      <a class="link-btn" href="/account/details">My details</a>
      <form action="/account/sign-out" method="post"><button class="link-btn" type="submit">Sign out</button></form>
    </div>
  </header>
  ${unknown ? html`<div class="acct-card"><h2 class="h3">Nothing here yet</h2><p>We have no waitlist place or order under <strong class="acct__email">${email}</strong>. If you used another email, sign out and sign in with that one.</p>${current.length ? "" : home}</div>` : ""}
  ${
    current.length
      ? html`<div class="acct__now">${current}</div>`
      : unknown
        ? ""
        : html`<div class="acct-card"><h2 class="h3">Nothing coming up</h2><p>${menu ? "Your next cake will show here, from the day you order it to the day you collect." : "When there’s a pop-up to join, it’s on our home page first."}</p>${home}</div>`
  }
  ${settings.points.on ? pointsCard(points, settings.points) : ""}
  ${!settings.points.on || passport.stamps > 0 ? passportCard(passport) : ""}
  ${menu || occasions.length ? datesCard(occasions, now) : ""}
  <section class="acct__orders" aria-labelledby="orders-title">
    <h2 class="h3" id="orders-title">Orders and receipts</h2>
    ${
      paid.length
        ? html`<ul>${paid.map((o) => orderRow(o, menu, now))}</ul>`
        : html`<p class="muted">Your orders and their receipts will be here.</p>`
    }
  </section>
</article>`;
}

/** What changed a balance, as its owner reads it. Marina's reason stays with her. @param {import("../db/points.js").PointsEntry} e */
const pointsLine = (e) =>
  ({
    earned: `Order ${e.orderId}`,
    spent: `Used on order ${e.orderId}`,
    adjusted: e.points > 0 ? "From Marina" : "Taken off by Marina",
    expired: "Ran out",
  })[e.kind];

/**
 * Their points, always with what they're worth, and how they got there.
 * @param {import("../db/points.js").PointsAccount} p @param {Settings["points"]} rules
 */
function pointsCard(p, rules) {
  const each = rules.perTen === 10 ? "1 point for every RM1" : `${pointsText(rules.perTen)} for every RM10`;
  return html`<section class="acct-card acct-points" aria-labelledby="points-title">
  <p class="label" id="points-title">Your points</p>
  <h2 class="h2">${p.balance > 0 ? `${pointsText(p.balance)}, ${rm(worthSen(p.balance))} off` : p.history.length ? "No points left" : "No points yet"}</h2>
  <p>${p.balance > 0 ? "Use them at checkout on your next cake." : `You get ${each} you pay, added when you collect. Use them at checkout for money off a cake.`}${p.coming ? html` You’ll get <strong>${pointsText(p.coming)}${p.balance > 0 ? " more" : ""}</strong> when you collect what you’ve ordered.` : ""}</p>
  ${p.lastsUntil ? html`<p class="muted small">They last until ${dayMonthYear(p.lastsUntil)}. Collect another order before then to keep them going.</p>` : ""}
  ${
    p.history.length
      ? html`<details class="acc"><summary>Points history</summary>
    <ul class="acct-left">${p.history.map((e) => html`<li><span>${pointsLine(e)}<br><span class="muted small">${dayMonthYear(e.at)}</span></span><span>${e.points > 0 ? "+" : "−"}${Math.abs(e.points).toLocaleString("en-MY")}</span></li>`)}</ul>
  </details>`
      : ""
  }
</section>`;
}

/**
 * How this person may order before everyone else, and the page that lets them: their invitation, their place on the
 * priority list, or a full passport. In the order checkout uses them. An invitation stays unsaid until early access
 * opens, as its email does: until then Marina can take it back and they never hear of it.
 * @typedef {{ label: string, link: string, onList: boolean, once: string, stamps?: boolean }} WayIn  `stamps`: by the passport.
 * @param {PublicPopup} v @param {AccountRecords} records @param {import("../shop/member.js").Passport} passport
 * @returns {WayIn | null}
 */
function wayIn(v, { signups, placeId }, passport) {
  const signup = v.phase === "upcoming" ? null : signups.find((s) => s.invitedTo === v.id);
  if (signup) return { label: "You’re invited", link: inviteUrl("", signup, v.id), onList: false, once: "invitation" };
  if (!v.earlyFrom) return null;
  if (placeId) return { label: "On the priority list", link: placeUrl("", placeId, v.id), onList: true, once: "place" };
  if (passport.rewards > 0)
    return { label: "Five stamps", link: `${v.url}?early`, onList: false, once: "early access", stamps: true };
  return null;
}

/**
 * A pop-up they can order from, now or soon, with what is left. The counts stay fresh while the page is open.
 * @param {PublicPopup} v @param {WayIn | null} way @param {string | null} stampsPhone  See accountPage.
 */
function popupCard(v, way, stampsPhone) {
  const onList = way?.onList ?? false;
  const choosing = v.phase === "early" || v.phase === "open";
  // Once it's open to everyone, nothing is kept for the list any more.
  const left = v.flavours.reduce((n, f) => n + leftFor(f, onList), 0);
  const word = sliceWord(v.perPersonMax);
  const when =
    v.phase === "upcoming"
      ? html`Your early access opens <strong>${shortMoment(v.earlyFrom)}</strong>, before everyone else.`
      : v.phase === "early"
        ? html`Your early access is open until <strong>${shortMoment(v.opensAt)}</strong>, while slices last.`
        : v.phase === "open"
          ? html`Pre-orders are open to everyone${v.cutoffAt ? html` until <strong>${shortMoment(v.cutoffAt)}</strong>` : ""}, while slices last.`
          : v.phase === "sold_out"
            ? "Pre-orders are sold out. Walk-ins are welcome while slices last."
            : "Pre-orders are closed. Walk-ins are welcome while slices last.";
  return html`<section class="acct-card acct-card--blush" data-popup="${v.id}" data-phase="${v.phase}" ${onList ? raw("data-on-list") : ""}>
  <p class="label">${way?.label ?? (v.phase === "open" ? "Open now" : v.phase === "live" ? "On now" : "Walk-ins welcome")}</p>
  <h2 class="h2">${v.title}</h2>
  <p>${whenText({ startsAt: v.start, endsAt: v.end })}<br>${v.venue}, ${v.area}</p>
  <p>${when}</p>
  ${way?.stamps && stampsPhone && (v.phase === "upcoming" || v.phase === "early") ? html`<p>Your stamps are under <strong>${stampsPhone}</strong>, so order with that number to use your early access.</p>` : ""}
  ${
    choosing
      ? html`<ul class="acct-left" aria-label="Slices left">${v.flavours.map((f) => html`<li><span>${f.name}</span><span data-slug="${f.slug}">${leftFor(f, onList) ? `${leftFor(f, onList)} left` : "None left"}</span></li>`)}</ul>`
      : ""
  }
  <p class="acct-card__actions"><a class="btn btn--ink" href="${way?.link ?? v.url}">${choosing && left > 0 ? `Choose my ${word}` : "See the pop-up"}</a> ${choosing ? html`<span class="acct-card__price">${rm(v.priceSen)} a slice</span>` : ""}</p>
  ${way && choosing ? html`<p class="muted small">Slices go to whoever pays first. Your ${way.once} is for one pre-order.</p>` : ""}
</section>`;
}

/** @param {AccountSignup} s @param {PublicPopup | null} popup @param {string} siteUrl @param {Date} now */
function waitlistCard(s, popup, siteUrl, now) {
  const open = waitlistPhase(s.waitlist, now) === "open";
  const everyone = popup?.opensAt && Date.parse(popup.opensAt) > now.getTime() ? popup.opensAt : null;
  if (s.declined)
    return html`<section class="acct-card">
  <p class="label">${s.waitlist.title} waitlist</p>
  <h2 class="h2">Not this time</h2>
  <p>We couldn’t invite you to this one. ${everyone ? html`Any slices left go on sale to everyone <strong>${shortMoment(everyone)}</strong>.` : "Any slices left go on sale to everyone."}</p>
  ${popup ? html`<p><a class="btn" href="${popup.url}">See the pop-up</a></p>` : ""}
</section>`;
  // Anyone could have typed this email with a name and phone of their own, so its owner says whether it was them.
  if (!s.confirmed)
    return html`<section class="acct-card">
  <p class="label">${s.waitlist.title} waitlist</p>
  <h2 class="h2">Was this you?</h2>
  <p>Someone joined with this email as <strong>${s.name}</strong>, ${s.phone}. If it was you, say so and it counts in your favour when we choose.</p>
  <form action="/account/signup" method="post"><input type="hidden" name="id" value="${s.id}"><p class="acct-card__actions"><button class="btn btn--ink" type="submit">Yes, that’s me</button>${open ? html`<a href="${answersUrl("", s)}">Change the answers</a>` : ""}</p></form>
</section>`;
  const share = shareUrl(siteUrl, s);
  return html`<section class="acct-card">
  <p class="label">${s.waitlist.title}</p>
  <h2 class="h2">You’re on the waitlist</h2>
  <p>${
    open
      ? html`It closes <strong>${shortMoment(s.waitlist.closesAt)}</strong>. It isn’t first come, first served: we read every answer.`
      : "The waitlist has closed, and we’re reading every answer."
  } If you’re invited, we’ll email you, and you can choose your slice here before everyone else.</p>
  ${
    open
      ? html`<div class="acct-share">
    <p><strong>Want a better chance?</strong> Each friend who joins with your link and confirms their email moves you up, for up to three friends.</p>
    <p class="acct-card__actions"><a class="btn btn--ink" href="${shareOnWhatsApp(s.waitlist, share)}" target="_blank" rel="noopener">Share on WhatsApp</a><button class="btn" type="button" data-copy="${share}">Copy link</button></p>
  </div>
  <p><a href="${answersUrl("", s)}">Change my answers</a></p>`
      : ""
  }
</section>`;
}

/** @param {AccountOrder} o */
const pageOf = (o) => (o.kind === "popup" ? passUrl("", o) : `/order/${o.id}?k=${o.accessKey}`);

/**
 * An order waiting to be paid. Checkout needs no sign-in, so a stranger can place one with this email: it says whose
 * details it carries, unless it is Marina's own quote.
 * @param {AccountOrder} o
 */
const unpaidCard = (o) => html`<section class="acct-card acct-card--blush">
  <h2 class="h3">Finish paying</h2>
  <p>${o.what}, ${rm(o.totalSen)}. Held until <strong>${shortMoment(o.holdUntil)}</strong>.</p>
  ${o.kind === "custom" ? "" : html`<p class="muted small">Placed as <strong>${o.name}</strong>, ${o.phone}. If that wasn’t you, don’t pay: it will let go by itself.</p>`}
  <p><a class="btn btn--ink" href="${pageOf(o)}">Finish paying</a></p>
</section>`;

/** A cake paid for and not yet collected. @param {AccountOrder} o */
const isComing = (o) => o.kind !== "popup" && CONFIRMED.includes(o.status) && o.status !== "collected";

/** @param {AccountOrder} o @param {Settings} settings */
const cakeCard = (o, settings) => html`<section class="acct-card acct-card--blush">
  <p class="label">${o.status === "ready" ? STATUSES.ready.label : o.status === "baking" ? "In the kitchen" : "Your cake is booked"}</p>
  <h2 class="h2">${longDate(o.pickupDate)}</h2>
  <p>Collect ${slotText(settings, { pickupSlot: o.windowId, pickupSlotLabel: o.slotLabel })}<br>${settings.pickupAddress || settings.pickupArea}</p>
  <p><strong>${o.what}</strong></p>
  <p><a class="btn btn--ink" href="${pageOf(o)}">See my order</a></p>
</section>`;

/** A request still worth showing: its day is to come, or, with no day we can read, it's recent. @param {AccountRequest} r @param {Date} now */
const isCurrent = (r, now) =>
  isDate(r.wantedDate)
    ? r.wantedDate >= todayInMalaysia(now)
    : now.getTime() < Date.parse(r.createdAt) + REQUEST_DAYS * DAY_MS;

/**
 * Where a custom request stands before there's a quote to pay. What they wrote isn't repeated: anyone can send a
 * request with someone else's email. @param {AccountRequest} r
 */
function requestCard(r) {
  const [title, text] = {
    new: [
      "Marina has your request",
      html`She’ll reply by email with a quote and a payment link, usually within two days. The quote will be here too, and your day is booked once it’s paid.`,
    ],
    lapsed: [
      "Your quote has run out",
      html`It wasn’t paid in time, so your day isn’t held any more. Still want the cake? <a href="/contact/">Ask Marina for a new quote</a>.`,
    ],
    declined: [
      "We can’t make this one",
      html`Sorry, Marina can’t take this one on. <a href="/contact/">Get in touch</a> if another day or design would work.`,
    ],
  }[r.stage];
  return html`<section class="acct-card">
  <p class="label">Custom cake${isDate(r.wantedDate) ? ` for ${longDate(r.wantedDate)}` : ""}</p>
  <h2 class="h2">${title}</h2>
  <p>${text}</p>
</section>`;
}

/** @param {AccountPass} p @param {string} siteUrl */
function passCard(p, siteUrl) {
  const window = windowText(p.popup, p.windowId);
  return html`<section class="acct-card acct-pass">
  <div class="acct-pass__qr">${raw(qrSvg(passUrl(siteUrl, p), { label: `Pass ${p.id}` }))}<p>${p.id}</p></div>
  <div>
    <p class="label">Your pass</p>
    <h2 class="h2">${p.popup.title}</h2>
    <p>${whenText(p.popup)}<br>${p.popup.venue}${window ? html`<br>Collect ${window}` : ""}</p>
    <p><strong>${p.what}</strong></p>
    <p class="muted small">${BEARER_NOTE}</p>
    <p class="acct-card__actions"><a class="btn btn--ink" href="${pageOf(p)}">Open my pass</a><a class="btn" href="/pass/${p.id}/calendar.ics?k=${p.accessKey}">Add to calendar</a></p>
  </div>
</section>`;
}

/** Where an order stands, in a word or two. @param {AccountOrder} o @param {Date} now */
function standing(o, now) {
  if (o.refunded)
    return o.refundedSen !== null && o.refundedSen < o.totalSen ? `${rm(o.refundedSen)} refunded` : "Refunded";
  if (o.noShow) return "Not collected";
  if (!isPass(o)) return STATUSES[o.status].label;
  const stage = passStage(o, o.popup, now);
  return {
    pay: "Awaiting payment",
    lapsed: "Not paid",
    ready: "Paid",
    collected: "Collected",
    missed: "Not collected",
    cancelled: "Cancelled",
  }[stage];
}

/**
 * Puts a past order's cakes back in the box (site/js/shop/account.js), if any is still sold.
 * @param {AccountOrder} o @param {Product[] | null} menu
 */
function againButton(o, menu) {
  if (!menu || o.kind !== "menu") return "";
  const { lines, partly, plaques } = orderAgain(o.lines, menu);
  if (!lines.length) return "";
  const note = [
    partly ? "The rest of that order isn’t on the menu now." : "",
    plaques ? "Plaque messages aren’t copied. Open a cake to write one." : "",
  ];
  return html`<button class="link-btn" type="button" data-again="${JSON.stringify(lines)}" data-note="${note.filter(Boolean).join(" ")}" hidden>Order again</button>
    <p class="field__error" role="alert" hidden></p>`;
}

/** @param {AccountOrder} o @param {Product[] | null} menu @param {Date} now */
const orderRow = (o, menu, now) => html`<li class="acct-order">
  <div>
    <p><strong>${o.popup?.title ?? longDate(o.pickupDate)}</strong> <span class="acct-order__status">${standing(o, now)}</span></p>
    <p class="muted">${o.what}</p>
    <p class="acct-order__links"><a href="${pageOf(o)}">${o.kind === "popup" ? "Pass" : "Order"} ${o.id}</a>${o.paidAt ? html`<a href="/account/receipt/${o.id}">Receipt</a>` : ""}</p>
    ${againButton(o, menu)}
  </div>
  <p>${rm(o.totalSen)}</p>
</li>`;

// ---- Their details ----

/**
 * @param {{ email: string, values: import("../db/accounts.js").AccountDetails, errors?: { name: string, phone: string },
 *   saved?: boolean }} v
 */
export function detailsPage({ email, values, errors = { name: "", phone: "" }, saved = false }) {
  const a11y = (/** @type {"name" | "phone"} */ id) =>
    errors[id] ? raw(`aria-invalid="true" aria-describedby="${id}-error"`) : "";
  const error = (/** @type {"name" | "phone"} */ id) =>
    errors[id] ? html`<p class="field__error" id="${id}-error" role="alert">${errors[id]}</p>` : "";
  return html`<article class="acct acct--slim">
  <p class="receipt__back"><a href="/account">${raw(icon("back"))}My account</a></p>
  <h1 class="h1">My details</h1>
  <p>These fill in your next order for you. To change an order you’ve already placed, <a href="/contact/">tell us</a>.</p>
  ${saved ? html`<p class="notice" role="status">Saved.</p>` : ""}
  <form class="acct__details" action="/account/details" method="post">
    <div class="field">
      <label class="field__label" for="name">Name</label>
      <input class="input" id="name" name="name" autocomplete="name" autocapitalize="words" enterkeyhint="next" required maxlength="100" value="${values.name}" ${a11y("name")}>
      ${error("name")}
    </div>
    <div class="field">
      <label class="field__label" for="phone">Phone</label>
      <input class="input" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" enterkeyhint="done" required maxlength="30" placeholder="012 345 6789" value="${values.phone}" ${a11y("phone")}>
      ${error("phone")}
    </div>
    <div class="field">
      <p class="field__label">Email</p>
      <p class="acct__email">${email}</p>
      <p class="field__hint">Your account is this address, so it can’t be changed here.</p>
    </div>
    <label class="check"><input type="checkbox" name="updates" value="1" ${values.updates ? raw("checked") : ""}><span>Email me about future pop-ups</span></label>
    <p class="field__hint">We always email you about orders and waitlists of your own.</p>
    <button class="btn btn--ink" type="submit">Save</button>
  </form>
  <section class="acct__devices" aria-labelledby="devices-title">
    <h2 class="h3" id="devices-title">Signed in somewhere else?</h2>
    <p>If you’ve lost a phone, or used someone else’s, sign out of every device at once, this one too.</p>
    <form action="/account/sign-out-everywhere" method="post"><button class="btn" type="submit">Sign out everywhere</button></form>
  </section>
</article>`;
}

// ---- Receipts ----

/**
 * A receipt for money already taken. `details` is the business as Marina has written it in Settings; until she does it
 * says only what we know.
 * @param {import("../db/orders.js").Order} order @param {string} details
 */
export function receiptPage(order, details) {
  const refunded = order.events.find((e) => e.status === "refunded")?.at ?? null;
  const owed = order.status === "cancelled" && !order.closedReason && !order.refundedAt;
  const lines = order.items.map((i) => ({ ...i, sen: i.qty * i.unitPriceSen }));
  return html`<article class="receipt">
  <p class="receipt__back"><a href="/account">${raw(icon("back"))}My account</a></p>
  <header class="receipt__head">
    <h1 class="h1">Receipt</h1>
    <p><strong>Baked in Chelsea</strong>${details.split("\n").map((line) => (line.trim() ? html`<br>${line.trim()}` : ""))}</p>
  </header>
  <dl class="rows">
    <div class="row"><dt>Receipt for</dt><dd>${order.name}<br>${order.email}</dd></div>
    <div class="row"><dt>Order</dt><dd>${order.id}</dd></div>
    <div class="row"><dt>Paid</dt><dd>${fullMoment(order.paidAt ?? order.createdAt)}</dd></div>
    ${refunded ? html`<div class="row"><dt>Refunded</dt><dd>${fullMoment(refunded)}</dd></div>` : ""}
  </dl>
  <table class="receipt__lines">
    <thead><tr><th scope="col">Item</th><th scope="col">Each</th><th scope="col">Amount</th></tr></thead>
    <tbody>${lines.map((l) => html`<tr><td>${l.qty} × ${l.name}${order.kind === "menu" ? html`<br><span class="muted">${l.sizeLabel}${l.message ? `, “${l.message}”` : ""}</span>` : ""}</td><td>${rm(l.unitPriceSen)}</td><td>${rm(l.sen)}</td></tr>`)}</tbody>
    <tfoot>
      ${order.discountSen ? html`<tr><th scope="row" colspan="2">${pointsText(order.pointsSpent)} used</th><td>−${rm(order.discountSen)}</td></tr>` : ""}
      <tr><th scope="row" colspan="2">Total paid</th><td>${rm(order.totalSen)}</td></tr>
      ${refunded && order.refundedSen !== null ? html`<tr><th scope="row" colspan="2">Refunded</th><td>−${rm(order.refundedSen)}</td></tr>` : ""}
    </tfoot>
  </table>
  ${owed ? html`<p class="notice">This order is cancelled, and no refund is recorded yet. Once it’s sent, it shows here.</p>` : ""}
  <p class="receipt__print" hidden><button class="btn btn--ink" type="button" data-print>Print or save as PDF</button></p>
</article>`;
}

export const noReceipt = () => html`<article class="acct acct--slim">
  <h1 class="h1">No receipt here</h1>
  <p class="lede">It may belong to a different email. <a href="/account">Go to my account</a>.</p>
</article>`;
