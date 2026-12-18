// @ts-check
// The admin's page shell, shared bits of markup, and the sign-in pages.

import { countNewRequests } from "../db.js";
import { html, page, raw } from "../http.js";

/** @typedef {import("../http.js").Html} Html */
/** @typedef {import("../domain/order.js").Status} Status */
/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {"today" | "orders" | "calendar" | "requests" | "popups" | "priority" | "menu" | "settings" | "more"} Section */
/** A rejected form: what to say, and the field to say it beside. @typedef {{ error: string, field?: string }} FormError */

const icon = (/** @type {string} */ d) =>
  raw(
    `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`,
  );

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/**
 * A spoken name for a photo file, so a picker reads "Photo 3, 1 December, editorial" instead of "03_december01_editorial".
 * @param {string} stem
 */
export function photoLabel(stem) {
  const m = stem.match(/^(\d+)_([a-z]+)(\d+)(?:_([a-z]+))?$/);
  if (!m || !MONTHS.includes(m[2])) return stem.replaceAll("_", " ");
  const month = m[2][0].toUpperCase() + m[2].slice(1);
  return `Photo ${Number(m[1])}, ${Number(m[3])} ${month}${m[4] ? `, ${m[4]}` : ""}`;
}

/** @satisfies {Record<Section | "whatsapp" | "phone" | "mail" | "chevron" | "check", Html>} */
export const ICONS = {
  today: icon(
    '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  ),
  orders: icon('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>'),
  calendar: icon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  requests: icon('<path d="M4 5h16v11H8l-4 4z"/>'),
  popups: icon(
    '<path d="M3 10 5 4h14l2 6"/><path d="M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 12v8h14v-8"/>',
  ),
  priority: icon(
    '<path d="M10 6h10M10 12h10M10 18h10"/><path d="m3.5 6 1.5 1.5L8 4.5M3.5 12l1.5 1.5L8 10.5M3.5 18l1.5 1.5L8 16.5"/>',
  ),
  menu: icon('<path d="M4 13h16v7H4zM6 13V9h12v4M12 9V5"/><circle cx="12" cy="4" r="1"/>'),
  settings: icon(
    '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  ),
  more: icon('<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>'),
  whatsapp: icon(
    '<path d="M4 20l1.3-4A8 8 0 1 1 8.2 19z"/><path d="M9 9c0 3 3 6 6 6l1-1.6-2-1-1 .8a4 4 0 0 1-2.2-2.2l.8-1-1-2z"/>',
  ),
  phone: icon('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>'),
  mail: icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'),
  chevron: icon('<path d="m9 6 6 6-6 6"/>'),
  check: icon('<path d="m5 12 5 5 9-10"/>'),
};

/**
 * Marina's jobs in the order she does them. The first three are daily and sit in the phone's bottom bar; the rest
 * are weekly or rarer, so on a phone they live behind "More" and on a wide screen they sit lower in the sidebar.
 * @type {{ id: Section, href: string, label: string, place: "main" | "rare" | "more" }[]}
 */
const NAV = [
  { id: "today", href: "/admin", label: "Today", place: "main" },
  { id: "orders", href: "/admin/orders", label: "Orders", place: "main" },
  { id: "calendar", href: "/admin/calendar", label: "Calendar", place: "main" },
  { id: "requests", href: "/admin/requests", label: "Custom requests", place: "rare" },
  { id: "popups", href: "/admin/popups", label: "Pop-ups", place: "rare" },
  { id: "priority", href: "/admin/priority", label: "Priority list", place: "rare" },
  { id: "menu", href: "/admin/menu", label: "Menu", place: "rare" },
  { id: "settings", href: "/admin/settings", label: "Settings", place: "rare" },
  { id: "more", href: "/admin/more", label: "More", place: "more" },
];

/** The sections a phone reaches through "More". */
export const RARE = NAV.filter((n) => n.place === "rare");

/** Counts beside nav items, such as requests waiting for a quote. @typedef {Partial<Record<Section, number>>} Badges */

/** What needs her in each section, for `adminPage`'s `badges`. One COUNT. @param {D1Database} db @returns {Promise<Badges>} */
export const navBadges = async (db) => ({ requests: await countNewRequests(db) });

/** @param {number} n */
const badge = (n) =>
  n > 0
    ? html`<span class="nav-badge"><span class="sr-only">, </span>${n}<span class="sr-only"> waiting</span></span>`
    : "";

/** "More" on a phone stands in for the sections behind it, so it carries their counts. @param {Section | null} section @param {Badges} badges */
const nav = (section, badges) =>
  html`<nav class="nav" aria-label="Main">${NAV.map((n) => {
    const current = n.id === section || (n.place === "more" && RARE.some((r) => r.id === section));
    const waiting = n.place === "more" ? RARE.reduce((sum, r) => sum + (badges[r.id] ?? 0), 0) : (badges[n.id] ?? 0);
    return html`<a class="nav-${n.place}" href="${n.href}"${current ? raw(' aria-current="page"') : ""}>${ICONS[n.id]}<span>${n.label}${badge(waiting)}</span></a>`;
  })}</nav>`;

/**
 * The brand slot. The shell and the sign-in pages both get their mark from here and nowhere else, so the logo can be
 * swapped in this one function.
 */
export const brand = () =>
  html`<a class="brand" href="/admin" aria-label="Baked in Chelsea admin"><img class="brand__mark" src="/assets/brand/mark-small.svg" width="28" height="28" alt=""><img class="brand__word" src="/assets/brand/wordmark.svg" width="656" height="96" alt=""></a>`;

/** Messages a redirect can ask for with `?m=`. A fixed set, so a link can't make the admin say anything else. */
const FLASH = {
  saved: "Saved.",
  moved: "Order updated.",
  undone: "Undone.",
  stale: "That order had already changed. This is how it stands now.",
  quoted: "Quote sent. The customer has an email with the payment link.",
  declined: "Request declined.",
  added: "Cake added to the menu.",
  added_hidden: "Cake saved. It stays hidden until you turn on Show on the menu.",
  cake_deleted: "Cake deleted.",
  popup_created: "Pop-up saved as a draft.",
  published: "Published. The pop-up is on the website.",
  unpublished: "Back to draft. The pop-up is off the website.",
  popup_cancelled: "Pop-up cancelled. Pass holders are being emailed.",
  deleted: "Draft deleted.",
  priority_added: "Added to the priority list.",
  priority_removed: "Removed from the priority list.",
  noted: "Note saved.",
  note_cleared: "Note removed.",
  day_note: "Note saved. The day is still closed; Open this day takes orders again.",
  unchanged: "Nothing changed.",
  changed: "Order changed. The customer has an email with the new details.",
  refunded: "Marked refunded.",
  refund_sent: "Refunded through CHIP.",
  refund_pending: "Refund sent to CHIP. CHIP is still processing it.",
  pass_cancelled: "Pass cancelled. Its holder has been emailed, and its refund is listed below.",
  reinstated: "Back to To bake. The customer has their booking confirmation.",
  resent: "Email sent again.",
  resend_failed: "It didn't send this time either. Message them on WhatsApp instead.",
  duplicated: "Copied into a new draft a week or more later. Check the date, then publish.",
  orders_paused: "Orders paused. The menu stays up.",
  orders_resumed: "Taking orders again.",
  saved_overbooked: "Saved. More cakes are booked than this day now takes; they stay booked.",
};

/** @param {URL} url */
const flashFor = (url) => {
  const key = url.searchParams.get("m");
  return key && Object.hasOwn(FLASH, key) ? FLASH[/** @type {keyof typeof FLASH} */ (key)] : null;
};

const HEAD = html`<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="referrer" content="same-origin">
<meta name="theme-color" content="#faf7f0">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/dm-sans-latin.woff2?v=9a8a3a93db" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/fraunces-latin.woff2?v=a1975d29d5" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/admin.css?v=5a88125435">
<script src="/js/admin/admin.js?v=cb0762ad34" defer></script>
<script type="module" src="/js/admin/popup-editor.js?v=ff7ba4999c"></script>`;

/** Sections whose lists change while her phone sits in a pocket: they refetch when she comes back to them. */
const LIVE = new Set(["today", "orders", "calendar"]);

/**
 * A signed-in page. `flash` replaces the message `?m=` asks for, when a page has something better to say; null
 * means the page says it somewhere else. `section` null highlights nothing in the nav. `live` pages refetch after
 * she has been away a minute; a page showing a rejected form never does, so what she typed stays.
 * @param {{ title: string, section: Section | null, url: URL, body: Html | Html[], error?: FormError, flash?: Html | null, live?: boolean, badges?: Badges | Promise<Badges> }} p
 * @param {ResponseInit} [init]
 */
export async function adminPage({ title, section, url, body, error, flash, live, badges: counting = {} }, init) {
  const badges = await counting;
  const notice = flash === undefined ? flashFor(url) : flash;
  const refetch = !error && (live ?? (section !== null && LIVE.has(section)));
  return page(
    html`<html lang="en"><head>${HEAD}<title>${title} · Baked in Chelsea</title></head>
<body class="admin"${refetch ? raw(" data-live") : ""}>
<a class="skip" href="#main">Skip to content</a>
<header class="side">
  ${brand()}
  ${nav(section, badges)}
  <form class="signout" method="post" action="/admin/logout"><button class="btn quiet">Sign out</button></form>
</header>
<p class="sr-only" role="status" id="announce"></p>
<main class="main" id="main">
  ${notice ? html`<div class="flash">${notice}</div>` : ""}
  ${
    error
      ? html`<p class="flash error" role="alert">${error.field ? html`<a href="#f-${error.field}">${error.error}</a>` : error.error}</p>`
      : ""
  }
  ${body}
</main>
</body></html>`,
    init,
  );
}

/** A page outside the session: sign-in and its replies. @param {string} title @param {Html} body @param {ResponseInit} [init] */
export function signinPage(title, body, init) {
  return page(
    html`<html lang="en"><head>${HEAD}<title>${title} · Baked in Chelsea</title></head>
<body class="admin signin"><main class="signin-card">
${brand()}
${body}
</main></body></html>`,
    init,
  );
}

export const loginPage = () =>
  signinPage(
    "Sign in",
    html`<h1>Sign in</h1>
<form method="post" action="/admin/login" class="stack">
  <div class="field"><label for="f-email">Your email</label>
    <input type="email" id="f-email" name="email" required autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" placeholder="you@example.com">
  </div>
  <button class="btn primary">Email me a sign-in link</button>
</form>`,
  );

export const checkEmailPage = () =>
  signinPage(
    "Check your email",
    html`<h1>Check your email</h1>
<p>If that address can sign in, a link is on its way. It works once, for 15 minutes.</p>
<p><a class="tap" href="/admin/login">Use a different email</a></p>`,
  );

/** A second request for the same address inside a minute. Shown whether or not the address can sign in. */
export const sentRecentlyPage = () =>
  signinPage(
    "Check your email",
    html`<h1>Check your email</h1>
<p>We sent a link a moment ago. Use that one, or try again in a minute.</p>
<p><a class="tap" href="/admin/login">Use a different email</a></p>`,
  );

/** The emailed link lands here. It doesn't sign in by itself, because mail scanners open links. @param {string} token */
export const confirmSigninPage = (token) =>
  signinPage(
    "Sign in",
    html`<h1>Sign in to the shop</h1>
<form method="post" action="/admin/auth" class="stack">
  <input type="hidden" name="t" value="${token}">
  <button class="btn primary">Sign in</button>
</form>`,
  );

export const linkExpiredPage = () =>
  signinPage(
    "Link expired",
    html`<h1>That link has expired</h1>
<p>Sign-in links work once, for 15 minutes.</p>
<p><a class="btn primary" href="/admin/login">Send a new link</a></p>`,
    { status: 400 },
  );

/** @param {string} link */
export const signinEmail = (link) => ({
  subject: "Your sign-in link for Baked in Chelsea",
  text: `Tap to sign in to the shop admin:\n\n${link}\n\nThe link works once, for 15 minutes. If you didn't ask for it, ignore this email.`,
  html: html`<p>Tap to sign in to the shop admin:</p>
<p><a href="${link}" style="display:inline-block;background:#1a1714;color:#faf7f0;text-decoration:none;padding:14px 22px;border-radius:999px">Sign in</a></p>
<p style="color:#5e564d">The link works once, for 15 minutes. If you didn't ask for it, ignore this email.</p>`.value,
});

// ---- Shared bits ----

/** What each status is called in the admin: what Marina does next, not the database's word for it. @type {Record<Standing, string>} */
export const STATUS_LABEL = {
  pending_payment: "Unpaid",
  paid: "To bake",
  baking: "Baking",
  ready: "Ready",
  collected: "Collected",
  expired: "Not paid in time",
  cancelled: "Cancelled",
  no_show: "Didn't collect",
};

/** @type {Record<Standing, string>} */
const TONE = {
  pending_payment: "wait",
  paid: "go",
  baking: "warm",
  ready: "ready",
  collected: "done",
  expired: "off",
  cancelled: "off",
  no_show: "off",
};

/** @param {Standing} status */
export const pill = (status) => html`<span class="pill ${TONE[status]}">${STATUS_LABEL[status]}</span>`;

const dayFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
/** "Sat 12 Dec". @param {string} date */
export const shortDate = (date) => dayFormat.format(new Date(`${date}T00:00:00Z`));

const timeFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});
/** An ISO instant in Malaysia time: "5 Dec, 2:14 pm". @param {string} iso */
export const dateTime = (iso) => timeFormat.format(new Date(iso));

/** A WhatsApp chat, started with `text` when given. @param {string} phone @param {string} [text] */
export const whatsapp = (phone, text) =>
  `https://wa.me/${phone.replace(/\D/g, "")}${text ? `?text=${encodeURIComponent(text)}` : ""}`;

/**
 * WhatsApp, call and email as three buttons, with the details written out below for reading aloud. Either can be
 * empty once the retention job has removed a customer's details.
 * @param {{ phone: string, email: string }} who @param {string} [text]  What the WhatsApp chat starts with.
 */
export const contact = ({ phone, email }, text) =>
  phone || email
    ? html`<div class="contact">
  ${phone ? html`<a class="btn wa" href="${whatsapp(phone, text)}" target="_blank" rel="noopener">${ICONS.whatsapp}WhatsApp</a>` : ""}
  ${phone ? html`<a class="btn soft" href="tel:${phone}">${ICONS.phone}Call</a>` : ""}
  ${email ? html`<a class="btn soft" href="mailto:${email}">${ICONS.mail}Email</a>` : ""}
</div>
<p class="muted break">${[phone, email].filter(Boolean).join(" · ")}</p>`
    : html`<p class="muted">Contact details removed.</p>`;

/**
 * A labelled control with its hint and its error. `control` gets the attributes that tie the three together.
 * @param {{ label: string, name: string, hint?: string, error?: FormError, cls?: string, control: (attrs: Html) => Html }} f
 */
export function formField({ label, name, hint, error, cls = "", control }) {
  const bad = error?.field === name;
  const describedBy = [hint ? `h-${name}` : "", bad ? `e-${name}` : ""].filter(Boolean).join(" ");
  const attrs = html` id="f-${name}" name="${name}"${describedBy ? html` aria-describedby="${describedBy}"` : ""}${bad ? raw(' aria-invalid="true" autofocus') : ""}`;
  return html`<div class="field ${cls}">
  <label for="f-${name}">${label}</label>
  ${hint ? html`<p class="hint" id="h-${name}">${hint}</p>` : ""}
  ${control(attrs)}
  ${fieldError(error, name)}
</div>`;
}

/** @param {FormError | undefined} error @param {string} name */
export const fieldError = (error, name) =>
  error?.field === name ? html`<p class="field-error" id="e-${name}">${error.error}</p>` : "";

/** An amount in ringgit, with the currency shown beside the box so the label doesn't have to say it. @param {Html} attrs @param {string} value */
export const moneyInput = (attrs, value) =>
  html`<span class="money"><span aria-hidden="true">RM</span><input type="text" inputmode="decimal" autocomplete="off"${attrs} value="${value}"></span>`;

/** "1 cake", "3 cakes". @param {number} n @param {string} one @param {string} [many] */
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A POSTed form's redirect target, kept inside the admin. @param {string} value @param {string} fallback */
export function returnPath(value, fallback) {
  return /^\/admin(?:[/?#]|$)/.test(value) ? value : fallback;
}

/**
 * `path` with `?m=` set and an optional `#fragment`.
 * @param {string} path @param {keyof typeof FLASH} message @param {string} [hash]
 */
export function withFlash(path, message, hash) {
  const url = new URL(path, "http://admin.invalid");
  url.searchParams.set("m", message);
  if (hash) url.hash = hash;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** @param {URL} url */
export const notFound = (url) =>
  adminPage(
    {
      title: "Not found",
      section: null,
      url,
      body: html`<h1>Page not found</h1><p>That page doesn't exist. <a class="tap" href="/admin">Go to Today</a></p>`,
    },
    { status: 404 },
  );
