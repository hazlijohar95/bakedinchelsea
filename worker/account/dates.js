// @ts-check
// Markup for the days a customer wants to be reminded of: the account's card, their page, and stopping one.

import { icon } from "../../site/js/icons.js";
import { longDate, monthName, todayInMalaysia } from "../domain/dates.js";
import { nextOn, OCCASIONS_MAX, remindDaysBefore } from "../domain/occasions.js";
import { html, raw } from "../http.js";

/** @typedef {import("../db/occasions.js").Occasion} Occasion */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {{ label: string, day: number, month: number, own: boolean }} DateForm */

/** Their days with when each is next, the soonest first. @param {Occasion[]} occasions @param {Date} now */
const upcoming = (occasions, now) =>
  occasions.map((o) => ({ ...o, next: nextOn(o, todayInMalaysia(now)) })).sort((a, b) => a.next.localeCompare(b.next));

/** @param {Occasion[]} occasions @param {Date} now */
export function datesCard(occasions, now) {
  const next = upcoming(occasions, now).slice(0, 3);
  return html`<section class="acct-card" aria-labelledby="dates-title">
  <h2 class="h3" id="dates-title">Date reminders</h2>
  ${
    next.length
      ? html`<ul class="acct-left">${next.map((o) => html`<li><span>${o.label}</span><span>${longDate(o.next)}</span></li>`)}</ul>`
      : html`<p>Save birthdays and anniversaries to get an email reminder every year.</p>`
  }
  <p><a class="link-btn" href="/account/dates">${next.length ? "Manage dates" : "Add a date"}</a></p>
</section>`;
}

/** "two weeks" @param {number} days */
const roughly = (days) => (days === 14 ? "two weeks" : `${days} days`);

/**
 * @param {{ occasions: Occasion[], settings: Settings, shopOpen: boolean, now: Date, saved?: boolean,
 *   values?: DateForm, error?: string }} v
 *   `shopOpen`: false while the website shows just the pop-up, when there are no cakes to remind anyone of.
 */
export function datesPage({ occasions, settings, shopOpen, now, saved = false, values, error = "" }) {
  const hasOwn = occasions.some((o) => o.own);
  const treat = settings.points.on && settings.points.doubleBirthday;
  /** @param {number} n @param {number | undefined} chosen @param {string} text */
  const option = (n, chosen, text) =>
    html`<option value="${String(n)}" ${n === chosen ? raw("selected") : ""}>${text}</option>`;
  return html`<article class="acct acct--slim">
  <p class="receipt__back"><a href="/account">${raw(icon("back"))}My account</a></p>
  <h1 class="h1">Date reminders</h1>
  <p>Reminders are emailed about ${roughly(remindDaysBefore(settings.leadDays))} before each date, every year. Dates are only used for reminders${treat ? " and birthday double points" : ""}.</p>
  ${saved ? html`<p class="notice" role="status">Changes saved.</p>` : ""}
  ${
    occasions.length
      ? html`<ul class="acct-left acct-dates">${upcoming(occasions, now).map(
          (o) => html`<li>
      <span>${o.label}<br><span class="muted small">${longDate(o.next)}</span></span>
      <form action="/account/dates/remove" method="post"><input type="hidden" name="id" value="${o.id}"><button class="link-btn" type="submit" aria-label="Remove ${o.label}">Remove</button></form>
    </li>`,
        )}</ul>`
      : ""
  }
  ${
    shopOpen && occasions.length < OCCASIONS_MAX
      ? html`<form class="acct__details" action="/account/dates" method="post">
    <h2 class="h3">Add a date</h2>
    <div class="field">
      <label class="field__label" for="label">Label</label>
      <input class="input" id="label" name="label" autocomplete="off" autocapitalize="sentences" enterkeyhint="next" maxlength="60" placeholder="Mum’s birthday" value="${values?.label ?? ""}" ${error ? raw('aria-describedby="date-error"') : ""}>
    </div>
    <div class="acct-dates__when">
      <div class="field">
        <label class="field__label" for="day">Day</label>
        <select class="input" id="day" name="day" required><option value="">Day</option>${Array.from({ length: 31 }, (_, i) => option(i + 1, values?.day, String(i + 1)))}</select>
      </div>
      <div class="field">
        <label class="field__label" for="month">Month</label>
        <select class="input" id="month" name="month" required><option value="">Month</option>${Array.from({ length: 12 }, (_, i) => option(i + 1, values?.month, monthName(i + 1)))}</select>
      </div>
    </div>
    ${
      hasOwn
        ? ""
        : html`<label class="check"><input type="checkbox" name="own" value="1" ${values?.own ? raw("checked") : ""}><span>This is my birthday</span></label>
    ${treat ? html`<p class="field__hint">Earn double points on cakes collected in your birthday month, starting 30 days after saving. Sign in when ordering to qualify.</p>` : ""}`
    }
    ${error ? html`<p class="field__error" id="date-error" role="alert">${error}</p>` : ""}
    <button class="btn btn--ink" type="submit">Save date</button>
  </form>`
      : shopOpen
        ? html`<p class="muted">Limit of ${String(OCCASIONS_MAX)} dates reached. Remove one to add another.</p>`
        : html`<p class="muted">New dates can be added when cake orders reopen.</p>`
  }
</article>`;
}

/** From a reminder's link. @param {boolean} gone  It has been removed, now or before. */
export const stopPage = (gone) => html`<article class="acct acct--slim">
  <h1 class="h1">${gone ? "Reminder stopped" : "Stop this reminder?"}</h1>
  ${
    gone
      ? html`<p class="lede">The date has been removed. You can manage dates in your account.</p>
  <p><a class="btn" href="/account/dates">Manage dates</a></p>`
      : html`<p class="lede">The date will be deleted and no further reminders will be sent.</p>
  <form method="post"><button class="btn btn--ink" type="submit">Stop reminder</button></form>`
  }
</article>`;

/**
 * Asking to hear about the next pop-up. `link`: they came from their "not this time" email, so the button sends its
 * values back in place of a sign-in.
 * @param {{ email: string, on: boolean, link: { w: string, k: string } | null }} v  `on`: they get these emails already.
 */
export const newsPage = ({ email, on, link }) => html`<article class="acct acct--slim">
  <h1 class="h1">${on ? "You’re on the list" : "Hear about the next pop-up"}</h1>
  <p class="lede">We’ll email <strong class="acct__email">${email}</strong> when the next pop-up is announced.</p>
  ${
    on
      ? html`<p class="muted">Every one of those emails has a link to unsubscribe.</p>
  <p><a class="btn" href="/">Back to the website</a></p>`
      : html`<form action="/account/news" method="post">
    ${link ? html`<input type="hidden" name="w" value="${link.w}"><input type="hidden" name="k" value="${link.k}">` : ""}
    <button class="btn btn--ink" type="submit">Email me</button>
  </form>
  <p class="muted">You can unsubscribe at any time.</p>`
  }
</article>`;

/** From the link in an email about a pop-up. @param {boolean} off  They have stopped, now or before. */
export const stopNewsPage = (off) => html`<article class="acct acct--slim">
  <h1 class="h1">${off ? "Unsubscribed from pop-up emails" : "Unsubscribe from pop-up emails?"}</h1>
  ${
    off
      ? html`<p class="lede">You’ll still receive emails about your orders. You can resubscribe under My details.</p>
  <p><a class="btn" href="/account/details">My details</a></p>`
      : html`<p class="lede">You’ll still receive emails about your orders.</p>
  <form method="post"><button class="btn btn--ink" type="submit">Unsubscribe</button></form>`
  }
</article>`;
