import assert from "node:assert/strict";
import { test } from "node:test";
import { botCheck, newBotCheck } from "../site/js/shop/bot-check.js";
import { html } from "../worker/http.js";
import { botCheckWidget, shell } from "../worker/shop/layout.js";

/** A form whose check answers `token()`. @param {(() => string) | null} token @param {object} [box] */
const form = (token, box = { offsetHeight: 0 }) => ({
  querySelector: (/** @type {string} */ q) => (token ? (q === ".cf-turnstile" ? box : { value: token() }) : null),
});

test("a form without the check is sent at once, with nothing added", async () => {
  assert.deepEqual(await botCheck(form(null)), {});
});

test("a form sent early waits for the check to finish", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let token = "";
  const sent = botCheck(form(() => token));
  t.mock.timers.tick(150);
  await Promise.resolve();
  token = "good";
  t.mock.timers.tick(150);
  assert.deepEqual(await sent, { "cf-turnstile-response": "good" });
});

test("a check that never finishes doesn't hold the form for ever", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const sent = botCheck(form(() => ""));
  for (let i = 0; i < 60; i++) {
    t.mock.timers.tick(150);
    await Promise.resolve();
  }
  assert.deepEqual(await sent, { "cf-turnstile-response": "" });
});

test("a box that needs ticking is brought into view once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const scrollIntoView = t.mock.fn();
  let token = "";
  const sent = botCheck(form(() => token, { offsetHeight: 65, scrollIntoView }));
  t.mock.timers.tick(150);
  await Promise.resolve();
  token = "ticked";
  t.mock.timers.tick(150);
  assert.deepEqual(await sent, { "cf-turnstile-response": "ticked" });
  assert.equal(scrollIntoView.mock.callCount(), 1);
});

test("asking for a new check is safe before Cloudflare's script has loaded", () => {
  assert.doesNotThrow(newBotCheck);
});

test("the check is on the page only when it has a site key", () => {
  assert.equal(botCheckWidget(""), "");
  assert.match(
    String(botCheckWidget("key", { quiet: true })),
    /data-sitekey="key".*data-appearance="interaction-only"/,
  );
  assert.doesNotMatch(String(botCheckWidget("key")), /data-appearance/);
});

test("Cloudflare's script comes after the page's own, which may move the form, and only where there's a check", () => {
  const url = new URL("https://bakedinchelsea.com/waitlist");
  const page = (/** @type {string} */ key) =>
    shell({ title: "T", description: "D", url, script: "waitlist.js", body: html`<form>${botCheckWidget(key)}</form>` })
      .value;
  const scripts = [...page("key").matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)];
  assert.match(scripts.at(-1)?.[0] ?? "", /turnstile.* defer>/);
  assert.equal(scripts.at(-2)?.[1], "/js/shop/waitlist.js");
  assert.doesNotMatch(page(""), /turnstile/);
});
