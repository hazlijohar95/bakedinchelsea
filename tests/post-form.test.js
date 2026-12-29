// The forms a script sends (site/js/shop/post-form.js): they wait for the bot check, keep what was typed when something
// is wrong, and can be sent again.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { onSend } from "../site/js/shop/post-form.js";

const NAMES = ["fetch", "FormData", "location", "addEventListener"];
const before = NAMES.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
afterEach(() => {
  NAMES.forEach((name, i) => {
    if (before[i]) Object.defineProperty(globalThis, name, before[i]);
    else Reflect.deleteProperty(globalThis, name);
  });
});

/** A form with a button and a check that answers `token()`, and what became of it. */
function setup(token = () => "good") {
  const button = { disabled: false, textContent: "Email me a code" };
  let submit;
  const form = {
    action: "/account/sign-in",
    addEventListener: (_type, run) => {
      submit = run;
    },
    querySelector: (q) =>
      q.startsWith("button") ? button : q === ".cf-turnstile" ? { offsetHeight: 0 } : { value: token() },
  };
  const shown = [];
  const went = [];
  set("FormData", class {});
  set("location", { assign: (url) => went.push(url) });
  set("addEventListener", () => {});
  onSend(form, (problem) => shown.push(problem.error));
  return { button, shown, went, send: () => submit({ preventDefault() {} }) };
}

test("it waits for the check, sends once however often it's pressed, then goes where it's told", async () => {
  let token = "";
  let sent = 0;
  set("fetch", async () => {
    assert.equal(token, "good", "not before the check has answered");
    sent++;
    return Response.json({ ok: true, url: "/account" });
  });
  const f = setup(() => token);
  const first = f.send();
  assert.deepEqual([f.button.disabled, f.button.textContent], [true, "Sending…"]);
  await f.send();
  token = "good";
  await first;
  assert.deepEqual([sent, f.went], [1, ["/account"]]);
});

test("a refusal, an answer that isn't ours and no connection are each said, and it can be sent again", async () => {
  const f = setup();
  set("fetch", async () => Response.json({ error: "Enter your email." }, { status: 400 }));
  await f.send();
  set("fetch", async () => new Response("<h1>Bad gateway</h1>", { status: 502 }));
  await f.send();
  set("fetch", async () => {
    throw new TypeError("offline");
  });
  await f.send();
  assert.deepEqual(f.shown.filter(Boolean), [
    "Enter your email.",
    "Something went wrong. Please try again.",
    "We couldn’t reach the site. Check your connection and try again.",
  ]);
  assert.deepEqual([f.button.disabled, f.button.textContent, f.went], [false, "Email me a code", []]);
});
