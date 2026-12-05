// @ts-check
// The admin's page shell, shared bits of markup, and the sign-in pages.

import { STATUSES } from "../domain/order.js";
import { html, page, raw } from "../http.js";

/** @typedef {import("../http.js").Html} Html */
/** @typedef {import("../domain/order.js").Status} Status */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {"orders" | "calendar" | "menu" | "requests" | "popups" | "settings"} Section */

const icon = (/** @type {string} */ d) =>
  raw(
    `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`,
  );

/** @type {{ id: Section, href: string, label: string, icon: Html }[]} */
const NAV = [
  {
    id: "orders",
    href: "/admin",
    label: "Orders",
    icon: icon('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>'),
  },
  {
    id: "calendar",
    href: "/admin/calendar",
    label: "Calendar",
    icon: icon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  },
  {
    id: "menu",
    href: "/admin/menu",
    label: "Menu",
    icon: icon('<path d="M4 13h16v7H4zM6 13V9h12v4M12 9V5"/><circle cx="12" cy="4" r="1"/>'),
  },
  {
    id: "requests",
    href: "/admin/requests",
    label: "Requests",
    icon: icon('<path d="M4 5h16v11H8l-4 4z"/>'),
  },
  {
    id: "popups",
    href: "/admin/popups",
    label: "Pop-ups",
    icon: icon('<path d="M3 10l2-6h14l2 6M4 10v10h16V10M3 10h18M9 20v-6h6v6"/>'),
  },
  {
    id: "settings",
    href: "/admin/settings",
    label: "Settings",
    icon: icon(
      '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
    ),
  },
];

/** Messages a redirect can ask for with `?m=`. A fixed set, so a link can't make the admin say anything else. */
const FLASH = {
  saved: "Saved.",
  moved: "Order updated.",
  stale: "That order had already changed. Here is how it stands now.",
  quoted: "Quote sent. The customer has an email with the payment link.",
  declined: "Request declined.",
  added: "Cake added to the menu.",
  popup_created: "Pop-up saved as a draft.",
  published: "Published. The pop-up is on the website.",
  unpublished: "Back to draft. The pop-up is off the website.",
  popup_cancelled: "Pop-up cancelled. Pass holders are being emailed.",
  deleted: "Draft deleted.",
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
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,700&family=Fraunces:opsz,wght@9..144,500;9..144,600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/admin.css">
<script src="/js/admin/admin.js" defer></script>`;

/**
 * A signed-in page.
 * @param {{ title: string, section: Section, url: URL, body: Html | Html[], error?: string }} p
 * @param {ResponseInit} [init]
 */
export function adminPage({ title, section, url, body, error }, init) {
  const flash = flashFor(url);
  return page(
    html`<html lang="en"><head>${HEAD}<title>${title} · Baked in Chelsea</title></head>
<body class="admin">
<header class="topbar">
  <a class="brand" href="/admin">Baked in Chelsea</a>
  <nav class="nav" aria-label="Sections">
    ${NAV.map(
      (n) =>
        html`<a href="${n.href}"${n.id === section ? raw(' aria-current="page"') : ""}>${n.icon}<span>${n.label}</span></a>`,
    )}
  </nav>
  <form method="post" action="/admin/logout"><button class="link">Sign out</button></form>
</header>
<main class="main">
  ${flash ? html`<p class="flash" role="status">${flash}</p>` : ""}
  ${error ? html`<p class="flash error" role="alert">${error}</p>` : ""}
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
<p class="brand">Baked in Chelsea</p>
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
  <label class="field"><span>Your email</span>
    <input type="email" name="email" required autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false">
  </label>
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

/** @type {Record<Status, string>} */
const TONE = {
  pending_payment: "wait",
  paid: "go",
  baking: "warm",
  ready: "ready",
  collected: "done",
  expired: "off",
  cancelled: "off",
};

/** @param {Status} status */
export const pill = (status) => html`<span class="pill ${TONE[status]}">${STATUSES[status].label}</span>`;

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

/** @param {Settings} settings @param {string} id */
export const slotLabel = (settings, id) => settings.slots.find((s) => s.id === id)?.label ?? id;

/** @param {string} phone */
export const whatsapp = (phone) => `https://wa.me/${phone.replace(/\D/g, "")}`;

/** Phone with a WhatsApp button. @param {string} phone */
export const contact = (phone) =>
  html`<span class="phone"><a href="tel:${phone}">${phone}</a> <a class="chip wa" href="${whatsapp(phone)}" target="_blank" rel="noopener">WhatsApp</a></span>`;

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
      section: "orders",
      url,
      body: html`<h1>Not found</h1><p>That page doesn't exist. <a class="tap" href="/admin">Back to orders</a></p>`,
    },
    { status: 404 },
  );
