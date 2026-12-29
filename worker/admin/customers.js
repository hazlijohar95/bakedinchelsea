// @ts-check
// Customers: everyone who has ordered a cake, bought a pass, asked for a quote or joined a list, and what each has done
// with the shop. Read-only, put together from their records (worker/db/customers.js). Loaders for the admin app
// (app/routes/_shell/customers).

import { contactOf, listCustomers, recordsOf } from "../db/customers.js";
import { longDate } from "../domain/dates.js";
import { rm } from "../domain/money.js";
import { count, STATUS_LABEL, TONE } from "./ui.js";

/** @typedef {import("./app.js").AdminCtx} AdminCtx */
/** @typedef {import("../db/customers.js").Customer} Customer */
/** @typedef {import("../db/customers.js").CustomerFilter} CustomerFilter */

/** Which people the list shows. @type {Record<CustomerFilter, string>} */
export const FILTERS = { all: "Everyone", regulars: "Regulars", waitlist: "On a waitlist" };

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
  const line = did.join(", ") || "started an order but didn't pay";
  return line[0].toUpperCase() + line.slice(1);
}

/**
 * The list, a page at a time.
 * @param {AdminCtx} c @param {{ show?: string, q?: string, page?: string }} search
 */
export async function loadCustomers(c, { show = "", q = "", page = "" }) {
  const query = q.trim().slice(0, 80);
  // A search looks through everyone, whichever list she was on.
  const filter = !query && Object.hasOwn(FILTERS, show) ? /** @type {CustomerFilter} */ (show) : "all";
  const at = Math.min(Math.max(1, Math.trunc(Number(page)) || 1), 1000);
  const { customers, total } = await listCustomers(c.env.DB, {
    filter,
    query,
    limit: PAGE,
    offset: (at - 1) * PAGE,
  });
  return {
    filter,
    query,
    page: at,
    total,
    pages: Math.max(1, Math.ceil(total / PAGE)),
    customers: customers.map((p) => ({
      id: p.id,
      name: p.name,
      phone: p.phone,
      email: p.email,
      summary: summaryOf(p),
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
      title: `Joined the ${s.waitlist} waitlist`,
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
    // What they keep in their account comes first, whenever they saved it: they were signed in.
    ...(r.saved ? [r.saved] : []),
    ...[...kept, ...r.signups.filter((s) => s.confirmed), ...r.priority].sort(newestFirst),
  ];
  const typed = [...r.orders, ...r.requests, ...r.signups].sort(newestFirst);
  const newest = (/** @type {"name" | "email" | "phone"} */ key) =>
    [...sure, ...typed].find((x) => x[key])?.[key] ?? who[key];
  const phone = newest("phone");
  const known = new Set([phone, ...sure.map((x) => x.phone)]);
  return {
    id,
    name: newest("name"),
    email: newest("email"),
    phone,
    /** Other numbers given with this email, on records nobody paid for or confirmed. */
    otherPhones: [...new Set(typed.map((x) => x.phone))].filter((p) => p && !known.has(p)).slice(0, 3),
    cakes: kept.filter((o) => o.kind !== "popup").length,
    passes: kept.filter((o) => o.kind === "popup").length,
    spentSen: kept.reduce((n, o) => n + o.totalSen, 0),
    onPriorityList: r.priority.length > 0,
    updates: r.updates,
    samePhone: r.samePhone,
    deeds,
  };
}
