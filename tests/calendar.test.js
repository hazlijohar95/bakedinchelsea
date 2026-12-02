import assert from "node:assert/strict";
import { test } from "node:test";
import { icsFor } from "../site/js/calendar.js";
import { schedule } from "../site/js/schedule.js";

const [popup] = schedule([
  {
    id: "popup-01",
    title: "Pop-up №1",
    start: "2026-12-05T15:00:00+08:00",
    end: "2026-12-05T17:00:00+08:00",
    venue: "Paolo Paolo @ The Five",
    area: "Damansara Heights, Kuala Lumpur",
    mapsQuery: "",
    notes: [],
    partners: [],
  },
]);

const ics = icsFor(popup, {
  siteName: "Baked in Chelsea",
  pageUrl: "https://bakedinchelsea.com/#popups",
  now: new Date("2026-12-02T00:00:00Z"),
});
const lines = ics.split("\r\n");

test("writes the event in UTC so every calendar app shows the right local time", () => {
  assert.ok(lines.includes("DTSTART:20261205T070000Z"));
  assert.ok(lines.includes("DTEND:20261205T090000Z"));
});

test("escapes commas in the location, as the format requires", () => {
  assert.ok(lines.includes("LOCATION:Paolo Paolo @ The Five\\, Damansara Heights\\, Kuala Lumpur"));
});

test("is a complete calendar with one event and a two-hour reminder", () => {
  assert.equal(lines[0], "BEGIN:VCALENDAR");
  assert.equal(lines.at(-1), "END:VCALENDAR");
  assert.ok(lines.includes("UID:popup-01@bakedinchelsea.com"));
  assert.ok(lines.includes("TRIGGER:-PT2H"));
});
