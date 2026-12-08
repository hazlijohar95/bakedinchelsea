import assert from "node:assert/strict";
import { test } from "node:test";
import { cancelPurchase } from "../worker/chip.js";

console.log = () => {};

test("a CHIP cancel that can't reach CHIP is logged, not thrown, since the order is already cancelled", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("network down");
  });
  await assert.doesNotReject(cancelPurchase({ DEV: "0", CHIP_SECRET_KEY: "test_key" }, "purchase-1"));
  assert.equal(globalThis.fetch.mock.callCount(), 1, "it did try CHIP");
});
