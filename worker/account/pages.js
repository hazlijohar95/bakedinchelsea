// @ts-check
// Markup for signing in, the account and a receipt. site/js/shop/account.js brings them to life.

import { icon } from "../../site/js/icons.js";
import { qrSvg } from "../../site/js/qr.js";
import { pointsText, worthSen } from "../../site/js/shop/points.js";
import { dayMonthYear, fullMoment, isDate, longDate, shortMoment, todayInMalaysia } from "../domain/dates.js";
import { forList, onlyCollecting } from "../domain/live.js";
import { rm } from "../domain/money.js";
import { CONFIRMED, orderAgain, STATUSES } from "../domain/order.js";
import { BEARER_NOTE, passStage, sliceWord, walkinsToo, whenText, windowText } from "../domain/popup.js";
import { slotText } from "../domain/settings.js";
import { waitlistPhase } from "../domain/waitlist.js";
import { passUrl } from "../emails/popups.js";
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
/** @typedef {import("../domain/live.js").PublicPopup} PublicPopup */
/** @typedef {AccountOrder & { popup: NonNullable<AccountOrder["popup"]> }} AccountPass */

const DAY_MS = 24 * 60 * 60_000;
/** How long a request without a readable day stays on the page. */
const REQUEST_DAYS = 60;

// ---- Signing in ----

/**
 * The box for the code once one is on its way to `sentTo`, else the box for the email it goes to.
 * @param {{ sentTo: string | null, email?: string, error?: string, note?: string, query?: string, turnstileSiteKey: string }} v
 *   `note`: something to know first. `query`: where to go once signed in, as "?next=…", or "". From "?next=news" the code
 *   also signs them up to hear about the next pop-up, and the page says so.
 */
export function signInPage({ sentTo, email = "", error = "", note = "", query = "", turnstileSiteKey }) {
  const said = note && html`<p class="notice" role="status">${note}</p>`;
  const news = query === "?next=news";
  if (sentTo)
    return html`<article class="acct acct--slim">
  <h1 class="h1">Check your email</h1>
  <p class="lede">Enter the 6-digit code sent to <strong class="acct__email">${sentTo}</strong>. It expires in 15 minutes and only works in this browser.${news ? " Entering it signs you up for emails about future pop-ups." : ""}</p>
  ${said}
  ${codeForm(error, query)}
  <p class="muted">Didn’t receive it? Check your spam folder or <a href="/account?new${query.replace("?", "&")}">request a new code</a>.</p>
</article>`;
  return html`<article class="acct acct--slim">
  <h1 class="h1">${news ? "Hear about the next pop-up" : "Sign in"}</h1>
  ${said}
  <p class="lede">${news ? "We’ll email you when it’s announced. First, we’ll send a one-time code to check the address is yours." : "View your waitlist status, passes and orders. We’ll email you a one-time code."}</p>
  <form class="acct__sign-in" action="/account/sign-in${query}" method="post">
    <label class="field__label" for="email">Email</label>
    <input class="input" id="email" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" required maxlength="254" value="${email}" aria-describedby="email-hint email-error" ${error ? raw('aria-invalid="true"') : ""}>
    <p class="field__hint" id="email-hint">${news ? "You can unsubscribe at any time." : "Use the email address from your order or waitlist signup."}</p>
    <p class="field__error" id="email-error" role="alert" ${error ? "" : raw("hidden")}>${error}</p>
    ${botCheckWidget(turnstileSiteKey, { quiet: true, dark: true })}
    <button class="btn btn--ink" type="submit">Send code</button>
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
  for (const popup of popups) {
    if (bought.has(popup.id)) continue;
    const way = wayIn(popup, records, passport);
    const v = way?.now ? forList(popup) : popup;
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
  const home = html`<p><a class="btn btn--ink" href="${menu ? "/shop" : "/"}">${menu ? "Browse cakes" : "View pop-ups"}</a></p>`;

  return html`<article class="acct">
  <header class="acct__head">
    <h1 class="h1">${name || "My account"}</h1>
    <p class="acct__email muted">${email}</p>
    <div class="acct__who">
      <a class="link-btn" href="/account/details">My details</a>
      <form action="/account/sign-out" method="post"><button class="link-btn" type="submit">Sign out</button></form>
    </div>
  </header>
  ${unknown ? html`<div class="acct-card"><h2 class="h3">No activity found</h2><p>There are no orders or signups for this email. If you used a different address, sign out and sign in with that one.</p>${current.length ? "" : home}</div>` : ""}
  ${
    current.length
      ? html`<div class="acct__now">${current}</div>`
      : unknown
        ? ""
        : html`<div class="acct-card"><h2 class="h3">No upcoming orders</h2><p>${menu ? "Your upcoming orders and passes appear here." : "Upcoming pop-ups are listed on the home page."}</p>${home}</div>`
  }
  ${settings.points.on ? pointsCard(points, settings.points) : ""}
  ${!settings.points.on || passport.stamps > 0 ? passportCard(passport) : ""}
  ${menu || occasions.length ? datesCard(occasions, now) : ""}
  <section class="acct__orders" aria-labelledby="orders-title">
    <h2 class="h3" id="orders-title">Orders and receipts</h2>
    ${
      paid.length
        ? html`<ul>${paid.map((o) => orderRow(o, menu, now))}</ul>`
        : html`<p class="muted">No orders yet.</p>`
    }
  </section>
</article>`;
}

/** What changed a balance, as its owner reads it. Marina's reason stays with her. @param {import("../db/points.js").PointsEntry} e */
const pointsLine = (e) =>
  ({
    earned: `Order ${e.orderId}`,
    spent: `Redeemed on order ${e.orderId}`,
    adjusted: e.points > 0 ? "Points added" : "Points deducted",
    expired: "Expired",
  })[e.kind];

/**
 * Their points, always with what they're worth, and how they got there.
 * @param {import("../db/points.js").PointsAccount} p @param {Settings["points"]} rules
 */
function pointsCard(p, rules) {
  const each = rules.perTen === 10 ? "1 point for every RM1" : `${pointsText(rules.perTen)} for every RM10`;
  return html`<section class="acct-card acct-points" aria-labelledby="points-title">
  <p class="label" id="points-title">Points balance</p>
  <h2 class="h2">${p.balance > 0 ? `${pointsText(p.balance)}, ${rm(worthSen(p.balance))} off` : p.history.length ? "No points left" : "No points yet"}</h2>
  <p>${p.balance > 0 ? "Redeem them at checkout on your next cake order." : `Earn ${each} spent, added on collection. Redeem them at checkout for a discount.`}${p.coming ? html` <strong>${pointsText(p.coming)}</strong> pending, added on collection.` : ""}</p>
  ${p.lastsUntil ? html`<p class="muted small">Expires ${dayMonthYear(p.lastsUntil)}. Collect another order before then to extend.</p>` : ""}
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
 * priority list, or a full passport. In the order checkout uses them. An invitation that waits for early access stays
 * unsaid until it opens, as its email does: until then Marina can take it back and they never hear of it.
 * @typedef {{ label: string, link: string, onList: boolean, once: string, now: boolean, stamps?: boolean }} WayIn
 *   `now`: Marina has let them in already, before early access opens. `stamps`: by the passport.
 * @param {PublicPopup} v @param {AccountRecords} records @param {import("../shop/member.js").Passport} passport
 * @returns {WayIn | null}
 */
function wayIn(v, { signups, placeId, toldOf }, passport) {
  const signup = signups.find(
    (s) => s.invitedTo === v.id && (v.phase !== "upcoming" || (s.inviteOpen && v.earlyFrom !== null)),
  );
  if (signup) {
    const link = inviteUrl("", signup, v.id);
    return { label: "You’re invited", link, onList: false, once: "invitation", now: signup.inviteOpen };
  }
  if (!v.earlyFrom) return null;
  if (placeId) {
    const now = v.listOnly || toldOf.includes(v.id);
    return { label: "Priority list", link: placeUrl("", placeId, v.id), onList: true, once: "place", now };
  }
  if (passport.rewards > 0)
    return {
      label: "Five stamps",
      link: `${v.url}?early`,
      onList: false,
      once: "early access",
      now: false,
      stamps: true,
    };
  return null;
}

/**
 * A pop-up they can order from, now or soon, with what is left. The counts stay fresh while the page is open.
 * @param {PublicPopup} v @param {WayIn | null} way @param {string | null} stampsPhone  See accountPage.
 */
function popupCard(v, way, stampsPhone) {
  if (onlyCollecting(v)) return missedCard(v);
  const onList = way?.onList ?? false;
  const choosing = v.phase === "early" || v.phase === "open";
  // Once it's open to everyone, nothing is kept for the list any more.
  const left = v.flavours.reduce((n, f) => n + leftFor(f, onList), 0);
  const word = sliceWord(v.perPersonMax);
  const when =
    v.phase === "upcoming"
      ? html`Early access opens <strong>${shortMoment(v.earlyFrom)}</strong>.`
      : v.phase === "early"
        ? html`Early access is open until <strong>${shortMoment(v.earlyUntil)}</strong>, while slices last.`
        : v.phase === "open"
          ? html`Pre-order${v.cutoffAt ? html` until <strong>${shortMoment(v.cutoffAt)}</strong>,` : ""} while slices last.`
          : v.phase === "sold_out"
            ? `Pre-orders are sold out.${walkinsToo(v.walkins)}`
            : `Pre-orders are closed.${walkinsToo(v.walkins)}`;
  return html`<section class="acct-card acct-card--blush" data-popup="${v.id}" data-phase="${v.phase}" ${onList ? raw("data-on-list") : ""} ${v.asList ? raw("data-for-list") : ""}>
  <p class="label">${way?.label ?? (v.phase === "open" ? "Open now" : v.phase === "live" ? "On now" : v.walkins ? "Walk-ins welcome" : "Sold out")}</p>
  <h2 class="h2">${v.title}</h2>
  <p>${whenText({ startsAt: v.start, endsAt: v.end })}<br>${v.venue}, ${v.area}</p>
  <p>${when}</p>
  ${way?.stamps && stampsPhone && (v.phase === "upcoming" || v.phase === "early") ? html`<p>Stamps are linked to <strong>${stampsPhone}</strong>. Order with this number to use them.</p>` : ""}
  ${choosing ? html`<p><strong>${rm(v.priceSen)}</strong> a slice, <span data-left>${left || "none"} left</span></p>` : ""}
  <p class="acct-card__actions"><a class="btn btn--ink" href="${way?.link ?? v.url}">${choosing && left > 0 ? `Choose ${word}` : "View pop-up"}</a></p>
  ${way && choosing ? html`<p class="muted small">Slices aren’t reserved until checkout. Your ${way.once} is valid for one pre-order.</p>` : ""}
</section>`;
}

/**
 * A pop-up whose pre-orders are finished, with nothing for sale on the day, for someone who was on its waitlist or had
 * a way in and has no pass.
 * @param {PublicPopup} v
 */
const missedCard = (v) => html`<section class="acct-card" data-popup="${v.id}" data-phase="${v.phase}">
  <p class="label">Pre-orders finished</p>
  <h2 class="h2">${v.title}</h2>
  <p>Slices were sold by pre-order only.</p>
  <p class="acct-card__actions"><a class="btn btn--ink" href="/account/news">Email me next time</a></p>
</section>`;

/** @param {AccountSignup} s @param {PublicPopup | null} popup @param {string} siteUrl @param {Date} now */
function waitlistCard(s, popup, siteUrl, now) {
  const open = waitlistPhase(s.waitlist, now) === "open";
  const everyone = popup?.opensAt && Date.parse(popup.opensAt) > now.getTime() ? popup.opensAt : null;
  const sale = !popup || (!popup.inviteOnly && ["upcoming", "early", "open"].includes(popup.phase));
  if (s.declined)
    return html`<section class="acct-card">
  <p class="label">${s.waitlist.title} waitlist</p>
  <h2 class="h2">Not selected</h2>
  <p>You weren’t selected for an invitation. ${!sale ? "" : everyone ? html`Remaining slices go on sale to everyone <strong>${shortMoment(everyone)}</strong>.` : "Remaining slices go on sale to everyone."}</p>
  ${popup ? html`<p><a class="btn" href="${popup.url}">View pop-up</a></p>` : ""}
</section>`;
  // Anyone could have typed this email with a name and phone of their own, so its owner says whether it was them.
  if (!s.confirmed)
    return html`<section class="acct-card">
  <p class="label">${s.waitlist.title} waitlist</p>
  <h2 class="h2">Confirm your signup</h2>
  <p>This email was used to join as <strong>${s.name}</strong>, ${s.phone}. Confirm your signup to improve your chance of an invitation.</p>
  <form action="/account/signup" method="post"><input type="hidden" name="id" value="${s.id}"><p class="acct-card__actions"><button class="btn btn--ink" type="submit">Confirm signup</button>${open ? html`<a href="${answersUrl("", s)}">Edit answers</a>` : ""}</p></form>
</section>`;
  const share = shareUrl(siteUrl, s);
  return html`<section class="acct-card">
  <p class="label">${s.waitlist.title}</p>
  <h2 class="h2">You’re on the waitlist</h2>
  <p>${
    open
      ? html`The waitlist closes <strong>${shortMoment(s.waitlist.closesAt)}</strong>.`
      : "The waitlist is closed and entries are under review."
  } If you’re selected, you’ll receive an email invitation and can order from this page.</p>
  ${
    open
      ? html`<div class="acct-share">
    <p><strong>Referral link</strong><br>Each friend who joins and confirms their email moves you up the waitlist (maximum 3).</p>
    <p class="acct-card__actions"><a class="btn btn--ink" href="${shareOnWhatsApp(s.waitlist, share)}" target="_blank" rel="noopener">Share on WhatsApp</a><button class="btn" type="button" data-copy="${share}">Copy link</button></p>
  </div>
  <p><a href="${answersUrl("", s)}">Edit answers</a></p>`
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
  <h2 class="h3">Payment pending</h2>
  <p>${o.what}, ${rm(o.totalSen)}. Held until <strong>${shortMoment(o.holdUntil)}</strong>.</p>
  ${o.kind === "custom" ? "" : html`<p class="muted small">Placed as <strong>${o.name}</strong>, ${o.phone}. If this wasn’t you, no action is needed and it will expire.</p>`}
  <p><a class="btn btn--ink" href="${pageOf(o)}">Complete payment</a></p>
</section>`;

/** A cake paid for and not yet collected. @param {AccountOrder} o */
const isComing = (o) => o.kind !== "popup" && CONFIRMED.includes(o.status) && o.status !== "collected";

/** @param {AccountOrder} o @param {Settings} settings */
const cakeCard = (o, settings) => html`<section class="acct-card acct-card--blush">
  <p class="label">${o.status === "ready" ? STATUSES.ready.label : o.status === "baking" ? "Baking" : "Order confirmed"}</p>
  <h2 class="h2">${longDate(o.pickupDate)}</h2>
  <p>Collect ${slotText(settings, { pickupSlot: o.windowId, pickupSlotLabel: o.slotLabel })}<br>${settings.pickupAddress || settings.pickupArea}</p>
  <p><strong>${o.what}</strong></p>
  <p><a class="btn btn--ink" href="${pageOf(o)}">View order</a></p>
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
      "Request received",
      html`You’ll receive a quote and payment link by email, usually within two days. The quote also appears here. Your collection date is confirmed once it’s paid.`,
    ],
    lapsed: [
      "Quote expired",
      html`The quote wasn’t paid in time and the collection date is no longer held. <a href="/contact/">Request a new quote</a>.`,
    ],
    declined: [
      "Request declined",
      html`We’re unable to take this order. <a href="/contact/">Contact us</a> to discuss another date or design.`,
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
    <p class="acct-card__actions"><a class="btn btn--ink" href="${pageOf(p)}">View pass</a><a class="btn" href="/pass/${p.id}/calendar.ics?k=${p.accessKey}">Add to calendar</a></p>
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
    lapsed: "Expired",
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
    partly ? "Some items are no longer available." : "",
    plaques ? "Plaque messages aren’t copied. Add them from the cake page." : "",
  ];
  return html`<button class="link-btn" type="button" data-again="${JSON.stringify(lines)}" data-note="${note.filter(Boolean).join(" ")}" hidden>Reorder</button>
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
  <p>Used to pre-fill your next order. To change an existing order, <a href="/contact/">contact us</a>.</p>
  ${saved ? html`<p class="notice" role="status">Changes saved.</p>` : ""}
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
      <p class="field__hint">Your account email can’t be changed.</p>
    </div>
    <label class="check"><input type="checkbox" name="updates" value="1" ${values.updates ? raw("checked") : ""}><span>Email me about future pop-ups</span></label>
    <p class="field__hint">You’ll still receive emails about your orders and waitlist entries.</p>
    <button class="btn btn--ink" type="submit">Save changes</button>
  </form>
  <section class="acct__devices" aria-labelledby="devices-title">
    <h2 class="h3" id="devices-title">Active sessions</h2>
    <p>Sign out of your account on all devices, including this one.</p>
    <form action="/account/sign-out-everywhere" method="post"><button class="btn" type="submit">Sign out of all devices</button></form>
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
      ${order.discountSen ? html`<tr><th scope="row" colspan="2">${pointsText(order.pointsSpent)} redeemed</th><td>−${rm(order.discountSen)}</td></tr>` : ""}
      <tr><th scope="row" colspan="2">Total paid</th><td>${rm(order.totalSen)}</td></tr>
      ${refunded && order.refundedSen !== null ? html`<tr><th scope="row" colspan="2">Refunded</th><td>−${rm(order.refundedSen)}</td></tr>` : ""}
    </tfoot>
  </table>
  ${owed ? html`<p class="notice">This order is cancelled. No refund has been recorded yet.</p>` : ""}
  <p class="receipt__print" hidden><button class="btn btn--ink" type="button" data-print>Print or save as PDF</button></p>
</article>`;
}

export const noReceipt = () => html`<article class="acct acct--slim">
  <h1 class="h1">Receipt not found</h1>
  <p class="lede">This receipt may belong to a different account. <a href="/account">Go to my account</a>.</p>
</article>`;
