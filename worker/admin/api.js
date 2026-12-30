// @ts-check
// The admin's JSON API, /api/v1/admin/. It signs in with the admin's session cookie and calls the same order commands
// as the HTML admin, so the two can never disagree about what is allowed. Every response is written out field by
// field: an order's access key and payment link never leave through here.

import { getOrder, listOrders, searchOrders } from "../db/orders.js";
import { isDate } from "../domain/dates.js";
import { isStanding, isStatus, MOVES, STATUSES, standingOf } from "../domain/order.js";
import { json, sameOrigin } from "../http.js";
import { actOf } from "../result.js";
import { adminSession, withRenewal } from "./auth.js";
import { loadToday } from "./today.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../db/orders.js").Order} Order */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/order.js").Status} Status */
/** @typedef {import("../result.js").Act} Act */
/** @typedef {import("../result.js").Failure} Failure */
/** @typedef {import("../result.js").FailureCode} FailureCode */
/** @typedef {import("./app.js").Deps} Deps */

/**
 * A signed-in API request. `body` is the parsed JSON object on POST, empty on GET.
 * @typedef {object} ApiCtx
 * @property {Env} env
 * @property {URL} url
 * @property {string[]} params
 * @property {Record<string, unknown>} body
 * @property {Act} act
 * @property {Deps} deps
 */

/** @typedef {{ method: "GET" | "POST", path: RegExp, handle: (c: ApiCtx) => Promise<Response> }} ApiRoute */

const PREFIX = "/api/v1/admin";

/** @type {Record<FailureCode, number>} */
const STATUS_OF = { not_found: 404, conflict: 409, invalid: 422, upstream: 502 };

/**
 * Errors keep the `{ error }` shape the guard's refusals already use under /api/, plus a code to branch on.
 * @param {number} status @param {string} code @param {string} error @param {string} [field]
 */
const problem = (status, code, error, field) => json(field ? { error, code, field } : { error, code }, { status });

/** @param {Failure} f */
const failure = (f) => problem(STATUS_OF[f.code], f.code, f.error, f.field);

/** @param {string} field @param {string} error */
const invalid = (field, error) => problem(422, "invalid", error, field);

/** @param {import("../result.js").Result} r */
const done = (r) => (r.ok ? json({ ok: true }) : failure(r));

// ---- Shapes ----

/** @param {ListedOrder} o */
function orderSummary(o) {
  const standing = standingOf(o);
  return {
    id: o.id,
    kind: o.kind,
    status: o.status,
    standing,
    name: o.name,
    pickupDate: o.pickupDate,
    pickupSlot: o.pickupSlot,
    pickupSlotLabel: o.pickupSlotLabel,
    cakes: o.cakes,
    totalSen: o.totalSen,
    pointsSpent: o.pointsSpent,
    discountSen: o.discountSen,
    paidAt: o.paidAt,
    updatedAt: o.updatedAt,
    popupId: o.popupId,
    items: o.items.map((i) => ({
      slug: i.slug,
      name: i.name,
      size: i.size,
      sizeLabel: i.sizeLabel,
      qty: i.qty,
      message: i.message,
      unitPriceSen: i.unitPriceSen,
    })),
  };
}

/** One order in full, with the moves Marina can make from where it stands. @param {Order} o */
function orderDetail(o) {
  const summary = orderSummary(o);
  return {
    ...summary,
    email: o.email,
    phone: o.phone,
    note: o.note,
    adminNote: o.adminNote,
    holdUntil: o.holdUntil,
    refundedAt: o.refundedAt,
    requestId: o.requestId,
    createdAt: o.createdAt,
    // Passes move on the pop-up's own pages, so the API offers them none.
    moves: o.kind === "popup" ? [] : MOVES[summary.standing],
    events: o.events.map((e) => ({ at: e.at, status: e.status, actor: e.actor })),
  };
}

// ---- Reading the body ----

/** @param {Record<string, unknown>} body @param {string} key @param {number} max */
const str = (body, key, max) => {
  const v = body[key];
  return typeof v === "string" ? v.trim().slice(0, max) : "";
};

/** @param {Request} request @returns {Promise<Record<string, unknown> | null>} */
async function bodyOf(request) {
  if (request.method !== "POST") return {};
  // Forms can't send JSON across sites without a preflight, so requiring it closes the CSRF gap sameOrigin leaves.
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return null;
  try {
    const parsed = await request.json();
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? /** @type {Record<string, unknown>} */ (parsed)
      : null;
  } catch {
    return null;
  }
}

// ---- Handlers ----

/** @param {ApiCtx} c */
async function me(c) {
  return json({ email: c.act.actor });
}

/** @param {ApiCtx} c */
async function today(c) {
  const t = await loadToday(c.env.DB, c.act.now);
  return json({
    today: t.today,
    ordersOpen: t.settings.ordersOpen,
    cakeOrders: t.settings.cakeOrders,
    slots: t.settings.slots.map((s) => ({ id: s.id, label: s.label })),
    inbox: t.inbox,
    news: t.news,
    collecting: t.collecting.map(orderSummary),
    bake: t.bake,
    popups: t.popups,
    launch: t.launch,
    nextDay: t.nextDay ?? null,
    newRequests: t.requestCount,
  });
}

const LIST_MAX = 200;
const SEARCH_MAX = 50;

/** Orders by collection day, or a search. @param {ApiCtx} c */
async function list(c) {
  const q = c.url.searchParams;
  const query = (q.get("q") ?? "").trim().slice(0, 100);
  if (query) {
    const found = await searchOrders(c.env.DB, query, SEARCH_MAX);
    return json({ orders: found.map(orderSummary), limit: SEARCH_MAX, offset: 0 });
  }
  const from = q.get("from") ?? undefined;
  const to = q.get("to") ?? undefined;
  if (from !== undefined && !isDate(from)) return invalid("from", "from is a date, like 2026-12-08.");
  if (to !== undefined && !isDate(to)) return invalid("to", "to is a date, like 2026-12-08.");
  const statuses = (q.get("status") ?? "").split(",").filter(Boolean);
  if (!statuses.every(isStatus)) return invalid("status", `status is any of ${Object.keys(STATUSES).join(", ")}.`);
  const limit = Number(q.get("limit") ?? LIST_MAX);
  const offset = Number(q.get("offset") ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > LIST_MAX)
    return invalid("limit", `limit is a whole number from 1 to ${LIST_MAX}.`);
  if (!Number.isInteger(offset) || offset < 0) return invalid("offset", "offset is a whole number from 0.");
  const order = q.get("order") ?? "asc";
  if (order !== "asc" && order !== "desc") return invalid("order", "order is asc or desc.");
  const orders = await listOrders(c.env.DB, {
    from,
    to,
    statuses: statuses.length ? /** @type {Status[]} */ (statuses) : undefined,
    limit,
    offset,
    order,
  });
  return json({ orders: orders.map(orderSummary), limit, offset });
}

/** @param {ApiCtx} c */
async function detail(c) {
  const order = await getOrder(c.env.DB, c.params[0]);
  return order ? json({ order: orderDetail(order) }) : problem(404, "not_found", "Order not found.");
}

/** `from` is required: it is how a stale screen is told rather than obeyed. @param {ApiCtx} c */
async function move(c) {
  const to = str(c.body, "to", 30);
  const from = str(c.body, "from", 30);
  if (!isStanding(to)) return invalid("to", "to is the standing to move to.");
  if (!isStanding(from)) return invalid("from", "from is the standing the order was in when you last saw it.");
  return done(await c.deps.orders.move(c.env, { orderId: c.params[0], to, from }, c.act));
}

/** @param {ApiCtx} c */
async function booking(c) {
  const messages = c.body.messages;
  if (messages !== undefined && !(Array.isArray(messages) && messages.every((m) => typeof m === "string")))
    return invalid("messages", "messages is a list of plaque texts, one per line of the order.");
  const result = await c.deps.orders.changeBooking(
    c.env,
    {
      orderId: c.params[0],
      pickupDate: str(c.body, "pickupDate", 10),
      pickupSlot: str(c.body, "pickupSlot", 20),
      messages: /** @type {string[] | undefined} */ (messages) ?? [],
    },
    c.act,
  );
  return result.ok ? json({ ok: true, changed: result.changed }) : failure(result);
}

/** @param {ApiCtx} c */
async function note(c) {
  if (typeof c.body.note !== "string") return invalid("note", "note is text; send an empty string to clear it.");
  return done(await c.deps.orders.setNote(c.env, { orderId: c.params[0], note: c.body.note }, c.act));
}

/** @param {ApiCtx} c */
async function refund(c) {
  const amountSen = c.body.amountSen;
  if (typeof amountSen !== "number") return invalid("amountSen", "amountSen is the amount to refund in sen.");
  const result = await c.deps.orders.refund(c.env, { orderId: c.params[0], amountSen }, c.act);
  return result.ok ? json({ ok: true, pending: result.pending }) : failure(result);
}

/** @param {ApiCtx} c */
async function keepPayment(c) {
  return done(await c.deps.orders.keepPayment(c.env, { orderId: c.params[0] }, c.act));
}

/** @param {ApiCtx} c */
async function refunded(c) {
  return done(await c.deps.orders.markRefunded(c.env, { orderId: c.params[0] }, c.act));
}

/** @param {ApiCtx} c */
async function reinstate(c) {
  return done(await c.deps.orders.reinstate(c.env, { orderId: c.params[0] }, c.act));
}

/** @param {ApiCtx} c */
async function resend(c) {
  return done(await c.deps.orders.resend(c.env, { orderId: c.params[0], what: str(c.body, "what", 30) }, c.act));
}

/** @param {ApiCtx} c */
async function quote(c) {
  const totalSen = c.body.totalSen;
  if (typeof totalSen !== "number" || !Number.isInteger(totalSen))
    return invalid("totalSen", "totalSen is the price in sen, a whole number.");
  const result = await c.deps.orders.quote(
    c.env,
    {
      requestId: c.params[0],
      totalSen,
      pickupDate: str(c.body, "pickupDate", 10),
      pickupSlot: str(c.body, "pickupSlot", 20),
      description: str(c.body, "description", 200),
    },
    c.act,
  );
  return result.ok ? json({ ok: true, orderId: result.orderId }, { status: 201 }) : failure(result);
}

const ORDER = "(BIC-[A-Z0-9]{6})";
const REQUEST = "([\\w-]{1,40})";

/** @type {ApiRoute[]} */
const ROUTES = [
  { method: "GET", path: /^\/me$/, handle: me },
  { method: "GET", path: /^\/today$/, handle: today },
  { method: "GET", path: /^\/orders$/, handle: list },
  { method: "GET", path: new RegExp(`^/orders/${ORDER}$`), handle: detail },
  { method: "POST", path: new RegExp(`^/orders/${ORDER}/move$`), handle: move },
  { method: "POST", path: new RegExp(`^/orders/${ORDER}/booking$`), handle: booking },
  { method: "POST", path: new RegExp(`^/orders/${ORDER}/note$`), handle: note },
  { method: "POST", path: new RegExp(`^/orders/${ORDER}/refund$`), handle: refund },
  { method: "POST", path: new RegExp(`^/orders/${ORDER}/keep-payment$`), handle: keepPayment },
  { method: "POST", path: new RegExp(`^/orders/${ORDER}/refunded$`), handle: refunded },
  { method: "POST", path: new RegExp(`^/orders/${ORDER}/reinstate$`), handle: reinstate },
  { method: "POST", path: new RegExp(`^/orders/${ORDER}/resend$`), handle: resend },
  { method: "POST", path: new RegExp(`^/requests/${REQUEST}/quote$`), handle: quote },
];

/**
 * @param {Deps} deps
 * @returns {(request: Request, env: Env, ctx: ExecutionContext, url: URL) => Promise<Response | null>}
 */
export function createAdminApi(deps) {
  return async function adminApi(request, env, ctx, url) {
    const full = url.pathname.replace(/\/+$/, "");
    if (full !== PREFIX && !full.startsWith(`${PREFIX}/`)) return null;
    const path = full.slice(PREFIX.length) || "/";
    const method = request.method === "HEAD" ? "GET" : request.method;
    if (method === "POST" && !sameOrigin(request)) return problem(403, "forbidden", "Cross-site requests are refused.");
    const now = new Date();
    const session = await adminSession(request, env, now);
    if (!session.admin) return problem(401, "unauthorized", "Sign in at /admin first.");
    const route = ROUTES.find((r) => r.path.test(path) && r.method === method);
    if (!route) {
      // The guard answers HEAD on any GET route, so Allow says so too.
      const allowed = ROUTES.filter((r) => r.path.test(path)).flatMap((r) =>
        r.method === "GET" ? ["GET", "HEAD"] : [r.method],
      );
      const response = allowed.length
        ? json(
            { error: "Method not allowed.", code: "method" },
            { status: 405, headers: { allow: allowed.join(", ") } },
          )
        : problem(404, "not_found", "No such endpoint.");
      return withRenewal(response, env, session, now);
    }
    const body = await bodyOf(request);
    if (!body) return problem(415, "bad_body", "Send a JSON object with content-type application/json.");
    /** @param {Promise<unknown>} work */
    const waitUntil = (work) => ctx.waitUntil(work);
    const response = await route.handle({
      env,
      url,
      params: path.match(route.path)?.slice(1) ?? [],
      body,
      act: actOf(session.admin, now, waitUntil, deps.wait),
      deps,
    });
    return withRenewal(response, env, session, now);
  };
}
