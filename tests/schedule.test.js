import assert from "node:assert/strict";
import { test } from "node:test";
import { countdown, schedule, shortTime, stateAt, timeRange } from "../site/js/schedule.js";

const popup = (id, start, end) => ({
  id,
  title: id,
  start,
  end,
  venue: "Venue",
  area: "Area",
  mapsQuery: "",
  notes: [],
  partners: [],
});

const first = popup("popup-01", "2026-12-05T15:00:00+08:00", "2026-12-05T17:00:00+08:00");
const second = popup("popup-02", "2027-01-09T11:00:00+08:00", "2027-01-09T13:30:00+08:00");
const popups = schedule([second, first]);
const at = (iso) => new Date(iso);

test("orders pop-ups by start time", () => {
  assert.deepEqual(
    popups.map((p) => p.id),
    ["popup-01", "popup-02"],
  );
});

test("before a pop-up starts, it is next and upcoming", () => {
  const state = stateAt(popups, at("2026-12-02T12:00:00+08:00"));
  assert.equal(state.phase, "before");
  assert.equal(state.next?.id, "popup-01");
  assert.deepEqual(state.past, []);
  assert.deepEqual(
    state.later.map((p) => p.id),
    ["popup-02"],
    "every pop-up after the next is listed too",
  );
});

test("while a pop-up runs, it is live", () => {
  const state = stateAt(popups, at("2026-12-05T16:00:00+08:00"));
  assert.equal(state.phase, "live");
  assert.equal(state.next?.id, "popup-01");
});

test("once a pop-up ends, it moves to past and the next one is upcoming", () => {
  const state = stateAt(popups, at("2026-12-05T17:00:00+08:00"));
  assert.equal(state.phase, "before");
  assert.equal(state.next?.id, "popup-02");
  assert.deepEqual(
    state.past.map((p) => p.id),
    ["popup-01"],
  );
});

test("after the last pop-up, nothing is scheduled and past is newest first", () => {
  const state = stateAt(popups, at("2027-02-01T00:00:00+08:00"));
  assert.equal(state.phase, "none");
  assert.equal(state.next, null);
  assert.deepEqual(
    state.past.map((p) => p.id),
    ["popup-02", "popup-01"],
  );
});

test("rejects content mistakes with a message that names the pop-up", () => {
  assert.throws(() => schedule([popup("bad-date", "5 December", "2026-12-05T17:00:00+08:00")]), /bad-date/);
  assert.throws(
    () => schedule([popup("backwards", "2026-12-05T17:00:00+08:00", "2026-12-05T15:00:00+08:00")]),
    /ends before it starts/,
  );
  assert.throws(() => schedule([first, { ...first }]), /used twice/);
});

test("formats times in Malaysia time whatever the visitor's time zone", () => {
  assert.equal(shortTime(at("2026-12-05T07:00:00Z")), "3pm");
  assert.equal(shortTime(at("2026-12-05T07:30:00Z")), "3:30pm");
  assert.equal(timeRange(popups[0]), "3–5pm");
  assert.equal(timeRange(popups[1]), "11am–1:30pm");
});

test("counts down in whole days, hours, minutes and seconds, never below zero", () => {
  assert.deepEqual(countdown(at("2026-12-04T13:58:59+08:00"), popups[0].startAt), [1, 1, 1, 1]);
  assert.deepEqual(countdown(at("2026-12-06T00:00:00+08:00"), popups[0].startAt), [0, 0, 0, 0]);
});
