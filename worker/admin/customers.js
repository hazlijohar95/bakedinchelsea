// @ts-check
// Customers: everyone who has ordered a cake, bought a pass, asked for a quote, joined a list or signed in, and what each
// has done with the shop, put together from their records (worker/db/customers.js). Their points can be changed here;
// their account is in accounts.js.
// Loaders and an action for the admin app (app/routes/_shell/customers).

import { pointsText } from "../../site/js/shop/points.js";
import { contactOf, listCustomers, recordsOf } from "../db/customers.js";
import { adjustPoints, pointsOf } from "../db/points.js";
import { getSettings } from "../db/settings.js";
import { dayMonthYear, longDate } from "../domain/dates.js";
import { rm } from "../domain/money.js";
import { emailKey } from "../domain/popup.js";
import { theWaitlist } from "../domain/waitlist.js";
import { field } from "../http.js";
import { newSecret } from "../security/secrets.js";
import { loadAccount, loadAccountsUse } from "./accounts.js";
import { CUSTOMER_FILTERS, count, STATUS_LABEL, TONE, withFlash } from "./ui.js";

/** @typedef {import("./app.js").AdminCtx} AdminCtx */
/** @typedef {import("./ui.js").FormError} FormError */
/** @typedef {import("../db/customers.js").Customer} Customer */
/** @typedef {import("../db/customers.js").CustomerFilter} CustomerFilter */

const PAGE = 50;

/** Any record's id: an order's or a request's code, or a UUID. */
const RECORD = /^[A-Za-z0-9-]{4,40}$/;

/** What someone has done, in a line: "3 cake orders, 1 pass, RM1,440". @param {Customer} p */
function summaryOf(p) {
  const did = [
    p.cakes ? count(p.cakes, "cake order") : "",
    p.passes ? count(p.passes, "pass", "passes") : "",
    p.spentSen ? rm(p.spentSen) : "",
    p.requests ? count(p.requests, "request") : "",
    p.waitlist ? "waitlist" : "",
    p.priority ? "priority list" : "",
  ].filter(Boolean);
  const line = did.join(", ") || (p.accountOnly ? "only an account so far" : "started an order but didn't pay");
  return line[0].toUpperCase() + line.slice(1);
}

/**
 * The list, a page at a time.
 * @param {AdminCtx} c @param {{ show?: string, q?: string, page?: string }} search
 */
export async function loadCustomers(c, { show = "", q = "", page = "" }) {
  const query = q.trim().slice(0, 80);
  // A search looks through everyone, whichever list she was on.
  const filter = !query && Object.hasOwn(CUSTOMER_FILTERS, show) ? /** @type {CustomerFilter} */ (show) : "all";
  const at = Math.min(Math.max(1, Math.trunc(Number(page)) || 1), 1000);
  const [{ customers, total }, use] = await Promise.all([
    listCustomers(c.env.DB, { filter, query, limit: PAGE, offset: (at - 1) * PAGE }),
    filter === "accounts" ? loadAccountsUse(c) : null,
  ]);
  return {
    filter,
    query,
    page: at,
    total,
    /** How much accounts are used, on their own list. */
    use,
    pages: Math.max(1, Math.ceil(total / PAGE)),
    customers: customers.map((p) => ({
      id: p.id,
      name: p.name,
      phone: p.phone,
      email: p.email,
      summary: summaryOf(p),
      here: filter === "accounts" && p.here ? `Last here ${dayMonthYear(p.here)}` : "",
    })),
  };
}

/** One thing they did, as a line that opens it. @typedef {{ id: string, href: string, at: string, title: string, detail: string, note: string, pill: { label: string, tone: string } | null }} Deed */

/** @type {Record<string, { label: string, tone: string }>} */
const REQUEST = {
  new: { label: "Needs a quote", tone: "wait" },
  quoted: { label: "Quoted", tone: "go" },
  declined: { label: "Declined", tone: "off" },
};

/** @param {import("../db/customers.js").CustomerSignup} s */
const signupPill = (s) =>
  s.invited
    ? { label: "Invited", tone: "go" }
    : s.declined || s.pick === -1
      ? { label: "Not this time", tone: "off" }
      : s.pick === 1
        ? { label: "Shortlisted", tone: "warm" }
        : s.confirmed
          ? { label: "Waiting", tone: "wait" }
          : { label: "Not confirmed", tone: "off" };

/**
 * One person, by the id of any record of theirs. Null when there is no such record, or its contact details have been
 * removed under the privacy policy.
 * @param {AdminCtx} c @param {string} id
 */
export async function loadCustomer(c, id) {
  const who = RECORD.test(id) ? await contactOf(c.env.DB, id) : null;
  if (!who) return null;
  const r = await recordsOf(c.env.DB, who);
  const kept = r.orders.filter((o) => o.kept);
  /** @type {Deed[]} */
  const deeds = [
    ...r.orders.map((o) => ({
      id: o.id,
      href: `/admin/orders/${o.id}`,
      at: o.at,
      title: o.kind === "popup" ? `Pass for ${o.popupTitle ?? "a pop-up"}` : o.what || "Cake order",
      detail: [o.kind === "popup" ? o.what : `For ${longDate(o.day)}`, rm(o.totalSen)].filter(Boolean).join(", "),
      note: o.note,
      pill: o.refundOwed
        ? { label: "Refund owed", tone: "wait" }
        : // A paid pass has nothing to bake for it, so it has no status worth saying.
          o.kind === "popup" && o.standing === "paid"
          ? null
          : { label: STATUS_LABEL[o.standing], tone: TONE[o.standing] },
    })),
    ...r.requests.map((q) => ({
      id: q.id,
      href: `/admin/requests/${q.id}`,
      at: q.at,
      title: "Custom cake request",
      detail: q.design.length > 90 ? `${q.design.slice(0, 90).trimEnd()}…` : q.design,
      note: "",
      pill: REQUEST[q.status] ?? REQUEST.new,
    })),
    ...r.signups.map((s) => ({
      id: s.id,
      href: `/admin/waitlist/${s.id}`,
      at: s.at,
      title: `Joined ${theWaitlist(s.waitlist)}`,
      detail: "",
      note: s.note,
      pill: signupPill(s),
    })),
    ...r.priority.map((p) => ({
      id: p.id,
      href: `/admin/priority/${p.id}`,
      at: p.at,
      title: `Number ${p.position} on the priority list`,
      detail: "",
      note: p.note,
      pill: null,
    })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  // Anyone can type this email into a form, so the latest record they paid for, confirmed by email, or that Marina
  // wrote down says who they are. The rest only fill in what those leave out.
  const newestFirst = (/** @type {{ at: string }} */ a, /** @type {{ at: string }} */ b) =>
    Date.parse(b.at) - Date.parse(a.at);
  const sure = [
    // What is saved in their account comes first, whenever that was: they were signed in, or Marina put it right.
    ...(r.saved ? [r.saved] : []),
    ...[...kept, ...r.signups.filter((s) => s.confirmed), ...r.priority].sort(newestFirst),
  ];
  const typed = [...r.orders, ...r.requests, ...r.signups].sort(newestFirst);
  const newest = (/** @type {"name" | "email" | "phone"} */ key) =>
    [...sure, ...typed].find((x) => x[key])?.[key] ?? who[key];
  /** Whether what's shown came from a record that proves it, rather than one anyone could have typed. */
  const isSure = (/** @type {"name" | "phone"} */ key) => sure.some((x) => x[key]);
  const phone = newest("phone");
  const known = new Set([phone, ...sure.map((x) => x.phone)]);
  const email = newest("email");
  const [points, account] = await Promise.all([personPoints(c, email), loadAccount(c, email)]);
  return {
    id,
    name: newest("name"),
    email,
    phone,
    /** The name and phone fit to act on: "" when only an unpaid or unconfirmed record has one. */
    confirmed: { name: isSure("name") ? newest("name") : "", phone: isSure("phone") ? phone : "" },
    /** Other numbers given with this email, on records nobody paid for or confirmed. */
    otherPhones: [...new Set(typed.map((x) => x.phone))].filter((p) => p && !known.has(p)).slice(0, 3),
    cakes: kept.filter((o) => o.kind !== "popup").length,
    passes: kept.filter((o) => o.kind === "popup").length,
    spentSen: kept.reduce((n, o) => n + o.totalSen, 0),
    onPriorityList: r.priority.length > 0,
    updates: r.updates,
    points,
    account,
    samePhone: r.samePhone,
    deeds,
  };
}

/** The most Marina can give or take at once, so a slip of the finger isn't a fortune. */
export const ADJUST_MAX = 10_000;

/** What changed a balance, in Marina's words. @param {import("../db/points.js").PointsEntry} e */
const entryTitle = (e) =>
  ({
    earned: "Earned",
    spent: "Used",
    adjusted: e.points > 0 ? "Added" : "Taken off",
    expired: "Ran out",
  })[e.kind];

/**
 * Someone's points, or null when they have no email to keep them under, or there's nothing to show while points are off.
 * @param {AdminCtx} c @param {string} email
 */
async function personPoints(c, email) {
  if (!email) return null;
  const [{ points }, p] = await Promise.all([getSettings(c.env.DB), pointsOf(c.env.DB, emailKey(email), c.now)]);
  if (!points.on && !p.history.length) return null;
  return {
    balance: p.balance,
    coming: p.coming,
    lastsUntil: p.lastsUntil,
    /** This form's own id, so sending it twice changes the balance once. */
    ref: newSecret(),
    history: p.history.map((e) => ({ ...e, title: entryTitle(e) })),
  };
}

/**
 * Give someone points or take them away. `id` is any record of theirs, as in their page's address.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string } | FormError>}
 */
export async function changePoints(c, form) {
  const id = field(form, "id", 40);
  const ref = field(form, "ref", 80);
  const customer = RECORD.test(id) && ref ? await loadCustomer(c, id) : null;
  if (!customer?.email) return { error: "That customer isn't there any more." };
  const typed = field(form, "points", 10).replace(/[,\s]/g, "");
  const n = /^\d+$/.test(typed) ? Number(typed) : 0;
  if (n < 1 || n > ADJUST_MAX)
    return {
      error: `Enter a whole number of points, up to ${ADJUST_MAX.toLocaleString("en-MY")}.`,
      field: "points",
    };
  const reason = field(form, "reason", 200);
  if (!reason) return { error: "Say why, so it makes sense later.", field: "reason" };
  const taking = field(form, "way", 4) === "take";
  const done = await adjustPoints(
    c.env.DB,
    { emailKey: emailKey(customer.email), points: taking ? -n : n, reason, actor: c.admin, ref },
    c.now,
  );
  if (!done)
    return {
      error: `They have ${pointsText(customer.points?.balance ?? 0)}, so you can't take off that many.`,
      field: "points",
    };
  return { to: withFlash(`/admin/customers/${id}`, taking ? "points_taken" : "points_given") };
}
