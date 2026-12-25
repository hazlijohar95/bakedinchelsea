// Saving as she types (app/lib/autosave.js) and the live previews (app/lib/preview.js), without a browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Autosaver, PAUSE_MS, RETRY_MS } from "../app/lib/autosave.js";
import { cakePreview, popupPreview, previewShell } from "../app/lib/preview.js";
import { loadCake, loadNewCake } from "../worker/admin/menu.js";
import { loadNewPopup } from "../worker/popups/admin.js";
import { adminHarness } from "./support/admin.js";

/** A saver over a server that answers when told to. @param {import("node:test").TestContext} t */
function setup(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const now = { text: "" };
  /** @type {{ text: string, ok: () => Promise<void>, refuse: () => Promise<void>, drop: () => Promise<void> }[]} */
  const calls = [];
  /** @type {string[]} */
  const states = [];
  /** @type {string[]} */
  const stored = [];
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const saver = new Autosaver({
    save: () =>
      new Promise((resolve, reject) => {
        const text = now.text;
        const then = (/** @type {() => void} */ answer) => async () => {
          answer();
          await settle();
        };
        calls.push({
          text,
          ok: then(() => resolve({ ok: true, value: text })),
          refuse: then(() => resolve({ ok: false, error: "No.", field: "title" })),
          drop: then(() => reject(new TypeError("fetch failed"))),
        });
      }),
    onSaved: (value) => stored.push(value),
    onState: (s) => states.push(s.is),
  });
  const type = (/** @type {string} */ text) => {
    now.text = text;
    saver.touch();
  };
  return { saver, calls, states, stored, type, settle, tick: (/** @type {number} */ ms) => t.mock.timers.tick(ms) };
}

test("a burst of typing is one save, after a pause", async (t) => {
  const s = setup(t);
  for (const text of ["S", "Sl", "Sli"]) {
    s.type(text);
    s.tick(PAUSE_MS - 100);
  }
  assert.equal(s.calls.length, 0);
  s.tick(100);
  assert.deepEqual(
    s.calls.map((c) => c.text),
    ["Sli"],
  );
  await s.calls[0].ok();
  assert.equal(s.states.at(-1), "saved");
  assert.equal(s.saver.done, true);
});

test("typing while a save is away sends another after it, never two at once", async (t) => {
  const s = setup(t);
  s.type("one");
  s.tick(PAUSE_MS);
  s.type("two");
  s.tick(PAUSE_MS * 3);
  assert.equal(s.calls.length, 1, "the first hasn't answered");
  await s.calls[0].ok();
  assert.equal(s.states.at(-1), "waiting", "not said to be saved: the second isn't");
  assert.equal(s.saver.done, false);
  s.tick(PAUSE_MS);
  assert.equal(s.calls[1].text, "two");
  await s.calls[1].ok();
  assert.deepEqual(s.stored, ["one", "two"]);
  assert.equal(s.saver.done, true);
});

test("held off for a save that is then refused, it carries on", async (t) => {
  const s = setup(t);
  s.type("one");
  await s.saver.settle();
  s.tick(PAUSE_MS * 3);
  assert.equal(s.calls.length, 0, "held off");
  s.saver.resume();
  s.tick(PAUSE_MS);
  assert.equal(s.calls.length, 1);
  await s.calls[0].ok();
  s.saver.resume();
  s.tick(PAUSE_MS * 3);
  assert.equal(s.calls.length, 1, "nothing left to save");
});

test("a lost connection is tried again by itself, further and further apart", async (t) => {
  const s = setup(t);
  s.type("one");
  s.tick(PAUSE_MS);
  for (const [i, wait] of [...RETRY_MS, RETRY_MS[RETRY_MS.length - 1]].entries()) {
    await s.calls[i].drop();
    assert.equal(s.states.at(-1), "offline");
    s.tick(wait - 1);
    assert.equal(s.calls.length, i + 1);
    s.tick(1);
    assert.equal(s.calls.length, i + 2);
  }
  await s.calls[s.calls.length - 1].ok();
  assert.equal(s.states.at(-1), "saved");
});

test("a refusal waits for her to change something", async (t) => {
  const s = setup(t);
  s.type("");
  s.tick(PAUSE_MS);
  await s.calls[0].refuse();
  assert.equal(s.states.at(-1), "refused");
  s.tick(60_000);
  assert.equal(s.calls.length, 1);
  s.type("Title");
  s.tick(PAUSE_MS);
  await s.calls[1].ok();
  assert.equal(s.saver.done, true);
});

test("leaving saves at once and says whether it could", async (t) => {
  const s = setup(t);
  assert.equal(await s.saver.flush(), true, "nothing typed");
  s.type("one");
  const left = s.saver.flush();
  assert.equal(s.calls.length, 1, "without the pause");
  await s.calls[0].ok();
  assert.equal(await left, true);
  s.type("two");
  const refused = s.saver.flush();
  await s.settle();
  await s.calls[1].refuse();
  assert.equal(await refused, false);
  s.type("three");
  s.saver.stop();
  s.tick(PAUSE_MS);
  assert.equal(s.calls.length, 2, "nothing goes once the editor is gone");
});

const NOW = new Date("2026-12-01T04:00:00.000Z");

test("a pop-up's preview draws from the first keystroke, naming what's missing", async () => {
  const { draft } = await loadNewPopup(adminHarness().ctx());
  const state = { usage: null, publishedAt: null, now: NOW };
  const empty = popupPreview(draft, state);
  assert.deepEqual(empty.missing, ["title", "venue", "area", "date and times"]);
  assert.match(empty.body, /Your pop-up/);
  const typed = {
    ...draft,
    title: "Slice <night>",
    venue: "Here",
    area: "There",
    date: "2026-12-12",
    start: "15:00",
    end: "18:00",
    flavours: [
      { slug: "", name: "Pandan", stock: "lots" },
      { slug: "", name: "Mango", stock: "8" },
    ],
  };
  const half = popupPreview(typed, state);
  assert.deepEqual(half.missing, ["Pandan's slices"]);
  assert.match(half.body, /Slice &lt;night&gt;/, "escaped as the page escapes it");
  assert.match(half.body, /Mango/);
  assert.doesNotMatch(half.body, /Pandan/);
  const whole = popupPreview({ ...typed, flavours: [typed.flavours[1]] }, state);
  assert.deepEqual(whole.missing, []);
  assert.match(whole.body, /12/);
});

test("a cake's preview is its page, whatever is filled in", async () => {
  const h = adminHarness();
  const cake = await loadCake(h.ctx(), "black-forest");
  assert.ok(cake);
  const whole = cakePreview(cake.draft, cake.settings);
  assert.deepEqual(
    whole.missing.filter((m) => ["name", "price", "photo", "collection"].includes(m)),
    [],
  );
  assert.match(whole.body, /Black Forest/);
  const bad = cakePreview({ ...cake.draft, prices: { "8in": "lots", "9in": "lots" } }, cake.settings);
  assert.ok(bad.missing.includes("price"));
  assert.match(bad.body, /Black Forest/);
  const blank = await loadNewCake(h.ctx());
  assert.ok(cakePreview(blank.draft, blank.settings).body);
  assert.doesNotMatch(previewShell("popups.css"), /<script/, "nothing runs in it");
});
