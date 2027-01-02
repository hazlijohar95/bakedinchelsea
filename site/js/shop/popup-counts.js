// @ts-check
// What a pop-up's counts come to for the buyer looking at them. popup.js draws them.

/**
 * @typedef {object} Live  GET /api/popups/:id, the parts the page reads.
 * @property {string} phase
 * @property {string} listPhase  The phase for someone Marina has let in already.
 * @property {boolean} selling
 * @property {{ slug: string, left: number, forOthers: number, forAll: number, atTable: number }[]} flavours
 * @property {{ id: string, left: number }[]} windows
 * @property {number} atTable
 * @property {{ phase: string } | null} waitlist
 *
 * @typedef {"left" | "forOthers" | "forAll"} Share  Which slices a buyer may choose from, by how they came: any, all but
 *   those kept for the priority list, or those opened to the whole waitlist at once.
 *
 * @typedef {{ lines: { slug: string, qty: number }[], windowId: string }} Held  What an unpaid checkout holds.
 */

/**
 * A pop-up as someone Marina has let in already sees it: told on the priority list, or invited from the waitlist to
 * order now. The page they get is drawn for the same phase (forList in worker/popups/live.js), so the two agree and it
 * doesn't reload for nothing.
 * @template {{ phase: string, listPhase: string }} T @param {T} live
 */
export const forList = (live) => ({
  ...live,
  phase: live.listPhase,
  selling: live.listPhase === "early" || live.listPhase === "open",
});

/**
 * What this buyer could take now. Their own unpaid checkout (`mine`) counts as theirs to choose again, because a new
 * one replaces it. Once pre-orders have closed, the counts are of the slices at the table. `kept`: there are slices
 * left, but not of this buyer's `share`.
 * @param {Pick<Live, "phase" | "selling" | "flavours" | "windows">} live @param {{ share: Share, mine: Held | null }} buyer
 */
export function countsFor(live, { share, mine }) {
  const own = live.selling ? mine : null;
  const table = live.phase === "closed" || live.phase === "live";
  const flavours = live.flavours.map((f) => {
    if (table) return { slug: f.slug, left: f.atTable, kept: false };
    const left = f[share] + (own?.lines.find((l) => l.slug === f.slug)?.qty ?? 0);
    return { slug: f.slug, left, kept: f.left > 0 && left === 0 };
  });
  const windows = live.windows.map((w) => ({ id: w.id, left: w.left + (own?.windowId === w.id ? 1 : 0) }));
  return { flavours, windows, timesFull: live.selling && windows.length > 0 && windows.every((w) => w.left === 0) };
}
