// @ts-check
// Marina's morning digest as data: what to bake, what to pipe, and who is coming when.

import { slotText } from "../domain/settings.js";

/** @typedef {Omit<import("../db/orders.js").Order, "events">} Order */
/** @typedef {import("../domain/settings.js").Settings} Settings */

/**
 * @typedef {{ cake: string, qty: number }} BakeLine
 * @typedef {{ message: string, cake: string, qty: number, orderId: string, slot: string }} Plaque
 * @typedef {{ label: string, orders: number, cakes: number }} SlotCount
 * @typedef {{ orderId: string, name: string, note: string }} Note
 * @typedef {object} DigestDay
 * @property {string} date
 * @property {number} cakes
 * @property {number} orders
 * @property {BakeLine[]} bake  One line per product and size, summed across orders.
 * @property {Plaque[]} plaques
 * @property {SlotCount[]} slots  Every slot in settings order, empty ones included, then any retired slot still booked.
 * @property {Note[]} notes
 */

/** @param {import("../domain/order.js").OrderLine} line */
export const cakeName = (line) => (line.size === "custom" ? line.name : `${line.name} ${line.sizeLabel}`);

/**
 * @param {Order[]} orders  Confirmed orders collected on any of `dates`.
 * @param {Settings} settings
 * @param {string[]} dates
 * @returns {DigestDay[]}
 */
export function buildDigest(orders, settings, dates) {
  return dates.map((date) => {
    const day = orders.filter((o) => o.pickupDate === date);
    /** @type {Map<string, BakeLine>} */
    const bake = new Map();
    /** @type {Map<string, SlotCount>} */
    const slots = new Map(settings.slots.map((s) => [s.id, { label: s.label, orders: 0, cakes: 0 }]));
    /** @type {Plaque[]} */
    const plaques = [];
    for (const order of day) {
      const slot = slots.get(order.pickupSlot) ?? { label: slotText(settings, order), orders: 0, cakes: 0 };
      slot.orders += 1;
      slot.cakes += order.cakes;
      slots.set(order.pickupSlot, slot);
      for (const line of order.items) {
        const key = `${line.slug}\n${line.size}\n${line.size === "custom" ? line.name : ""}`;
        const sum = bake.get(key) ?? { cake: cakeName(line), qty: 0 };
        sum.qty += line.qty;
        bake.set(key, sum);
        if (line.message) {
          plaques.push({
            message: line.message,
            cake: cakeName(line),
            qty: line.qty,
            orderId: order.id,
            slot: slot.label,
          });
        }
      }
    }
    return {
      date,
      cakes: day.reduce((n, o) => n + o.cakes, 0),
      orders: day.length,
      bake: [...bake.values()].sort((a, b) => a.cake.localeCompare(b.cake)),
      plaques,
      slots: [...slots.values()],
      notes: day.filter((o) => o.note).map((o) => ({ orderId: o.id, name: o.name, note: o.note })),
    };
  });
}
