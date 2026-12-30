// Errors in the admin's browser: what is reported (app/lib/crash.js), and what the Worker makes of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { crashOf, framesOf } from "../app/lib/crash.js";
import { crashRoutes } from "../worker/admin/crash.js";
import { adminHarness, form } from "./support/admin.js";

const page = { origin: "https://bakedinchelsea.com", pathname: "/admin/customers/BIC-ABC234" };
const CHROME = `TypeError: Cannot read "Aisyah Rahman"
aisyah@example.com
    at Row (https://bakedinchelsea.com/admin-assets/index-a1.js:12:345)
    at https://bakedinchelsea.com/admin/customers?q=Aisyah:1:20`;
const SAFARI = `Row@https://bakedinchelsea.com/admin-assets/index-a1.js:12:345
@https://bakedinchelsea.com/admin-assets/index-a1.js:9:1`;

/** @param {string} stack @param {string} [message] @param {string} [name] */
function thrown(stack, message = "x", name = "TypeError") {
  const error = new Error(message);
  error.name = name;
  error.stack = stack;
  return error;
}

test("a crash is its name, its page and where in our code, from Chrome and from an iPhone", () => {
  const chrome = crashOf(thrown(CHROME), page);
  assert.deepEqual(chrome, {
    path: "/admin/customers/BIC-ABC234",
    error: "TypeError",
    where:
      "at Row (https://bakedinchelsea.com/admin-assets/index-a1.js:12:345) | at https://bakedinchelsea.com/admin/customers:1:20",
  });
  assert.doesNotMatch(JSON.stringify(chrome), /Aisyah|aisyah/, "neither the message nor a search goes");
  assert.equal(framesOf(SAFARI).length, 2);
  assert.ok(crashOf(thrown(SAFARI), page));
});

test("what isn't a crash of ours isn't reported", () => {
  for (const message of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])
    assert.equal(crashOf(thrown(CHROME, message), page), null, message);
  assert.equal(crashOf(thrown(CHROME, "stopped", "AbortError"), page), null);
  assert.equal(crashOf(thrown(CHROME, "Minified React error #418; visit https://react.dev/errors/418"), page), null);
  assert.equal(crashOf(thrown("TypeError: x\n    at f (chrome-extension://abc/content.js:1:2)"), page), null);
  assert.equal(crashOf("a string", page), null);
  assert.equal(crashOf(undefined, page), null);
});

test("the Worker logs a crash without anything personal, and alerts Marina once an hour", async () => {
  const h = adminHarness();
  /** @type {string[]} */
  const lines = [];
  const log = console.log;
  console.log = (line) => void lines.push(String(line));
  try {
    const [{ handle, method }] = crashRoutes;
    assert.equal(method, "POST");
    const now = new Date("2026-12-30T10:05:00Z");
    const post = async (/** @type {Record<string, string>} */ fields) => {
      const c = {
        ...h.ctx(now),
        url: new URL("https://bakedinchelsea.com/admin/crash"),
        params: [],
        form: form(fields),
      };
      const { status } = await handle(c);
      await h.settled();
      return status;
    };
    const where = framesOf(CHROME).join(" | ");
    assert.equal(await post({ path: "/admin/popups/popup-02/door", error: "TypeError", where }), 204);
    assert.equal(await post({ path: "/admin/popups/popup-02", error: "RangeError", where }), 204);
    await post({ path: "/admin/x?q=Aisyah", error: "Aisyah said", where: "Aisyah Rahman | aisyah@example.com" });
    const events = lines.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
    assert.deepEqual(events[0], {
      event: "browser_error",
      path: "/admin/popups/popup-02/door",
      error: "TypeError",
      where,
    });
    assert.deepEqual(events[2], { event: "browser_error", path: "/admin", error: "Error", where: "" });
    const alerts = lines.filter((l) => l.includes("[telegram]"));
    assert.equal(alerts.length, 2, "one for pop-ups, one for the rest");
    assert.match(alerts[0], /\/admin\/popups$/m);
  } finally {
    console.log = log;
  }
});
