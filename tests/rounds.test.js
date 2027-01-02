// Automatic invitations' rules on their own: when emails may go, how long a turn is, and the words each one sends. What
// they do with real people and slices is in waitlist.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { daytime, listTurnEnds, nextDaytime, timeForRounds, turnEnds } from "../worker/domain/rounds.js";
import { chooseFirst } from "../worker/emails/priority.js";
import { invitation, lastCall, slicesOpened, turnEnding } from "../worker/emails/waitlist.js";

const at = (/** @type {string} */ time) => new Date(`2027-01-${time}:00+08:00`);
const iso = (/** @type {string} */ time) => at(time).toISOString();

/** By invitation only, closing on the 10th at 8pm. @type {import("../worker/domain/popup.js").Popup} */
const popup = {
  id: "popup-02",
  status: "published",
  title: "The Secret Pop Up",
  venue: "Somewhere",
  area: "Chelsea",
  mapsQuery: "",
  startsAt: "2027-02-06T14:00:00+08:00",
  endsAt: "2027-02-06T16:00:00+08:00",
  notes: [],
  partners: [],
  cover: "",
  priceSen: 3000,
  perPersonMax: 1,
  walkinReserve: 0,
  listReserve: 100,
  invitedOnly: true,
  opensAt: "2027-01-08T20:00:00+08:00",
  cutoffAt: "2027-01-10T20:00:00+08:00",
  earlyHours: 0,
  windowMinutes: 0,
  windowCapacity: 0,
  flavours: [{ slug: "black-forest", name: "Black Forest", stock: 160 }],
  publishedAt: "2026-12-20T20:00:00+08:00",
  cancelledAt: null,
  changedAt: null,
  revision: 0,
  createdAt: "",
  updatedAt: "",
  listOpen: true,
  invitesOpen: true,
  rounds: null,
};
const aisha = { id: "s1", waitlistId: "", accessKey: "k1", code: "", name: "Aisha Rahman", email: "", popupId: null };

test("nothing goes at night: it waits for 9am", () => {
  assert.deepEqual(
    ["02T08:59", "02T09:00", "02T22:59", "02T23:00"].map((t) => daytime(at(t))),
    [false, true, true, false],
  );
  assert.equal(nextDaytime(at("02T12:30")).getTime(), at("02T12:30").getTime(), "by day, now");
  assert.equal(nextDaytime(at("02T23:15")).toISOString(), iso("03T09:00"));
  assert.equal(nextDaytime(at("03T00:10")).toISOString(), iso("03T09:00"), "after midnight, the same morning");
});

test("the list's turn lasts until the same hour the next day, from when its emails can go", () => {
  assert.equal(
    listTurnEnds(at("02T22:20")),
    "2027-01-03T22:00:00+08:00",
    "started in the evening, it ends in the next",
  );
  assert.equal(listTurnEnds(at("02T23:15")), "2027-01-04T09:00:00+08:00");
  assert.equal(listTurnEnds(at("03T10:07")), "2027-01-04T10:00:00+08:00");
  assert.equal(listTurnEnds(at("03T10:00")), "2027-01-04T10:00:00+08:00");
  assert.equal(timeForRounds(popup, at("08T20:00")), true);
  assert.equal(timeForRounds(popup, at("08T20:01")), false, "less than two days to go");
});

test("a turn is a day, or what is left of early access when nobody new would be invited after it", () => {
  assert.equal(turnEnds(at("04T09:10"), popup), iso("05T09:00"));
  assert.equal(turnEnds(at("09T17:30"), popup), iso("10T17:00"), "three hours are enough for someone else");
  assert.equal(turnEnds(at("09T18:30"), popup), iso("10T20:00"));
  assert.equal(turnEnds(at("10T12:00"), popup), iso("10T20:00"));
});

test("each email to the waitlist says what happens next, and promises nobody a slice", () => {
  const turn = iso("05T09:00");
  const invited = invitation(aisha, popup, { total: 0, invited: 0 }, "https://x.test", at("04T09:00"), "", turn);
  const again = slicesOpened(aisha, popup, turn, "https://x.test");
  const ending = turnEnding(aisha, popup, turn, "https://x.test");
  for (const mail of [invited, again]) {
    assert.match(mail.text, /We can't hold one for you, so whoever pays first gets it/);
    assert.match(mail.text, /After Tuesday 5 January, 9am, we'll offer any left to the next people waiting/);
  }
  assert.equal(ending.subject, "There's still a slice if you want it");
  assert.match(ending.text, /If you don't take one by Tuesday 5 January, 9am, we'll offer it to someone else/);
  for (const mail of [invited, again, ending])
    assert.doesNotMatch(mail.subject + mail.text, /\d+ slices? (is|are) left/);
  assert.match(
    lastCall(aisha, popup, 6, "https://x.test").text,
    /6 slices are left right now\. After that, pre-orders close/,
  );

  const end = iso("10T20:00");
  const last = [
    invitation(aisha, popup, { total: 0, invited: 0 }, "https://x.test", at("10T09:00"), "", end),
    turnEnding(aisha, popup, end, "https://x.test"),
  ];
  for (const mail of last) {
    assert.doesNotMatch(mail.text, /next people|someone else/, "there are none after pre-orders close");
    assert.match(mail.text, /After that, pre-orders close/);
  }
});

test("the list is told a slice is held for them only when there is one for each", () => {
  const until = iso("03T22:00");
  const first = chooseFirst(aisha, popup, { held: true, until }, "https://x.test");
  assert.equal(first.subject, "We're holding a slice for you until Sunday 3 January, 10pm");
  assert.match(
    first.text,
    /Pre-order by Sunday 3 January, 10pm and it's yours\. After that, we'll offer it to someone/,
  );
  const again = chooseFirst(aisha, popup, { held: true, until, again: true }, "https://x.test");
  assert.equal(again.subject, "Your slice is still here until Sunday 3 January, 10pm");
  for (const again of [false, true]) {
    const few = chooseFirst(aisha, popup, { held: false, until, again }, "https://x.test");
    assert.match(few.text, /You can choose first until Sunday 3 January, 10pm/);
    assert.doesNotMatch(few.subject + few.text, /holding|set aside|yours/);
  }
});
