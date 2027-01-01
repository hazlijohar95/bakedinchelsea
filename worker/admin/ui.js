// @ts-check
// The admin's shared words and formats: the nav, flash messages, status labels, dates, and the sign-in email.

import { countNewRequests } from "../db/requests.js";
import { websiteNow } from "../db/website.js";
import { posterWords } from "../domain/posters.js";
import { html } from "../http.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/order.js").Status} Status */
/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {"today" | "orders" | "calendar" | "requests" | "customers" | "points" | "popups" | "waitlist" | "priority" | "menu" | "settings" | "more"} Section */
/** @typedef {"Daily" | "People" | "Shop"} NavGroup */
/** A rejected form: what to say, and the field to say it beside. @typedef {{ error: string, field?: string }} FormError */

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
 * A poster goes by what it says.
 * @param {string} stem
 */
export function photoLabel(stem) {
  const words = posterWords(stem);
  if (words) return `Poster, “${words}”`;
  const m = stem.match(/^(\d+)_([a-z]+)(\d+)(?:_([a-z]+))?$/);
  if (!m || !MONTHS.includes(m[2])) return stem.replaceAll("_", " ");
  const month = m[2][0].toUpperCase() + m[2].slice(1);
  return `Photo ${Number(m[1])}, ${Number(m[3])} ${month}${m[4] ? `, ${m[4]}` : ""}`;
}

/**
 * Marina's jobs, in the groups the sidebar shows them in. The first three are daily and sit in the phone's bottom bar;
 * the rest are weekly or rarer, so on a phone they live behind "More". navFor says which while just the pop-up shows.
 * @type {{ id: Section, href: string, label: string, place: "main" | "rare" | "more", group: NavGroup | "" }[]}
 */
export const NAV = [
  { id: "today", href: "/admin", label: "Today", place: "main", group: "Daily" },
  { id: "orders", href: "/admin/orders", label: "Orders", place: "main", group: "Daily" },
  { id: "calendar", href: "/admin/calendar", label: "Calendar", place: "main", group: "Daily" },
  { id: "requests", href: "/admin/requests", label: "Custom requests", place: "rare", group: "Daily" },
  { id: "customers", href: "/admin/customers", label: "Customers", place: "rare", group: "People" },
  { id: "points", href: "/admin/points", label: "Points", place: "rare", group: "People" },
  { id: "waitlist", href: "/admin/waitlist", label: "Waitlist", place: "rare", group: "People" },
  { id: "priority", href: "/admin/priority", label: "Priority list", place: "rare", group: "People" },
  { id: "popups", href: "/admin/popups", label: "Pop-ups", place: "rare", group: "Shop" },
  { id: "menu", href: "/admin/menu", label: "Menu", place: "rare", group: "Shop" },
  { id: "settings", href: "/admin/settings", label: "Settings", place: "rare", group: "Shop" },
  { id: "more", href: "/admin/more", label: "More", place: "more", group: "" },
];

/** The sidebar's groups, in order. "More" is in none of them. @type {NavGroup[]} */
export const NAV_GROUPS = ["Daily", "People", "Shop"];

/** The daily jobs while the website shows just the pop-up: no cakes are being ordered, so the pop-up is the work. @type {Section[]} */
const POPUP_DAILY = ["today", "popups", "waitlist"];

/**
 * The nav as the website stands. The sidebar stays as it is, so nothing moves on a computer; only what a phone keeps
 * in its bottom bar changes. @param {boolean} popupOnly @returns {typeof NAV}
 */
export const navFor = (popupOnly) =>
  popupOnly
    ? NAV.map((n) => (n.place === "more" ? n : { ...n, place: POPUP_DAILY.includes(n.id) ? "main" : "rare" }))
    : NAV;

/** Counts beside nav items, such as requests waiting for a quote. @typedef {Partial<Record<Section, number>>} Badges */

/** What needs her in each section, shown beside the nav. One COUNT. @param {Database} db @returns {Promise<Badges>} */
export const navBadges = async (db) => ({ requests: await countNewRequests(db) });

/** What the frame around every screen shows: the counts, and which nav. @typedef {{ badges: Badges, popupOnly: boolean }} Frame */

/** @param {Database} db @param {Date} now @returns {Promise<Frame>} */
export async function loadFrame(db, now) {
  const [badges, { popupOnly }] = await Promise.all([navBadges(db), websiteNow(db, now)]);
  return { badges, popupOnly };
}

/** The field that sends back an email address a form was asked about, to keep it as it is. */
export const KEEP_EMAIL = "keepEmail";

/** Messages a redirect can ask for with `?m=`. A fixed set, so a link can't make the admin say anything else. */
export const FLASH = {
  saved: "Saved.",
  moved: "Order updated.",
  undone: "Undone.",
  all_baking: "They're all marked as baking.",
  some_baking: "Some of those had already changed, so they were left alone. This is how they stand now.",
  stale: "That order had already changed. This is how it stands now.",
  quoted: "Quote sent. The customer has an email with the payment link.",
  declined: "Request declined.",
  added: "It's on the menu.",
  cake_hidden: "It's hidden. Customers can't see it now.",
  added_hidden: "Cake saved. It stays hidden until you put it on the menu.",
  cake_deleted: "Cake deleted.",
  popup_created: "Pop-up saved as a draft.",
  published: "Published. The pop-up is on the website.",
  unpublished: "Back to draft. The pop-up is off the website.",
  popup_cancelled: "Pop-up cancelled. Pass holders are being emailed.",
  deleted: "Draft deleted.",
  priority_added: "Added to the priority list.",
  priority_added_emailed: "Added, and emailed their link. They can pre-order now.",
  priority_added_unsent: "Added, but their email didn't send. Check the address below.",
  priority_saved_emailed: "Saved, and emailed their link to the address you gave. They can pre-order now.",
  priority_saved_unsent: "Saved, but their email didn't send. Check the address below.",
  priority_removed: "Removed from the priority list.",
  priority_emailed: "Their emails go out over the next few minutes, a batch at a time.",
  priority_emailed_one: "Emailed. They can pre-order now, and nobody else was told.",
  priority_not_emailed: "Nothing was sent just now. This is how it stands, and you can send their link yourself.",
  priority_email_failed: "Their email didn't send. Check the address below, or send their link yourself.",
  priority_let_in: "They can pre-order now. Send them their link.",
  email_note_saved: "Saved. Your words are in the emails below, and in every one still to go.",
  email_note_removed: "Your words are out of the emails still to go.",
  news_started: "On their way. The emails start going out within ten minutes.",
  email_test_sent: "Test sent to you, and nobody else.",
  invited: "Invited. Their emails go out over the next few minutes, a batch at a time.",
  invited_later: "Invited. Their emails go out when early access opens, so their links work straight away.",
  invited_already: "They were already invited, so nobody was invited again.",
  shortlisted: "Shortlisted. They're at the top of the list now.",
  set_aside: "Set aside, and not emailed. They're under Not this time if you change your mind.",
  invite_revoked: "Invitation taken back. They can't pre-order early with it any more.",
  declines_queued: "“Not this time” emails are on their way to everyone not invited, a batch every 10 minutes.",
  waitlist_created: "Waitlist saved. It opens on its own at the time you set.",
  noted: "Note saved.",
  note_cleared: "Note removed.",
  day_note: "Note saved. The day is still closed; Open this day takes orders again.",
  unchanged: "Nothing changed.",
  changed: "Order changed. The customer has an email with the new details.",
  refunded: "Marked refunded. The customer has an email saying it's on its way.",
  order_refund_sent: "Refunded through CHIP. The customer has an email saying it's on its way.",
  order_refund_pending:
    "Refund sent to CHIP, which is still processing it. The customer has an email saying it's on its way.",
  refund_kept: "Closed without a refund. The customer wasn't emailed.",
  refund_sent: "Refunded through CHIP.",
  refund_pending: "Refund sent to CHIP. CHIP is still processing it.",
  pass_cancelled: "Pass cancelled. Its holder has been emailed, and its refund is listed below.",
  reinstated: "Back to To bake. The customer has their booking confirmation.",
  resent: "Email sent again.",
  resend_failed: "It didn't send this time either. Message them on WhatsApp instead.",
  duplicated: "Copied into a new draft a week or more later. Check the date, then publish.",
  orders_paused: "Paused. Nobody can pay, for cakes or pop-up slices. The menu stays up.",
  orders_resumed: "Resumed.",
  cakes_open: "Cake orders are open. Customers can pay now.",
  cakes_soon: "Cake orders open soon. Customers can browse and fill a box, but not pay.",
  website_popup: "The website now shows just the pop-up. The shop is put away, not deleted.",
  website_shop: "The whole shop is back on the website.",
  points_on: "Points are on. New orders earn them, and customers can see them.",
  points_off: "Points are off. Customers can't see, earn or use them. Balances are kept.",
  points_given: "Points added.",
  points_taken: "Points taken off.",
  updates_stopped: "Stopped. They won't get emails about future pop-ups.",
  customer_signed_out: "Signed out on every device. They need a new code to sign in again.",
  saved_overbooked: "Saved. More cakes are booked than this day now takes; they stay booked.",
};

/** The message `?m=` asks for, if it is one of FLASH. @param {string | null | undefined} key */
export const flashText = (key) =>
  key && Object.hasOwn(FLASH, key) ? FLASH[/** @type {keyof typeof FLASH} */ (key)] : null;

/** @param {string} link */
export const signinEmail = (link) => ({
  subject: "Your sign-in link for Baked in Chelsea",
  text: `Tap to sign in to the shop admin:\n\n${link}\n\nThe link works once, for 15 minutes. If you didn't ask for it, ignore this email.`,
  html: html`<p>Tap to sign in to the shop admin:</p>
<p><a href="${link}" style="display:inline-block;background:#231b38;color:#fffaed;text-decoration:none;padding:14px 22px;border-radius:999px">Sign in</a></p>
<p style="color:#5e564d">The link works once, for 15 minutes. If you didn't ask for it, ignore this email.</p>`.value,
});

// ---- Shared bits ----

/** Which people the Customers list shows. @type {Record<import("../db/customers.js").CustomerFilter, string>} */
export const CUSTOMER_FILTERS = {
  all: "Everyone",
  regulars: "Regulars",
  waitlist: "On a waitlist",
  accounts: "Use their account",
};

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
export const TONE = {
  pending_payment: "wait",
  paid: "go",
  baking: "warm",
  ready: "ready",
  collected: "done",
  expired: "off",
  cancelled: "off",
  no_show: "off",
};

/** A WhatsApp chat, started with `text` when given. @param {string} phone @param {string} [text] */
export const whatsapp = (phone, text) =>
  `https://wa.me/${phone.replace(/\D/g, "")}${text ? `?text=${encodeURIComponent(text)}` : ""}`;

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
