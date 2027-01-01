// Her place in a list of people (app/lib/place.js): kept while she looks at someone, and the way back to it.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { besideIn, fromPerson, hrefAt, keepPlace, leavePerson, nearestTo, placeIn } from "../app/lib/place.js";

/** @type {Map<string, string>} */
const stored = new Map();
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: {
    getItem: (/** @type {string} */ key) => stored.get(key) ?? null,
    setItem: (/** @type {string} */ key, /** @type {string} */ value) => stored.set(key, value),
  },
});
beforeEach(() => stored.clear());

const LIST = "/admin/waitlist?w=waitlist-01&show=review";
/** 120 people, "p0" to "p119". */
const everyone = Array.from({ length: 120 }, (_, i) => `p${i}`);

test("a place is kept for each list, and anything else stored there is no place", () => {
  const place = { href: `${LIST}&page=3`, ids: ["a", "b"], whole: false, last: "b" };
  keepPlace("waitlist", place);
  assert.deepEqual(placeIn("waitlist"), place);
  assert.equal(placeIn("customers"), null);
  for (const bad of ["{", "null", "[]", '{"href":"/admin/waitlist"}', JSON.stringify({ ...place, ids: [1] })]) {
    stored.set("place:waitlist", bad);
    assert.equal(placeIn("waitlist"), null, bad);
  }
  stored.set("place:waitlist", JSON.stringify({ ...place, href: "https://example.com/" }));
  assert.equal(placeIn("waitlist"), null, "only an address in the admin");
});

test("the next person and the one before stop at the ends of the list", () => {
  assert.equal(besideIn(["a", "b", "c"], "b", 1), "c");
  assert.equal(besideIn(["a", "b", "c"], "b", -1), "a");
  assert.equal(besideIn(["a", "b", "c"], "a", -1), undefined);
  assert.equal(besideIn(["a", "b", "c"], "c", 1), undefined);
  assert.equal(besideIn(["a", "b", "c"], "z", 1), undefined);
});

test("she comes back to the person she opened, or whoever is next once they have left the list", () => {
  const was = ["a", "b", "c", "d"];
  assert.equal(nearestTo(was, "b", was), "b");
  assert.equal(nearestTo(was, "b", ["a", "c", "d"]), "c", "excluded from the ones to review");
  assert.equal(nearestTo(was, "d", ["a", "b", "c"]), "c", "the last one: the one before");
  assert.equal(nearestTo(was, "b", ["x"]), undefined);
  assert.equal(nearestTo(was, "z", was), undefined);
});

test("the way back is to the page the person is on, having gone on past the end of one", () => {
  const place = { href: `${LIST}&page=2`, ids: everyone, whole: true, last: "" };
  assert.equal(hrefAt(place, "p99", 50), `${LIST}&page=2`);
  assert.equal(hrefAt(place, "p100", 50), `${LIST}&page=3`);
  assert.equal(hrefAt(place, "p49", 50), LIST, "the first page has no number");
  assert.equal(hrefAt({ ...place, href: "/admin/waitlist?page=2" }, "p0", 50), "/admin/waitlist");
  // Not in the list, or only one page of it known: the page she left.
  assert.equal(hrefAt(place, "friend", 50), place.href);
  assert.equal(hrefAt({ ...place, whole: false }, "p100", 50), place.href);
  assert.equal(hrefAt(place, "p100"), place.href);
});

test("a list knows she came from someone in it only as their page closes", async () => {
  assert.equal(fromPerson("waitlist"), false);
  leavePerson("waitlist");
  assert.equal(fromPerson("waitlist"), true);
  assert.equal(fromPerson("customers"), false);
  await new Promise((done) => setTimeout(done, 5));
  assert.equal(fromPerson("waitlist"), false, "opened later, from elsewhere");
});
