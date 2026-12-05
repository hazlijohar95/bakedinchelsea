// Door mode's search, without a browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findGuests } from "../site/js/admin/door-view.js";

const guest = (/** @type {string} */ id, /** @type {string} */ name, /** @type {string} */ phone) =>
  /** @type {import("../site/js/admin/door-view.js").Guest} */ (/** @type {unknown} */ ({ id, name, phone }));

test("typing the start of a pass code finds it, with or without BIC and its dash", () => {
  const guests = [guest("BIC-P01TST", "Aisha Rahman", "+60123456701"), guest("BIC-Q22ABC", "Wei Ming", "+60123456705")];
  const ids = (/** @type {string} */ q) => findGuests(q, guests).map((g) => g.id);
  assert.deepEqual(ids("BIC"), ["BIC-P01TST", "BIC-Q22ABC"]);
  assert.deepEqual(ids("bic-p"), ["BIC-P01TST"]);
  assert.deepEqual(ids("BICQ2"), ["BIC-Q22ABC"]);
  assert.deepEqual(ids("p01"), ["BIC-P01TST"]);
  assert.deepEqual(ids("aisha"), ["BIC-P01TST"]);
  assert.deepEqual(ids("6705"), ["BIC-Q22ABC"]);
});
