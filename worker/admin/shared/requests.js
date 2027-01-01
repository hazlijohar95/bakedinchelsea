// @ts-check
// Custom requests in words: where each stands, and the quote as typed.

/** @typedef {{ amount: string, pickupDate: string, pickupSlot: string, description: string }} QuoteDraft */

/**
 * Where a request stands, from its own status and its latest quote's order. Only "new", "quoted" and "declined" are
 * stored; whether a quote was paid or lapsed comes from the order.
 * @typedef {"to_quote" | "waiting" | "paid" | "lapsed" | "declined" | "cancelled"} QuoteState
 */

/** @type {Record<QuoteState, { label: string, tone: string, canQuote: boolean, canDecline: boolean }>} */
export const QUOTE_STATE = {
  to_quote: { label: "Awaiting quote", tone: "go", canQuote: true, canDecline: true },
  waiting: { label: "Awaiting payment", tone: "wait", canQuote: false, canDecline: false },
  paid: { label: "Paid", tone: "done", canQuote: false, canDecline: false },
  lapsed: { label: "Quote expired", tone: "off", canQuote: true, canDecline: true },
  declined: { label: "Declined", tone: "off", canQuote: true, canDecline: false },
  cancelled: { label: "Order cancelled", tone: "off", canQuote: false, canDecline: false },
};

/** @param {{ get: (key: string) => unknown }} source @returns {QuoteDraft} */
export const quoteDraftFromForm = (source) => {
  const get = (/** @type {string} */ key, /** @type {number} */ max) => {
    const v = source.get(key);
    return typeof v === "string" ? v.trim().slice(0, max) : "";
  };
  return {
    amount: get("amount", 20),
    pickupDate: get("pickupDate", 10),
    pickupSlot: get("pickupSlot", 20),
    description: get("description", 200),
  };
};

/**
 * What her yes to a quote covers: the price, day and time as typed. Changing one asks again.
 * @param {{ get: (key: string) => unknown }} source
 */
export const quoteKey = (source) => {
  const d = quoteDraftFromForm(source);
  return `${d.amount} ${d.pickupDate} ${d.pickupSlot}`;
};
