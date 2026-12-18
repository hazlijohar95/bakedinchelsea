// The pop-up editor's live summaries: what Marina is told while she types, worked out without a page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { summarise } from "../site/js/admin/popup-form.js";

const NOW = new Date("2027-01-01T00:00:00+08:00");

/** @param {Partial<import("../site/js/admin/popup-form.js").Values>} [over] */
const values = (over = {}) => ({
  isNew: true,
  published: false,
  saved: null,
  title: "Slice night at Telawi",
  id: "",
  date: "2027-01-09",
  start: "15:00",
  end: "18:00",
  opensDate: "",
  opensTime: "",
  cutoffDate: "",
  cutoffTime: "",
  earlyHours: "0",
  windowMinutes: "0",
  windowCapacity: "10",
  price: "30",
  walkinReserve: "4",
  stocks: ["12", "8", ""],
  ...over,
});

test("the web address comes from the title until one is typed, and only a new pop-up has one to show", () => {
  assert.equal(summarise(values(), NOW).address, "bakedinchelsea.com/popups/slice-night-at-telawi");
  assert.equal(summarise(values({ id: "popup-02" }), NOW).address, "bakedinchelsea.com/popups/popup-02");
  assert.equal(summarise(values({ title: "" }), NOW).address, null);
  assert.equal(summarise(values({ id: "Pop Up 3" }), NOW).address, null, "a typed address the save refuses");
  assert.equal(summarise(values({ id: "new" }), NOW).address, null, "taken by the page that makes one");
});

test("the time reads as a day and a length, and an end before the start runs past midnight", () => {
  const day = summarise(values(), NOW);
  assert.equal(day.when, "Saturday 9 January 2027, 3–6pm · 3 hours");
  assert.equal(day.overnight, null);
  const late = summarise(values({ start: "22:30", end: "01:00" }), NOW);
  assert.equal(late.when, "Saturday 9 January 2027, 10:30pm–1am · 2 hours 30 minutes");
  assert.equal(late.overnight, "Ends after midnight, on Sunday 10 January.");
  assert.equal(summarise(values({ end: "" }), NOW).when, null);
});

test("slices add up across flavours, less the walk-in reserve, with the takings if all sell", () => {
  assert.deepEqual(summarise(values(), NOW).slices, {
    text: "20 slices: 16 for pre-orders, 4 kept for walk-ins. RM600 if every slice sells.",
    warn: false,
  });
  assert.deepEqual(summarise(values({ walkinReserve: "30" }), NOW).slices, {
    text: "You're keeping back 30 slices for walk-ins but have 20.",
    warn: true,
  });
  const walkIn = summarise(values({ stocks: ["", ""] }), NOW);
  assert.match(walkIn.slices.text, /walk-in only/);
  assert.deepEqual(walkIn.timeline, [], "no pre-orders, so no ordering timeline");
});

test("the timeline runs from early access to the start, with the cut-off a save would give", () => {
  const steps = summarise(values({ opensDate: "2027-01-05", opensTime: "20:00", earlyHours: "24" }), NOW).timeline;
  assert.deepEqual(steps, [
    { label: "Early access", text: "from Mon 4 Jan, 8pm" },
    { label: "Pre-orders open", text: "Tue 5 Jan, 8pm" },
    { label: "Pre-orders close", text: "Fri 8 Jan, 8pm" },
    { label: "Pop-up", text: "Sat 9 Jan, 3–6pm" },
  ]);
  const draft = summarise(values({ isNew: false }), NOW).timeline;
  assert.deepEqual(draft.slice(0, 2), [
    { label: "Pre-orders open", text: "as soon as you publish" },
    { label: "Pre-orders close", text: "Fri 8 Jan, 8pm" },
  ]);
  const live = summarise(values({ isNew: false, published: true }), NOW).timeline;
  assert.deepEqual(live[1], { label: "Pre-orders close", text: "at the start, Sat 9 Jan, 3pm" });
  assert.deepEqual(summarise(values({ isNew: false, published: true }), NOW).timeline[0], {
    label: "Pre-orders open",
    text: "since you published",
  });
  const own = summarise(values({ cutoffDate: "2027-01-09", cutoffTime: "12:00" }), NOW).timeline;
  assert.deepEqual(own[1], { label: "Pre-orders close", text: "Sat 9 Jan, 12pm" });
});

test("a saved cut-off still at its default moves with a new date in the timeline, as the save moves it", () => {
  const saved = { startsAt: "2027-01-09T15:00:00+08:00", cutoffAt: "2027-01-08T20:00:00+08:00" };
  const typed = { isNew: false, saved, cutoffDate: "2027-01-08", cutoffTime: "20:00" };
  const close = (/** @type {Partial<import("../site/js/admin/popup-form.js").Values>} */ over) =>
    summarise(values({ ...typed, ...over }), NOW).timeline.find((s) => s.label === "Pre-orders close")?.text;
  assert.equal(close({}), "Fri 8 Jan, 8pm");
  assert.equal(close({ date: "2027-01-16" }), "Fri 15 Jan, 8pm");
  assert.equal(close({ date: "2027-01-16", cutoffDate: "2027-01-10" }), "Sun 10 Jan, 8pm", "one she changed stays");
  const own = { ...saved, cutoffAt: "2027-01-09T12:00:00+08:00" };
  assert.equal(
    close({ saved: own, cutoffDate: "2027-01-09", cutoffTime: "12:00", date: "2027-01-16" }),
    "Sat 9 Jan, 12pm",
    "a cut-off she set doesn't follow",
  );
});

test("a date already gone is pointed out, with its year, while it can still be fixed", () => {
  const past = summarise(values({ date: "2026-01-31", start: "18:00", end: "20:24" }), NOW);
  assert.equal(past.when, "Saturday 31 January 2026, 6–8:24pm · 2 hours 24 minutes");
  assert.equal(past.passed, "Saturday 31 January 2026 has passed. Check the date and year.");
  const yearWrong = summarise(
    values({ date: "2026-01-31", start: "18:00", end: "20:24", cutoffDate: "2026-12-31", cutoffTime: "18:30" }),
    NOW,
  );
  assert.equal(
    yearWrong.order,
    "Pre-orders would close after the pop-up starts, because its date has passed. Check the date and year above.",
    "the fix is the date, not the cut-off",
  );
  assert.equal(summarise(values(), NOW).passed, null);
  const saved = { startsAt: "2026-01-31T18:00:00+08:00", cutoffAt: null };
  assert.equal(
    summarise(values({ isNew: false, saved, date: "2026-01-31", start: "18:00", end: "20:24" }), NOW).passed,
    null,
    "an ended pop-up left on its date",
  );
});

test("steps the save refuses are said as she types: closing after the start, opening after closing", () => {
  const late = summarise(values({ date: "2027-01-09", cutoffDate: "2027-01-10", cutoffTime: "12:00" }), NOW);
  assert.equal(late.order, "Pre-orders would close after the pop-up starts. Close them by Sat 9 Jan, 3pm.");
  const backwards = summarise(
    values({ opensDate: "2027-01-08", opensTime: "21:00", cutoffDate: "2027-01-08", cutoffTime: "20:00" }),
    NOW,
  );
  assert.equal(backwards.order, "Pre-orders would open after they close. Open them earlier.");
  assert.equal(summarise(values(), NOW).order, null);
});

test("early access says it's off without an opening time, and windows are counted with their passes", () => {
  assert.equal(
    summarise(values({ earlyHours: "24" }), NOW).early,
    "Off for now. Set when pre-orders open, and passport holders get 24 hours before that.",
  );
  assert.equal(summarise(values({ earlyHours: "0" }), NOW).early, null);
  assert.equal(summarise(values({ windowMinutes: "15" }), NOW).windows, "12 windows of 15 minutes, up to 120 passes.");
  assert.equal(
    summarise(values({ windowMinutes: "20", end: "16:10" }), NOW).windows,
    "4 windows of 20 minutes, up to 40 passes.",
  );
  assert.equal(summarise(values(), NOW).windows, null);
});
