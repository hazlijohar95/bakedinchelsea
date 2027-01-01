// Every pop-up email carries the shop's logo and home link, served from the site's own origin.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cutoffTelegram,
  passConfirmed,
  passReminder,
  popupCancelled,
  popupChanged,
  soldOutTelegram,
} from "../worker/emails/popups.js";
import { liveOf } from "../worker/popups/live.js";

const SITE = "https://bakedinchelsea.com";

/** @type {import("../worker/domain/popup.js").Popup} */
const popup = {
  id: "popup-02",
  status: "published",
  title: "Pop-up №2",
  venue: "Venue",
  area: "Area",
  mapsQuery: "",
  startsAt: "2027-01-09T11:00:00+08:00",
  endsAt: "2027-01-09T14:00:00+08:00",
  notes: [],
  partners: [],
  cover: "",
  priceSen: 3000,
  perPersonMax: 2,
  walkinReserve: 0,
  listReserve: 0,
  opensAt: null,
  cutoffAt: null,
  earlyHours: 0,
  windowMinutes: 0,
  windowCapacity: 0,
  flavours: [{ slug: "black-forest", name: "Black Forest", stock: 10 }],
  publishedAt: "2027-01-01T09:00:00+08:00",
  cancelledAt: null,
  changedAt: null,
  listOpen: false,
  invitesOpen: false,
  revision: 0,
  createdAt: "2027-01-01T08:00:00+08:00",
  updatedAt: "2027-01-01T08:00:00+08:00",
};

/** @type {import("../worker/db/passes.js").Pass} */
const pass = {
  id: "BIC-PASS23",
  accessKey: "key",
  status: "paid",
  name: "Aisha Rahman",
  email: "aisha@example.com",
  phone: "+60123456701",
  windowId: "any",
  slices: 2,
  totalSen: 6000,
  paymentId: null,
  paymentUrl: null,
  paidAt: "2027-01-02T09:00:00+08:00",
  holdUntil: null,
  createdAt: "2027-01-02T08:55:00+08:00",
  lines: [{ slug: "black-forest", name: "Black Forest", qty: 2 }],
  collectedAt: null,
  handovers: 0,
  paidAfterCancel: false,
};

test("every pop-up email links its logo to the site, never to an undefined origin", () => {
  for (const [name, mail] of [
    ["confirmed", passConfirmed(popup, pass, SITE)],
    ["reminder", passReminder(popup, pass, SITE)],
    ["changed", popupChanged(popup, pass, SITE)],
    ["cancelled", popupCancelled(popup, pass, SITE)],
  ]) {
    assert.doesNotMatch(mail.html, /undefined/, name);
    assert.match(mail.html, new RegExp(`<a href="${SITE}"`), name);
  }
});

test("Marina's sold-out and prep messages count one slice on one pass", () => {
  /** @param {number} n */
  const live = (n) =>
    liveOf(
      popup,
      {
        flavours: new Map([["black-forest", { held: n, tally: 0 }]]),
        windows: new Map(),
        held: n,
        listHeld: 0,
        passes: n,
        tally: 0,
      },
      new Date("2027-01-08T09:00:00+08:00"),
    );
  assert.match(soldOutTelegram(live(1), SITE), /1 slice on 1 pass\./);
  assert.match(cutoffTelegram(live(1), SITE), /1 pass, 1 slice to hand over\./);
  assert.match(cutoffTelegram(live(2), SITE), /2 passes, 2 slices to hand over\./);
});
