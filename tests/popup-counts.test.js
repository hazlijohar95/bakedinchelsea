import assert from "node:assert/strict";
import { test } from "node:test";
import { countsFor } from "../site/js/shop/popup-counts.js";

/** @param {Partial<Parameters<typeof countsFor>[0]>} [over] */
const live = (over = {}) => ({
  phase: "open",
  selling: true,
  flavours: [
    { slug: "mango", left: 0, forOthers: 0, atTable: 3 },
    { slug: "black-forest", left: 2, forOthers: 0, atTable: 5 },
  ],
  windows: [
    { id: "0", left: 0 },
    { id: "20", left: 0 },
  ],
  ...over,
});
/** @param {ReturnType<typeof countsFor>} counts */
const left = (counts) => counts.flavours.map((f) => f.left);

test("a buyer back from the payment page can still choose what their own checkout holds", () => {
  const mine = { lines: [{ slug: "mango", qty: 1 }], windowId: "20" };
  const back = countsFor(live(), { offList: false, mine });
  assert.deepEqual(left(back), [1, 2]);
  assert.deepEqual(back.windows, [
    { id: "0", left: 0 },
    { id: "20", left: 1 },
  ]);
  assert.equal(back.timesFull, false, "their own time is still theirs");

  const other = countsFor(live(), { offList: false, mine: null });
  assert.deepEqual(left(other), [0, 2]);
  assert.equal(other.timesFull, true);

  const soldOut = countsFor(live({ phase: "sold_out", selling: false }), { offList: false, mine });
  assert.deepEqual(left(soldOut), [0, 2], "nothing can be chosen, so nothing is given back");
});

test("slices kept for the priority list are said to be kept, not sold out", () => {
  const counts = countsFor(live({ phase: "early" }), { offList: true, mine: null });
  assert.deepEqual(counts.flavours, [
    { slug: "mango", left: 0, kept: false },
    { slug: "black-forest", left: 0, kept: true },
  ]);
});

test("once pre-orders have closed, the counts are the table's", () => {
  for (const phase of ["closed", "live"]) {
    const counts = countsFor(live({ phase, selling: false }), { offList: false, mine: null });
    assert.deepEqual(left(counts), [3, 5]);
    assert.equal(counts.timesFull, false, "nobody is choosing a time any more");
  }
  assert.equal(countsFor(live({ windows: [] }), { offList: false, mine: null }).timesFull, false);
});
