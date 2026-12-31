import assert from "node:assert/strict";
import { test } from "node:test";
import { cancelPurchase, createPurchase, purchaseStatus, refundPurchase } from "../worker/chip.js";

console.log = () => {};

test("a CHIP cancel that can't reach CHIP is logged, not thrown, since the order is already cancelled", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("network down");
  });
  await assert.doesNotReject(cancelPurchase({ DEV: "0", CHIP_SECRET_KEY: "test_key" }, "purchase-1"));
  assert.equal(globalThis.fetch.mock.callCount(), 1, "it did try CHIP");
});

test("every call to CHIP gives up when it doesn't answer", async (t) => {
  /** @type {(AbortSignal | null | undefined)[]} */
  const signals = [];
  t.mock.method(globalThis, "fetch", async (/** @type {string} */ _url, /** @type {RequestInit} */ init) => {
    signals.push(init.signal);
    return Response.json({ id: "purchase-1", checkout_url: "https://gate.chip-in.asia/p/1/", status: "paid" });
  });
  const env = { DEV: "0", CHIP_SECRET_KEY: "test_key", CHIP_BRAND_ID: "brand", SITE_URL: "https://bakedinchelsea.com" };
  await createPurchase(env, {
    orderId: "BIC-ABC234",
    accessKey: "k",
    customer: { name: "Aisha", email: "aisha@example.com", phone: "+60123456789" },
    products: [{ name: "Black Forest", priceSen: 25800, qty: 1 }],
    due: new Date(),
  });
  await purchaseStatus(env, "purchase-1");
  await refundPurchase(env, "purchase-1", 100);
  await cancelPurchase(env, "purchase-1");
  assert.equal(signals.length, 4);
  assert.ok(signals.every((signal) => signal instanceof AbortSignal));
});
