// @ts-check
// The customer's box: pure functions over its lines, plus localStorage that never throws.
// The server re-prices every line at checkout, so prices here are display copies only.

// Mirrors of worker/domain/catalog.js and priceCart's limits. tests/shop.test.js fails if they drift.
export const QTY_MAX = 5;
export const MESSAGE_MAX = 32;
export const LINES_MAX = 10;
/** The most cakes one customer can order for one day. */
export const DAY_MAX = 5;

/**
 * @typedef {object} BoxLine
 * @property {string} slug
 * @property {string} size
 * @property {number} qty
 * @property {string} message  Empty means no plaque.
 * @property {string} name
 * @property {string} sizeLabel
 * @property {number} unitPriceSen  Cake plus plaque.
 * @property {string} image  Asset stem.
 */

/** Mirror of worker/domain/money.js `rm`. @param {number} sen */
export function rm(sen) {
  const whole = sen % 100 === 0;
  return `RM${(sen / 100).toLocaleString("en-MY", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** Same cake, size and message is one line. @param {Pick<BoxLine, "slug" | "size" | "message">} line */
export const lineKey = (line) => `${line.slug}|${line.size}|${line.message}`;

/** @param {string} message */
export const cleanMessage = (message) => message.trim().replace(/\s+/g, " ").slice(0, MESSAGE_MAX);

/** @param {number} qty */
const clampQty = (qty) => Math.min(QTY_MAX, Math.max(1, Math.round(qty)));

/**
 * @param {BoxLine[]} lines
 * @param {BoxLine} line
 * @returns {{ ok: true, lines: BoxLine[] } | { ok: false, error: string }}
 */
export function addLine(lines, line) {
  const added = { ...line, message: cleanMessage(line.message), qty: clampQty(line.qty) };
  const key = lineKey(added);
  const existing = lines.find((l) => lineKey(l) === key);
  if (existing) {
    if (existing.qty + added.qty > QTY_MAX)
      return {
        ok: false,
        error: `You can order up to ${QTY_MAX} of the same cake, and your box already has ${existing.qty}.`,
      };
    return { ok: true, lines: lines.map((l) => (l === existing ? { ...l, qty: l.qty + added.qty } : l)) };
  }
  if (lines.length >= LINES_MAX) {
    return { ok: false, error: "Your box is full. Send us a custom request for bigger orders." };
  }
  return { ok: true, lines: [...lines, added] };
}

/** @param {BoxLine[]} lines @param {string} key @param {number} qty */
export const setQty = (lines, key, qty) => lines.map((l) => (lineKey(l) === key ? { ...l, qty: clampQty(qty) } : l));

/** @param {BoxLine[]} lines @param {string} key */
export const removeLine = (lines, key) => lines.filter((l) => lineKey(l) !== key);

/**
 * The box at the prices the shop charges now, as POST /api/orders sends them back when they differ.
 * @param {BoxLine[]} lines @param {Pick<BoxLine, "slug" | "size" | "message" | "unitPriceSen">[]} prices
 */
export function reprice(lines, prices) {
  const now = new Map(prices.map((p) => [lineKey(p), p.unitPriceSen]));
  return lines.map((l) => ({ ...l, unitPriceSen: now.get(lineKey(l)) ?? l.unitPriceSen }));
}

/** @param {BoxLine[]} lines */
export const boxTotals = (lines) => ({
  cakes: lines.reduce((n, l) => n + l.qty, 0),
  subtotalSen: lines.reduce((n, l) => n + l.qty * l.unitPriceSen, 0),
});

/** What POST /api/orders takes. @param {BoxLine[]} lines */
export const toCartLines = (lines) => lines.map(({ slug, size, qty, message }) => ({ slug, size, qty, message }));

/**
 * Keep only well-formed lines from whatever was stored.
 * @param {unknown} raw
 * @returns {BoxLine[]}
 */
export function parseBox(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {BoxLine[]} */
  let lines = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object") continue;
    const l = /** @type {Record<string, unknown>} */ (item);
    const str = (/** @type {unknown} */ v) => (typeof v === "string" ? v : "");
    const num = (/** @type {unknown} */ v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    if (!str(l.slug) || !str(l.size) || num(l.qty) < 1) continue;
    const result = addLine(lines, {
      slug: str(l.slug),
      size: str(l.size),
      qty: num(l.qty),
      message: str(l.message),
      name: str(l.name),
      sizeLabel: str(l.sizeLabel),
      unitPriceSen: Math.max(0, Math.round(num(l.unitPriceSen))),
      image: str(l.image),
    });
    if (result.ok) lines = result.lines;
  }
  return lines;
}

const BOX_KEY = "bic.box";
const PLACED_KEY = "bic.placed";

/** Storage access throws in some private modes, so even reaching for it is guarded. @returns {Storage | undefined} */
export function browserStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** @param {Storage | undefined} storage @param {string} key */
export function read(storage, key) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** @param {Storage | undefined} storage @param {string} key @param {string | null} value */
export function write(storage, key, value) {
  try {
    if (value === null) storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch {}
}

/** @param {Storage | undefined} storage */
export function loadBox(storage) {
  try {
    return parseBox(JSON.parse(read(storage, BOX_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

/** @param {Storage | undefined} storage @param {BoxLine[]} lines */
export const saveBox = (storage, lines) => write(storage, BOX_KEY, lines.length ? JSON.stringify(lines) : null);

/** Remember which order this box became, so its paid order page can empty it. @param {Storage | undefined} storage @param {string} orderId */
export const markPlaced = (storage, orderId) => write(storage, PLACED_KEY, orderId);

/** The order this box last became, or null once that one is paid. @param {Storage | undefined} storage */
export const placedOrder = (storage) => read(storage, PLACED_KEY);

/** Empty the box once the order it became is paid. Returns whether it did. @param {Storage | undefined} storage @param {string} orderId */
export function clearIfPlaced(storage, orderId) {
  if (read(storage, PLACED_KEY) !== orderId) return false;
  write(storage, PLACED_KEY, null);
  write(storage, BOX_KEY, null);
  return true;
}
