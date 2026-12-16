// @ts-check
// GET and POST /custom: a request for a cake that isn't on the menu. Marina replies with a quote and a payment link.

import { mascot, scenes } from "../../site/js/illustrations.js";
import { addDays, isDate, todayInMalaysia } from "../domain/calendar.js";
import { field, html, isEmail, normalisePhone, raw } from "../http.js";

/** @typedef {import("../http.js").Html} Html */
/** @typedef {"name" | "email" | "phone" | "wantedDate" | "servings" | "flavour" | "design" | "budget"} FieldName */
/** @typedef {Record<FieldName, string>} RequestForm */
/** @typedef {Partial<Record<FieldName, string>>} FormErrors */

/** @type {Record<FieldName, number>} */
const LIMITS = {
  name: 100,
  email: 254,
  phone: 30,
  wantedDate: 10,
  servings: 60,
  flavour: 1000,
  design: 1000,
  budget: 60,
};

/**
 * Read and check the posted form. `leave_empty` is a field people never see; bots fill it.
 * @param {FormData} form @param {Date} now
 * @returns {{ ok: true, value: RequestForm, bot: boolean } | { ok: false, values: RequestForm, errors: FormErrors }}
 */
export function parseRequestForm(form, now) {
  const values = /** @type {RequestForm} */ (
    Object.fromEntries(Object.entries(LIMITS).map(([key, max]) => [key, field(form, key, max)]))
  );
  /** @type {FormErrors} */
  const errors = {};
  const phone = normalisePhone(values.phone);
  const today = todayInMalaysia(now);
  if (!values.name) errors.name = "Please add your name.";
  if (!isEmail(values.email)) errors.email = "Please check your email address.";
  if (!phone) errors.phone = "Please check your phone number, for example 012 345 6789.";
  if (!isDate(values.wantedDate) || values.wantedDate < addDays(today, 1))
    errors.wantedDate = "Please choose a date from tomorrow onwards.";
  if (!values.servings) errors.servings = "Roughly how many people is it for?";
  if (!values.flavour && !values.design) errors.flavour = "Tell us a little about the flavours or the design.";
  if (Object.keys(errors).length || !phone) return { ok: false, values, errors };
  return {
    ok: true,
    value: { ...values, email: values.email.toLowerCase(), phone },
    bot: field(form, "leave_empty") !== "",
  };
}

/**
 * @param {object} p
 * @param {Date} p.now
 * @param {boolean} [p.sent]
 * @param {RequestForm} [p.values]
 * @param {FormErrors} [p.errors]
 * @param {string} [p.turnstileSiteKey]  Shows the bot check; guard.js verifies it before the request is saved.
 */
export function customPage({ now, sent = false, values, errors = {}, turnstileSiteKey = "" }) {
  if (sent) {
    return html`<section class="custom custom--sent">
  <div class="custom__art" aria-hidden="true">${raw(mascot({ pose: "cheer" }))}</div>
  <div>
    <p class="label">Request sent</p>
    <h1 class="shop-title shop-title--sm">Thank you. Marina has your request.</h1>
    <p class="shop-lede">She’ll reply by email with a quote and a payment link, usually within two days. Your collection day is confirmed once it’s paid.</p>
    <div class="actions"><a class="btn btn--ink" href="/shop">See the menu</a></div>
  </div>
</section>`;
  }
  const v = values ?? {
    name: "",
    email: "",
    phone: "",
    wantedDate: "",
    servings: "",
    flavour: "",
    design: "",
    budget: "",
  };
  const count = Object.keys(errors).length;
  /** @param {FieldName} name @param {string} label @param {Html} control @param {string} [hint] */
  const row = (
    name,
    label,
    control,
    hint,
  ) => html`<div class="field ${name === "flavour" || name === "design" ? "field--wide" : ""}">
    <label class="field__label" for="${name}">${label}</label>
    ${control}
    ${hint ? html`<p class="field__hint" id="${name}-hint">${hint}</p>` : ""}
    ${errors[name] ? html`<p class="field__error" id="${name}-error">${errors[name]}</p>` : ""}
  </div>`;
  const firstInvalid = /** @type {FieldName[]} */ (Object.keys(LIMITS)).find((name) => errors[name]);
  /** Field names are constants, so these attributes are safe as raw markup. @param {FieldName} name */
  const a11y = (name, hint = false) => {
    const ids = [hint ? `${name}-hint` : "", errors[name] ? `${name}-error` : ""].filter(Boolean).join(" ");
    return raw(
      `${ids ? ` aria-describedby="${ids}"` : ""}${errors[name] ? ' aria-invalid="true"' : ""}${name === firstInvalid ? " autofocus" : ""}`,
    );
  };
  return html`<section class="custom">
  <header class="custom__head">
    <div>
      <p class="label">Custom cakes</p>
      <h1 class="shop-title shop-title--sm">Something else in mind?</h1>
      <p class="shop-lede">Tell Marina about the occasion, the flavours and the look you’re after. She’ll reply by email with a quote and a payment link.</p>
    </div>
    <div class="custom__sketch" aria-hidden="true">${raw(scenes.sketch())}</div>
  </header>
  ${count ? html`<p class="notice notice--error" role="alert">Please fix ${count === 1 ? "the field" : `the ${count} fields`} marked below.</p>` : ""}
  <form class="custom__form" method="post" action="/custom">
    <div class="fields">
      ${row("name", "Name", html`<input class="input" id="name" name="name" autocomplete="name" autocapitalize="words" enterkeyhint="next" required maxlength="${LIMITS.name}" value="${v.name}"${a11y("name")}>`)}
      ${row("email", "Email", html`<input class="input" id="email" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" required maxlength="${LIMITS.email}" value="${v.email}"${a11y("email")}>`)}
      ${row("phone", "Phone", html`<input class="input" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" enterkeyhint="next" required maxlength="${LIMITS.phone}" placeholder="012 345 6789" value="${v.phone}"${a11y("phone")}>`)}
      ${row("wantedDate", "Date wanted", html`<input class="input" id="wantedDate" name="wantedDate" type="date" required min="${addDays(todayInMalaysia(now), 1)}" value="${v.wantedDate}"${a11y("wantedDate")}>`)}
      ${row("servings", "Servings", html`<input class="input" id="servings" name="servings" enterkeyhint="next" required maxlength="${LIMITS.servings}" placeholder="About 20 people" value="${v.servings}"${a11y("servings")}>`)}
      ${row("budget", "Budget", html`<input class="input" id="budget" name="budget" enterkeyhint="next" maxlength="${LIMITS.budget}" placeholder="Around RM300" value="${v.budget}"${a11y("budget", true)}>`, "Optional, but it helps Marina suggest the right cake.")}
      ${row("flavour", "Flavour ideas", html`<textarea class="input" id="flavour" name="flavour" rows="4" maxlength="${LIMITS.flavour}" placeholder="Dark chocolate and raspberry, not too sweet"${a11y("flavour", true)}>${v.flavour}</textarea>`, "Fill in flavour ideas, design ideas or both.")}
      ${row("design", "Design ideas", html`<textarea class="input" id="design" name="design" rows="4" maxlength="${LIMITS.design}" placeholder="Two tiers, fresh flowers, a gold plaque"${a11y("design", true)}>${v.design}</textarea>`, "Colours, a theme, or an Instagram post you love.")}
    </div>
    <div class="hp" aria-hidden="true"><label for="leave_empty">Leave this empty</label><input id="leave_empty" name="leave_empty" tabindex="-1" autocomplete="off"></div>
    ${turnstileSiteKey ? html`<div class="cf-turnstile" data-sitekey="${turnstileSiteKey}" data-theme="light"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : ""}
    <button class="btn btn--ink" type="submit">Send request</button>
    <p class="muted small">Sending this doesn’t book a date or take payment. Marina confirms availability in her reply.</p>
  </form>
</section>`;
}
