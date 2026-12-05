// @ts-check
// "My orders": the orders this device has placed or opened, kept in localStorage so there's no account.
// Each entry holds only the order id, its tracker link, the collection date and a one-line summary.

/**
 * @typedef {object} MyOrder
 * @property {string} id  BIC-XXXXXX
 * @property {string} url  /order/BIC-XXXXXX?k=<access key>
 * @property {string} date  Collection day, YYYY-MM-DD.
 * @property {string} summary  "2 × Black Forest, 1 × Pandan Gula Melaka"
 */

const KEY = "bic.orders";
export const ORDERS_MAX = 20;
export const SUMMARY_MAX = 120;
/** Orders collected longer ago than this drop off the list. */
export const KEEP_DAYS = 90;

const ID = /^BIC-[A-Z0-9]{6}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The tracker link for an order id and its key, or null when either looks wrong. @param {string} id @param {string} key */
export function orderLink(id, key) {
  return ID.test(id) && /^[A-Za-z0-9]{8,64}$/.test(key) ? `/order/${id}?k=${key}` : null;
}

/** @param {unknown} raw @returns {MyOrder | null} */
function parseOne(raw) {
  if (raw === null || typeof raw !== "object") return null;
  const o = /** @type {Record<string, unknown>} */ (raw);
  if (typeof o.id !== "string" || typeof o.url !== "string" || typeof o.date !== "string") return null;
  const key = o.url.match(/^\/order\/(BIC-[A-Z0-9]{6})\?k=([^&#]+)$/);
  if (!key || key[1] !== o.id || orderLink(o.id, key[2]) !== o.url || !DATE.test(o.date)) return null;
  const summary = typeof o.summary === "string" ? o.summary.slice(0, SUMMARY_MAX) : "";
  return { id: o.id, url: o.url, date: o.date, summary };
}

/**
 * Well-formed entries only, newest collection day first, without orders collected more than KEEP_DAYS ago.
 * @param {unknown} raw @param {string} today  YYYY-MM-DD
 * @returns {MyOrder[]}
 */
export function parseOrders(raw, today) {
  if (!Array.isArray(raw)) return [];
  const cutoff = addDays(today, -KEEP_DAYS);
  /** @type {MyOrder[]} */
  let list = [];
  for (const item of raw) {
    const order = parseOne(item);
    if (order && order.date >= cutoff) list = remember(list, order);
  }
  return list;
}

/**
 * Add or refresh an order. Newest collection day first, at most ORDERS_MAX.
 * @param {MyOrder[]} list @param {MyOrder} order
 */
export function remember(list, order) {
  const rest = list.filter((o) => o.id !== order.id);
  return [...rest, order].sort((a, b) => b.date.localeCompare(a.date)).slice(0, ORDERS_MAX);
}

/** @param {string} date YYYY-MM-DD @param {number} days */
function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today in Kuala Lumpur, where every collection day is. @param {Date} [now] */
export const todayInKL = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur" }).format(now);

/** "2 × Black Forest, 1 × Pandan", cut to SUMMARY_MAX. @param {{ qty: number, name: string }[]} lines */
export function summarise(lines) {
  const text = lines.map((l) => `${l.qty} × ${l.name}`).join(", ");
  return text.length > SUMMARY_MAX ? `${text.slice(0, SUMMARY_MAX - 1)}…` : text;
}

/** @param {Storage | undefined} storage */
export function loadOrders(storage) {
  try {
    return parseOrders(JSON.parse(storage?.getItem(KEY) ?? "[]"), todayInKL());
  } catch {
    return [];
  }
}

/** Remember an order on this device. Never throws: storage can be full or blocked. @param {Storage | undefined} storage @param {MyOrder} order */
export function saveOrder(storage, order) {
  const valid = parseOne(order);
  if (!valid) return;
  try {
    storage?.setItem(KEY, JSON.stringify(remember(loadOrders(storage), valid)));
  } catch {}
}

/** "Forget this device". @param {Storage | undefined} storage */
export function forgetOrders(storage) {
  try {
    storage?.removeItem(KEY);
  } catch {}
}
