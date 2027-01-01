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
/** @typedef {"Operations" | "Customers" | "Shop"} NavGroup */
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
  { id: "today", href: "/admin", label: "Dashboard", place: "main", group: "Operations" },
  { id: "orders", href: "/admin/orders", label: "Orders", place: "main", group: "Operations" },
  { id: "calendar", href: "/admin/calendar", label: "Calendar", place: "main", group: "Operations" },
  { id: "requests", href: "/admin/requests", label: "Custom requests", place: "rare", group: "Operations" },
  { id: "customers", href: "/admin/customers", label: "Customers", place: "rare", group: "Customers" },
  { id: "points", href: "/admin/points", label: "Points", place: "rare", group: "Customers" },
  { id: "waitlist", href: "/admin/waitlist", label: "Waitlist", place: "rare", group: "Customers" },
  { id: "priority", href: "/admin/priority", label: "Priority list", place: "rare", group: "Customers" },
  { id: "popups", href: "/admin/popups", label: "Pop-ups", place: "rare", group: "Shop" },
  { id: "menu", href: "/admin/menu", label: "Menu", place: "rare", group: "Shop" },
  { id: "settings", href: "/admin/settings", label: "Settings", place: "rare", group: "Shop" },
  { id: "more", href: "/admin/more", label: "More", place: "more", group: "" },
];

/** The sidebar's groups, in order. "More" is in none of them. @type {NavGroup[]} */
export const NAV_GROUPS = ["Operations", "Customers", "Shop"];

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
  undone: "Change undone.",
  all_baking: "All orders marked as baking.",
  some_baking: "Some orders were already updated and weren't changed. Showing the current status.",
  stale: "This order was already updated. Showing the current status.",
  quoted: "Quote sent with a payment link.",
  declined: "Request declined.",
  added: "Cake published.",
  cake_hidden: "Cake hidden.",
  added_hidden: "Cake saved as hidden. Publish it to add it to the menu.",
  cake_deleted: "Cake deleted.",
  popup_created: "Pop-up saved as a draft.",
  published: "Pop-up published.",
  unpublished: "Pop-up unpublished and returned to draft.",
  popup_cancelled: "Pop-up cancelled. Pass holders are being notified by email.",
  deleted: "Draft deleted.",
  priority_added: "Customer added to the priority list.",
  priority_added_emailed: "Customer added and invitation sent.",
  priority_added_unsent: "Customer added, but the invitation failed to send. Check the email address below.",
  priority_saved_emailed: "Changes saved and invitation sent to the new address.",
  priority_saved_unsent: "Changes saved, but the invitation failed to send. Check the email address below.",
  priority_removed: "Customer removed from the priority list.",
  priority_emailed: "Invitations queued. Emails are sent in batches over the next few minutes.",
  priority_emailed_one: "Invitation sent. Pre-order access enabled.",
  priority_not_emailed: "No email was sent. Showing the current status. You can share the link manually.",
  priority_email_failed: "Invitation failed to send. Check the email address below or share the link manually.",
  priority_let_in: "Pre-order access enabled. Share the link with the customer.",
  email_note_saved: "Custom message saved. It applies to all unsent emails.",
  email_note_removed: "Custom message removed from all unsent emails.",
  news_started: "Emails queued. Sending starts within 10 minutes.",
  email_test_sent: "Test email sent to your address.",
  invited: "Invitations queued. Emails are sent in batches over the next few minutes.",
  invited_later: "Invitations scheduled. Emails are sent when early access opens.",
  invited_now: "Pre-order access enabled. Invitation emails are sent within a few minutes.",
  invited_already: "Already invited. No new invitations sent.",
  shortlisted: "Added to shortlist.",
  set_aside: "Excluded. No email sent. View under Excluded to restore.",
  invite_revoked: "Invitation revoked.",
  declines_queued: "“Not selected” emails queued. Sent in batches every 10 minutes.",
  waitlist_created: "Waitlist created. It opens automatically at the scheduled time.",
  noted: "Note saved.",
  note_cleared: "Note removed.",
  day_note: "Note saved. The day remains closed.",
  unchanged: "No changes made.",
  changed: "Order updated. Customer notified by email.",
  refunded: "Marked as refunded. Customer notified by email.",
  order_refund_sent: "Refund issued via CHIP. Customer notified by email.",
  order_refund_pending: "Refund submitted to CHIP and processing. Customer notified by email.",
  refund_kept: "Closed without refund. Customer not notified.",
  refund_sent: "Refund issued via CHIP.",
  refund_pending: "Refund submitted to CHIP and processing.",
  pass_cancelled: "Pass cancelled. Customer notified by email. Issue the refund below.",
  reinstated: "Order reinstated. Confirmation email sent.",
  resent: "Email resent.",
  resend_failed: "Email failed again. Contact the customer via WhatsApp.",
  duplicated: "Pop-up duplicated as a draft with a new date. Check the date before publishing.",
  orders_paused: "All orders paused. Checkout is disabled.",
  orders_resumed: "Orders resumed.",
  cakes_open: "Cake orders opened.",
  cakes_soon: "Cake orders set to coming soon. Checkout is disabled for cakes.",
  website_popup: "Website switched to pop-up only.",
  website_shop: "Website switched to full shop.",
  points_on: "Points enabled.",
  points_off: "Points disabled. Balances are kept.",
  points_given: "Points added.",
  points_taken: "Points deducted.",
  updates_stopped: "Customer unsubscribed from pop-up emails.",
  customer_signed_out: "Customer signed out of all devices.",
  saved_overbooked: "Saved. This day is overbooked. Existing orders aren't affected.",
};

/** The message `?m=` asks for, if it is one of FLASH. @param {string | null | undefined} key */
export const flashText = (key) =>
  key && Object.hasOwn(FLASH, key) ? FLASH[/** @type {keyof typeof FLASH} */ (key)] : null;

/** @param {string} link */
export const signinEmail = (link) => ({
  subject: "Sign in to Baked in Chelsea admin",
  text: `Sign in to the admin:\n\n${link}\n\nThis link can be used once and expires in 15 minutes. If you didn't request it, ignore this email.`,
  html: html`<p>Sign in to the admin:</p>
<p><a href="${link}" style="display:inline-block;background:#231b38;color:#fffaed;text-decoration:none;padding:14px 22px;border-radius:999px">Sign in</a></p>
<p style="color:#5e564d">This link can be used once and expires in 15 minutes. If you didn't request it, ignore this email.</p>`
    .value,
});

// ---- Shared bits ----

/** Which people the Customers list shows. @type {Record<import("../db/customers.js").CustomerFilter, string>} */
export const CUSTOMER_FILTERS = {
  all: "All",
  regulars: "Repeat customers",
  waitlist: "Waitlist",
  accounts: "With account",
};

/** What each status is called in the admin. @type {Record<Standing, string>} */
export const STATUS_LABEL = {
  pending_payment: "Unpaid",
  paid: "Confirmed",
  baking: "Baking",
  ready: "Ready",
  collected: "Collected",
  expired: "Expired",
  cancelled: "Cancelled",
  no_show: "No-show",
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
