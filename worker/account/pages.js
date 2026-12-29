// @ts-check
// Markup for signing in, the account and a receipt. site/js/shop/account.js brings them to life.

import { icon } from "../../site/js/icons.js";
import { qrSvg } from "../../site/js/qr.js";
import { fullMoment, longDate, shortMoment } from "../domain/dates.js";
import { rm } from "../domain/money.js";
import { CONFIRMED, STATUSES } from "../domain/order.js";
import { BEARER_NOTE, passStage, sliceWord } from "../domain/popup.js";
import { waitlistPhase } from "../domain/waitlist.js";
import { passUrl, whenText, windowText } from "../emails/popups.js";
import { placeUrl } from "../emails/priority.js";
import { answersUrl, inviteUrl, shareOnWhatsApp, shareUrl } from "../emails/waitlist.js";
import { html, raw } from "../http.js";
import { botCheckWidget } from "../shop/layout.js";
import { codeForm, passportCard } from "../shop/member.js";

/** @typedef {import("../http.js").Html} Html */
/** @typedef {import("../db/accounts.js").AccountOrder} AccountOrder */
/** @typedef {import("../db/accounts.js").AccountRecords} AccountRecords */
/** @typedef {import("../db/accounts.js").AccountSignup} AccountSignup */
/** @typedef {import("../popups/live.js").PublicPopup} PublicPopup */
/** @typedef {AccountOrder & { popup: NonNullable<AccountOrder["popup"]> }} AccountPass */

const DAY_MS = 24 * 60 * 60_000;

// ---- Signing in ----

/**
 * The box for the code once one is on its way to `sentTo`, else the box for the email it goes to.
 * @param {{ sentTo: string | null, email?: string, error?: string, turnstileSiteKey: string }} v
 */
export function signInPage({ sentTo, email = "", error = "", turnstileSiteKey }) {
  if (sentTo)
    return html`<article class="acct acct--slim">
  <h1 class="h1">Check your email</h1>
  <p class="lede">We’ve sent a 6-digit code to <strong class="acct__email">${sentTo}</strong>. It works for 15 minutes.</p>
  ${codeForm(error)}
  <p class="muted">Nothing there? Check your spam folder, or <a href="/account?new">get a new code</a>.</p>
</article>`;
  return html`<article class="acct acct--slim">
  <h1 class="h1">Your account</h1>
  <p class="lede">See your place on the waitlist, your passes and your receipts. There’s no password: we email you a code.</p>
  <form class="acct__sign-in" action="/account/sign-in" method="post">
    <label class="field__label" for="email">Email</label>
    <input class="input" id="email" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" required maxlength="254" value="${email}" aria-describedby="email-hint email-error" ${error ? raw('aria-invalid="true"') : ""}>
    <p class="field__hint" id="email-hint">The one you joined or ordered with.</p>
    <p class="field__error" id="email-error" role="alert" ${error ? "" : raw("hidden")}>${error}</p>
    ${botCheckWidget(turnstileSiteKey, { dark: true })}
    <button class="btn btn--ink" type="submit">Email me a code</button>
  </form>
</article>`;
}

// ---- The account ----

/** @param {AccountOrder} o @returns {o is AccountPass} */
const isPass = (o) => o.kind === "popup" && o.popup !== null;

/** What this person could take of a flavour. Only a place on the priority list can take the slices kept for it. @param {PublicPopup["flavours"][number]} f @param {boolean} onList */
const leftFor = (f, onList) => (onList ? f.left : f.forOthers);

/** @param {{ email: string, records: AccountRecords, popups: PublicPopup[], passport: import("../shop/member.js").Passport, siteUrl: string, now: Date }} v */
export function accountPage({ email, records, popups, passport, siteUrl, now }) {
  const { signups, orders } = records;
  const name = signups[0]?.name || orders[0]?.name || "";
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
  for (const v of popups) {
    if (bought.has(v.id)) continue;
    const way = wayIn(v, records, passport);
    if (!way && v.phase !== "open") continue;
    settled.add(v.id);
    (way ? theirs : offers).push(popupCard(v, way));
  }
  const waiting = signups.filter(({ waitlist: w }) => {
    if (w.popupOver || (w.popupId && settled.has(w.popupId))) return false;
    // One that was never for a pop-up is let go a month after it closes.
    return w.popupId !== null || now.getTime() < Date.parse(w.closesAt) + 30 * DAY_MS;
  });
  const current = [
    ...unpaid.map(unpaidCard),
    ...ready.map((p) => passCard(p, siteUrl)),
    ...theirs,
    ...offers,
    ...waiting.map((s) => waitlistCard(s, popups.find((v) => v.id === s.waitlist.popupId) ?? null, siteUrl, now)),
  ];
  const paid = orders.filter((o) => o.status !== "pending_payment");

  return html`<article class="acct">
  <header class="acct__head">
    <h1 class="h1">${name ? `Hello, ${name}.` : "Your account"}</h1>
    <div class="acct__who">
      <p class="acct__email">${email}</p>
      <form action="/account/sign-out" method="post"><button class="link-btn" type="submit">Sign out</button></form>
    </div>
  </header>
  ${
    current.length
      ? html`<div class="acct__now">${current}</div>`
      : html`<div class="acct-card"><h2 class="h3">Nothing coming up</h2><p>When there’s a pop-up to join, it’s on our home page first.</p><p><a class="btn btn--ink" href="/">See what’s on</a></p></div>`
  }
  ${passportCard(passport)}
  <section class="acct__orders" aria-labelledby="orders-title">
    <h2 class="h3" id="orders-title">Orders and receipts</h2>
    ${
      paid.length
        ? html`<ul>${paid.map((o) => orderRow(o, now))}</ul>`
        : html`<p class="muted">Your orders and their receipts will be here.</p>`
    }
  </section>
</article>`;
}

/**
 * How this person may order before everyone else, and the page that lets them: their invitation, their place on the
 * priority list, or a full passport. In the order checkout uses them.
 * @typedef {{ label: string, link: string, onList: boolean, once: string }} WayIn
 * @param {PublicPopup} v @param {AccountRecords} records @param {import("../shop/member.js").Passport} passport
 * @returns {WayIn | null}
 */
function wayIn(v, { signups, placeId }, passport) {
  const signup = signups.find((s) => s.invitedTo === v.id);
  if (signup) return { label: "You’re invited", link: inviteUrl("", signup, v.id), onList: false, once: "invitation" };
  if (!v.earlyFrom) return null;
  if (placeId) return { label: "On the priority list", link: placeUrl("", placeId, v.id), onList: true, once: "place" };
  if (passport.rewards > 0)
    return { label: "Five stamps", link: `${v.url}?early`, onList: false, once: "early access" };
  return null;
}

/**
 * A pop-up they can order from, now or soon, with what is left. The counts stay fresh while the page is open.
 * @param {PublicPopup} v @param {WayIn | null} way
 */
function popupCard(v, way) {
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
  <p class="label">${way?.label ?? "Open now"}</p>
  <h2 class="h2">${v.title}</h2>
  <p>${whenText({ startsAt: v.start, endsAt: v.end })}<br>${v.venue}, ${v.area}</p>
  <p>${when}</p>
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

/** @param {AccountOrder} o */
const unpaidCard = (o) => html`<section class="acct-card acct-card--blush">
  <h2 class="h3">Finish paying</h2>
  <p>${o.what}, ${rm(o.totalSen)}. Held for you until <strong>${shortMoment(o.holdUntil)}</strong>.</p>
  <p><a class="btn btn--ink" href="${pageOf(o)}">Finish paying</a></p>
</section>`;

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

/** @param {AccountOrder} o @param {Date} now */
const orderRow = (o, now) => html`<li class="acct-order">
  <div>
    <p><strong>${o.popup?.title ?? longDate(o.pickupDate)}</strong> <span class="acct-order__status">${standing(o, now)}</span></p>
    <p class="muted">${o.what}</p>
    <p class="acct-order__links"><a href="${pageOf(o)}">${o.kind === "popup" ? "Pass" : "Order"} ${o.id}</a>${o.paidAt ? html`<a href="/account/receipt/${o.id}">Receipt</a>` : ""}</p>
  </div>
  <p>${rm(o.totalSen)}</p>
</li>`;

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
