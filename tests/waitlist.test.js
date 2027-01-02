// The waitlist end to end against a real Postgres: joining from the page, confirming, ranking, Marina inviting, the
// invitee buying in early access through the ordinary checkout, the emails the cron sends, and retention.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { localDb } from "../tools/local-db.mjs";
import { accountRoutes } from "../worker/account/public.js";
import { getOrder } from "../worker/db/orders.js";
import { insertPopup, setPopupStatus } from "../worker/db/popups.js";
import { insertPriorityEntry, listPriority } from "../worker/db/priority.js";
import { declinesToSend, waitlistDigest } from "../worker/db/waitlist.js";
import { emailKey } from "../worker/domain/popup.js";
import { BUILDS, coloursOf, HOME_WINDOW, notesOf } from "../worker/domain/rooms.js";
import {
  byRank,
  hasLink,
  inviteSuggestion,
  offerOf,
  parseSignup,
  scoreOf,
  waitlistPhase,
} from "../worker/domain/waitlist.js";
import { morningDigest, morningDigestTelegram } from "../worker/emails/messages.js";
import { FORM_LIMITS, SHARES, sendEmail } from "../worker/notify.js";
import * as orders from "../worker/orders/commands.js";
import { reconcilePayments, runSchedules } from "../worker/orders/jobs.js";
import { publishPopup } from "../worker/popups/admin.js";
import { loadPopupEmails, saveNote, sendTest } from "../worker/popups/emails.js";
import { emailPriority, loadPriorityList } from "../worker/popups/priority.js";
import { popupRoutes } from "../worker/popups/public.js";
import { actOf } from "../worker/result.js";
import { removePersonalData } from "../worker/retention.js";
import {
  actOnTicked,
  closeWaitlist,
  createWaitlist,
  declineRest,
  invite,
  loadWaitlist,
  loadWaitlistEntry,
  loadWaitlistInsights,
  loadWaitlistOrder,
  loadWaitlistSettings,
  openToEveryone,
  pickEntry,
  revoke,
  saveEntryNote,
  saveWaitlist,
  startAutomatic,
  stopAutomatic,
  waitlistCsv,
  waitlistRawRoutes,
} from "../worker/waitlist/admin.js";
import { insightsOf, salesInsightsOf } from "../worker/waitlist/insights.js";
import { runWaitlistSchedules } from "../worker/waitlist/notify.js";
import { waitlistRoutes } from "../worker/waitlist/public.js";
import { accountCookie } from "./support/account.js";

const ORIGIN = "https://bakedinchelsea.com";
const ADMIN = "marina@example.com";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const realFetch = globalThis.fetch;
console.log = () => {};

/** @type {Map<string, string>} */
let chip;
/** @type {{ to: string, subject: string, text: string }[]} */
let emails;
/** @type {string[]} */
let telegrams;
let env;
/** @type {Promise<unknown>[]} */
const pending = [];
const ctx = { waitUntil: (/** @type {Promise<unknown>} */ p) => void pending.push(p), passThroughOnException() {} };
const settled = () => Promise.all(pending.splice(0));

beforeEach(() => {
  chip = new Map();
  emails = [];
  telegrams = [];
  let purchases = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://api.telegram.org/")) {
      telegrams.push(JSON.parse(String(init?.body)).text);
      return Response.json({ ok: true });
    }
    if (url.endsWith("/purchases/") && init?.method === "POST") {
      const id = `purchase-${++purchases}`;
      chip.set(id, "created");
      return Response.json({ id, checkout_url: `https://gate.chip-in.asia/p/${id}/` });
    }
    const cancel = url.match(/\/purchases\/([^/]+)\/cancel\/$/);
    if (cancel) {
      chip.set(cancel[1], "cancelled");
      return Response.json({});
    }
    const get = url.match(/\/purchases\/([^/]+)\/$/);
    if (get) return Response.json({ status: chip.get(decodeURIComponent(get[1])) ?? "created" });
    throw new Error(`unexpected fetch ${url}`);
  };
  env = {
    DB: localDb(),
    DEV: "0",
    SITE_URL: ORIGIN,
    MAIL_FROM: "orders@bakedinchelsea.com",
    ADMIN_EMAILS: ADMIN,
    CHIP_BRAND_ID: "brand",
    CHIP_SECRET_KEY: "sk_test",
    REPLY_TO: "",
    TELEGRAM_BOT_TOKEN: "bot",
    TELEGRAM_CHAT_ID: "chat",
    EMAIL: {
      async send(/** @type {{ to: string, subject: string, text: string }} */ mail) {
        emails.push({ to: mail.to, subject: mail.subject, text: mail.text });
      },
    },
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

// ---- Helpers ----

const myt = (/** @type {number} */ t) => `${new Date(t + 8 * HOUR).toISOString().slice(0, 16)}:00+08:00`;
const hourFrom = (/** @type {number} */ t) => Math.ceil(t / HOUR) * HOUR;
const sql = () => env.DB;

/** The migration's waitlist, moved so it's open now (or as given) and inviting to `popupId`. */
async function openWaitlist({
  opensIn = -DAY,
  closesIn = 5 * DAY,
  popupId = /** @type {string | null} */ (null),
} = {}) {
  await sql()
    .prepare("UPDATE waitlists SET opens_at = ?, closes_at = ?, popup_id = ?, flavours = ? WHERE id = 'waitlist-01'")
    .bind(
      myt(Date.now() + opensIn),
      myt(Date.now() + closesIn),
      popupId,
      JSON.stringify(["Black Forest", "Mango & Cream", "Pistachio"]),
    )
    .run();
}

/** A published pop-up whose early access is open now and pre-orders open to everyone tomorrow. */
async function earlyPopup(id = "popup-02", over = {}) {
  const start = hourFrom(Date.now() + 3 * DAY);
  const now = new Date(Date.now() - MIN);
  const fields = {
    title: "Pop-up №2",
    venue: "Paolo Paolo @ The Five",
    area: "Damansara Heights, Kuala Lumpur",
    mapsQuery: "",
    startsAt: myt(start),
    endsAt: myt(start + 3 * HOUR),
    notes: [],
    partners: [],
    cover: "",
    priceSen: 3000,
    perPersonMax: 4,
    walkinReserve: 0,
    listReserve: 0,
    opensAt: myt(hourFrom(Date.now() + DAY)),
    cutoffAt: null,
    earlyHours: 48,
    windowMinutes: /** @type {0} */ (0),
    windowCapacity: 0,
    flavours: [
      { slug: "black-forest", name: "Black Forest", stock: 6 },
      { slug: "mango", name: "Mango & Cream", stock: 6 },
    ],
    ...over,
  };
  assert.ok(await insertPopup(env.DB, id, fields, now));
  assert.ok(await setPopupStatus(env.DB, id, ["draft"], "published", now));
}

let ip = 0;
/** A join as the page's script sends it. */
async function join(over = {}, { json = true, from = `10.0.0.${++ip}` } = {}) {
  const fields = {
    been: "popup",
    flavours: ["Black Forest"],
    slices: "2",
    why: "",
    source: "instagram",
    name: "Aisha Rahman",
    email: "aisha@example.com",
    phone: "012-345 6789",
    updates: "1",
    website: "",
    ...over,
  };
  const url = new URL(`${ORIGIN}/waitlist`);
  /** @type {RequestInit} */
  const init = json
    ? { method: "POST", body: JSON.stringify(fields), headers: { "content-type": "application/json" } }
    : (() => {
        const body = new URLSearchParams();
        for (const [k, v] of Object.entries(fields)) for (const one of [v].flat()) body.append(k, String(one));
        return { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } };
      })();
  const request = new Request(url, {
    ...init,
    headers: { ...init.headers, origin: ORIGIN, accept: "application/json", "cf-connecting-ip": from },
  });
  const response = await waitlistRoutes(request, env, ctx, url);
  assert.ok(response);
  await settled();
  const type = response.headers.get("content-type") ?? "";
  return { status: response.status, body: type.includes("json") ? await response.json() : await response.text() };
}

/** @param {string} path @param {Record<string, string>} [headers] */
async function get(path, headers = {}) {
  const url = new URL(`${ORIGIN}${path}`);
  const response = await waitlistRoutes(new Request(url, { headers }), env, ctx, url);
  assert.ok(response, path);
  return {
    status: response.status,
    text: await response.text(),
    cookie: response.headers.get("set-cookie") ?? "",
    cache: response.headers.get("cache-control"),
  };
}

/** @param {string} email */
const entryOf = async (email) =>
  await sql().prepare("SELECT * FROM waitlist_entries WHERE email_key = ?").bind(emailKey(email)).first();

/** Runs the cron as if at `now`, and the ledger, which keeps real time, says its invitations went then. */
async function sendInvitesAt(/** @type {Date} */ now) {
  await runWaitlistSchedules(env, now);
  await sql()
    .prepare("UPDATE notifications SET sent_at = ? WHERE kind = 'waitlist_invite'")
    .bind(now.toISOString())
    .run();
}

/** A signed-in admin. @returns {import("../worker/admin/app.js").AdminCtx} */
function signedIn(now = new Date()) {
  const waitUntil = (/** @type {Promise<unknown>} */ work) => void pending.push(work);
  return {
    env,
    admin: ADMIN,
    deps: { sendEmail, orders, wait: async () => {} },
    now,
    waitUntil,
    act: actOf(ADMIN, now, waitUntil, async () => {}),
  };
}

/** @param {Record<string, string | string[]>} fields */
function formOf(fields) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) for (const one of [value].flat()) data.append(name, one);
  return data;
}

/**
 * An admin action with its form, once the emails and other work it leaves running are done.
 * @param {(c: import("../worker/admin/app.js").AdminCtx, form: FormData) => Promise<import("../worker/admin/app.js").ActionResult>} action
 * @param {Record<string, string | string[]>} fields
 * @returns {Promise<{ to?: string, error?: string }>}
 */
async function run(action, fields, now = new Date()) {
  const result = await action(signedIn(now), formOf(fields));
  await settled();
  return result;
}

/** Press "Invite the next `n`": the page sends the people it named. */
async function inviteNext(/** @type {number} */ n, now = new Date()) {
  const v = await loadWaitlist(signedIn(now), {});
  assert.ok("plan" in v && v.plan);
  return run(invite, { waitlistId: "waitlist-01", which: "next", ids: v.plan.ids.slice(0, n) }, now);
}

/** Buy through the pop-up's public API, as its page does. */
async function buy(o = {}) {
  const url = new URL(`${ORIGIN}/api/popup-orders`);
  const body = {
    popupId: "popup-02",
    lines: [{ slug: "black-forest", qty: 2 }],
    windowId: "any",
    name: "Aisha Rahman",
    email: "aisha@example.com",
    phone: "012-345 6789",
    ...o,
  };
  const request = new Request(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { origin: ORIGIN, "content-type": "application/json", "cf-connecting-ip": `10.1.0.${++ip}` },
  });
  const response = await popupRoutes(request, env, ctx, url);
  assert.ok(response);
  return { status: response.status, body: await response.json() };
}

/** @param {string} orderId */
async function pay(orderId) {
  const order = await getOrder(env.DB, orderId);
  assert.ok(order?.paymentId);
  chip.set(order.paymentId, "paid");
  await reconcilePayments(env, new Date());
}

const mailsTo = (/** @type {string} */ to, /** @type {RegExp} */ subject) =>
  emails.filter((m) => m.to === to && subject.test(m.subject));

// ---- The domain ----

const rules = {
  flavours: ["Black Forest", "Mango & Cream", "Surprise me"],
  slices: [1, 2, 3, 4],
  normalisePhone: (/** @type {string} */ s) => (/^[\d +-]{9,}$/.test(s) ? `+6${s.replace(/\D/g, "")}` : null),
  isEmail: (/** @type {string} */ s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s),
};
/** @param {Record<string, unknown>} fields */
const parse = (fields) =>
  parseSignup(
    (k) => fields[k],
    (k) => [fields[k] ?? []].flat(),
    rules,
  );
const good = {
  been: "new",
  flavours: ["Mango & Cream"],
  slices: 3,
  name: "  Ben   Tan ",
  email: "Ben@Example.com",
  phone: "0122222222",
};

test("a signup keeps only offered answers, and says which field is wrong", () => {
  const ok = parse({ ...good, ref: "abc234", why: "  for my\n\n\n\nmum  ", source: "threads" });
  assert.ok(ok.ok);
  assert.equal(ok.value.name, "Ben Tan");
  assert.equal(ok.value.email, "ben@example.com");
  assert.equal(ok.value.ref, "ABC234");
  assert.equal(ok.value.why, "for my\n\nmum");
  assert.equal(ok.value.updates, false, "no box ticked means no marketing consent");
  assert.equal(ok.value.landing, "");
  assert.equal(ok.value.been, "new", "a page from before the question went still sends it");
  for (const been of [undefined, "maybe"]) {
    const r = parse({ ...good, been });
    assert.equal(r.ok && r.value.been, "", "no longer asked, so never refused");
  }

  const wrong = (/** @type {Record<string, unknown>} */ over) => {
    const r = parse({ ...good, ...over });
    assert.ok(!r.ok);
    return r.field;
  };
  assert.equal(wrong({ flavours: [] }), "flavours");
  assert.equal(wrong({ flavours: ["Durian"] }), "flavours", "a flavour the page didn't offer");
});

test("the flavour limit, slices and contact details are checked", () => {
  const r = parse({ ...good, flavours: ["Black Forest", "Mango & Cream", "Surprise me"] });
  assert.ok(r.ok, "three is the limit, and allowed");
  const field = (/** @type {Record<string, unknown>} */ over) => {
    const x = parse({ ...good, ...over });
    return x.ok ? null : x.field;
  };
  assert.equal(field({ slices: 5 }), "slices");
  assert.equal(field({ slices: "" }), "slices");
  assert.equal(field({ name: " " }), "name");
  assert.equal(field({ email: "ben@" }), "email");
  assert.equal(field({ phone: "12" }), "phone");
  assert.equal(field({ source: "tiktok" }), "source");
  assert.equal(field({ ref: "O0O0O0" }), null, "a code with letters we never use is ignored, not refused");
});

test("the score: the priority list outweighs everything else together; Marina's pick outranks the score", () => {
  const all = { priority: false, stamps: 9, customer: true, confirmed: true, referrals: 9, whyLength: 300 };
  const most = scoreOf({ ...all, missed: true });
  assert.equal(most.total, 30 + 10 + 15 + 15 + 10 + 15, "stamps and friends are capped");
  assert.equal(scoreOf({ ...all, missed: false }).total, most.total - 15);
  assert.ok(most.parts.some((p) => p.label === "Missed out before" && p.points === 15));
  assert.ok(
    scoreOf({ priority: true, stamps: 0, customer: false, confirmed: false, referrals: 0, whyLength: 0 }).total >
      most.total,
  );
  assert.equal(
    scoreOf({ priority: false, stamps: 0, customer: false, confirmed: false, referrals: 0, whyLength: 39 }).total,
    0,
  );
  assert.equal(
    scoreOf({ priority: false, stamps: 0, customer: false, confirmed: false, referrals: 0, whyLength: 40 }).total,
    5,
  );

  const at = (/** @type {number} */ m) => new Date(Date.UTC(2026, 11, 25, 0, m)).toISOString();
  const people = [
    { id: "a", pick: 0, score: 100, createdAt: at(5) },
    { id: "b", pick: 1, score: 0, createdAt: at(9) },
    { id: "c", pick: 0, score: 100, createdAt: at(1) },
    { id: "d", pick: -1, score: 200, createdAt: at(0) },
  ];
  assert.deepEqual(
    people.sort(byRank).map((p) => p.id),
    ["b", "c", "a", "d"],
    "shortlist, then score, then who joined first; set aside last",
  );
});

test("the invite suggestion covers the slices left by what each person asked for, within the limit", () => {
  assert.equal(inviteSuggestion([4, 4, 4], 6, 2), 3, "each is expected to take the limit of 2");
  assert.equal(inviteSuggestion([4, 1, 1, 1], 6, 4), 3);
  assert.equal(inviteSuggestion([2, 2], 100, 4), 2, "never more than are waiting");
  assert.equal(inviteSuggestion([2, 2], 0, 4), 0);
});

test("the phase follows the open and close times", () => {
  const w = { opensAt: "2026-12-25T00:00:00+08:00", closesAt: "2027-01-07T23:59:00+08:00" };
  assert.equal(waitlistPhase(w, new Date("2026-12-24T15:59:00Z")), "before");
  assert.equal(waitlistPhase(w, new Date("2026-12-24T16:00:00Z")), "open");
  assert.equal(waitlistPhase(w, new Date("2027-01-07T15:59:00Z")), "closed");
});

// ---- The page ----

test("the migration's waitlist is Pop-up №2, opening on Christmas Day and closing on 7 January, Malaysia time", async () => {
  const w = await sql().prepare("SELECT * FROM waitlists WHERE id = 'waitlist-01'").first();
  assert.equal(w.title, "Pop-up №2");
  assert.equal(w.opens_at, "2026-12-25T00:00:00+08:00");
  assert.equal(w.closes_at, "2027-01-07T23:59:00+08:00");
});

test("before it opens the page says when, and a join is refused", async () => {
  await openWaitlist({ opensIn: DAY, closesIn: 5 * DAY });
  const page = await get("/waitlist");
  assert.equal(page.status, 200);
  assert.match(page.text, /The waitlist opens/);
  assert.doesNotMatch(page.text, /id="wl-form"/);
  const refused = await join();
  assert.equal(refused.status, 409);
  assert.equal(await entryOf("aisha@example.com"), null);
});

test("a flavour is drawn as the menu's cake of that name, whatever Marina renames it to", async () => {
  await openWaitlist();
  await sql().prepare("UPDATE products SET name = 'The Forest' WHERE slug = 'black-forest'").run();
  await sql()
    .prepare("UPDATE waitlists SET flavours = ?")
    .bind(JSON.stringify(["The Forest", "Pistachio"]))
    .run();
  const page = await get("/waitlist");
  const tile = (/** @type {string} */ name) =>
    page.text.slice(
      page.text.indexOf(`value="${name}"`),
      page.text.indexOf("</label>", page.text.indexOf(`value="${name}"`)),
    );
  assert.match(tile("The Forest"), /cakes\/black-forest\.svg/);
  assert.match(tile("Pistachio"), /cakes\/covered\.svg/, "a cake we haven't drawn is still under its cover");
  assert.match(tile("Surprise me"), /<svg/);
  assert.ok(existsSync(new URL("../site/assets/art/cakes/covered.svg", import.meta.url)));
});

test("a cake finds its drawing however its name is written, and never the wrong one", () => {
  const menu = [
    { slug: "black-forest", name: "Black Forest" },
    { slug: "triple-chocolate", name: "The Chocolat" },
    { slug: "chocolate-berries", name: "The Chocolat Berries" },
    { slug: "red-velvet-rose", name: "The Red Velvet Rose" },
    { slug: "caramel-popcorn", name: "The Caramelo" },
    { slug: "caramel-walnut", name: "The Caramel Walnut" },
  ];
  const drawn = (/** @type {string} */ name) => offerOf({ flavours: [name] }, null, menu).cakes[0].drawing;
  assert.equal(drawn("The Black Forest"), "black-forest");
  assert.equal(drawn("the chocolat"), "triple-chocolate");
  assert.equal(drawn("The Red Velvet"), "red-velvet-rose");
  assert.equal(drawn("The Vamp"), "the-vamp", "drawn, though it isn't on the menu");
  assert.equal(drawn("The Pistachio"), "");
  assert.equal(drawn("The Caramel"), "caramel-walnut", "whole words only, so not The Caramelo");
  assert.equal(drawn("Red"), "red-velvet-rose");
  assert.equal(drawn("The"), "");
});

test("the form asks only about what its published pop-up sells: those cakes, and slices within its limit", async () => {
  const sold = [
    { slug: "the-black-forest", name: "The Black Forest", stock: 6 },
    { slug: "the-vamp", name: "The Vamp", stock: 6 },
  ];
  await earlyPopup("popup-02", { perPersonMax: 1, flavours: sold });
  await openWaitlist({ popupId: "popup-02" });
  await sql().prepare("UPDATE waitlists SET flavours = '[]'").run();
  const valuesOf = (/** @type {string} */ text, /** @type {string} */ name) =>
    Array.from(text.matchAll(new RegExp(`name="${name}" value="([^"]*)"`, "g")), (m) => m[1]);

  const one = await get("/waitlist", { cookie: "waitlist_cake=mango-cream" });
  assert.deepEqual(valuesOf(one.text, "flavours"), ["The Black Forest", "The Vamp", "Surprise me"]);
  assert.deepEqual(valuesOf(one.text, "slices"), [], "one each leaves nothing to ask");
  assert.match(one.text, /Limit of one slice per person\./);
  assert.match(one.text, /1 of 4/);
  assert.match(one.text, /Four short questions/);
  assert.match(one.text, /data-cake="(?:black-forest|the-vamp)"/, "nobody builds a cake the pop-up won't have");
  const joined = await join({ flavours: ["The Vamp"], slices: undefined });
  assert.equal(joined.status, 200);
  assert.equal((await entryOf("aisha@example.com")).slices, 1);
  assert.match(joined.body.html, /cakes\/(?:black-forest|the-vamp)/);
  const stale = await join({ email: "ben@example.com", flavours: ["Mango & Cream"] });
  assert.equal(stale.status, 400);
  assert.match(stale.body.error, /Refresh/, "a page from before the change can't choose again without the new list");

  await sql().prepare("UPDATE popups SET per_person_max = 3").run();
  const three = await get("/waitlist");
  assert.deepEqual(valuesOf(three.text, "slices"), ["1", "2", "3"]);
  assert.doesNotMatch(three.text, /or more/);
  assert.match(three.text, /1 of 5/);
  await join({ email: "cara@example.com", phone: "013-345 6789", flavours: ["The Vamp"], slices: "4" });
  assert.equal((await entryOf("cara@example.com")).slices, 3, "more than the limit is kept as the limit");

  await sql().prepare("UPDATE popups SET status = 'draft'").run();
  const draft = await get("/waitlist");
  assert.doesNotMatch(draft.text, /The Vamp/, "a draft's cakes stay private");
  assert.deepEqual(valuesOf(draft.text, "slices"), ["1", "2", "3", "4"]);
});

test("each visitor builds one cake, and keeps it from the poster to the thank-you", async () => {
  await openWaitlist();
  await sql().prepare("UPDATE waitlists SET flavours = '[]'").run();
  const first = await get("/waitlist");
  const cake = /^waitlist_cake=([a-z-]+);/.exec(first.cookie)?.[1] ?? "";
  assert.ok(BUILDS[cake], first.cookie);
  assert.match(first.text, new RegExp(`data-cake="${cake}"`));
  assert.match(first.text, new RegExp(`name="cake" value="${cake}"`));

  const back = await get("/waitlist", { cookie: "other=1; waitlist_cake=caramel-walnut" });
  assert.match(back.text, /data-cake="caramel-walnut"/, "the same cake when they come back");
  const forged = await get("/waitlist", { cookie: 'waitlist_cake="><script>' });
  assert.doesNotMatch(forged.text, /"><script>/, "only a cake we draw");

  const joined = await join({ cake: "pandan-berries" });
  assert.match(joined.body.html, /cakes\/pandan-berries/, "the thank-you has the cake they built");
});

test("every cake the page can draw has its pieces, their heights and a note for each", () => {
  for (const [cake, { room, tops }] of Object.entries(BUILDS)) {
    assert.ok(HOME_WINDOW[room], cake);
    assert.equal(tops.length, 8, cake);
    assert.equal(notesOf(cake).length, 8, `${cake}: one note a question`);
    const pieces = readFileSync(new URL(`../site/assets/art/pieces/${cake}.svg`, import.meta.url), "utf8");
    for (let k = 1; k <= 8; k++) assert.match(pieces, new RegExp(`data-k="${k}"`), `${cake}, piece ${k}`);
    // The page's script reads these as XML, where an attribute without a value is an error that loses the whole cake.
    assert.doesNotMatch(pieces, /\sdata-[a-z]+[\s>]/, cake);
  }
});

test("the page follows the phone's dark mode, with an evening for every room it can show", async () => {
  await openWaitlist();
  const page = await get("/waitlist", { cookie: "waitlist_cake=mango-cream" });
  assert.match(page.text, /<meta name="color-scheme" content="light dark">/);
  assert.match(page.text, /href="\/dark\.css" media="\(prefers-color-scheme: dark\)"/);
  assert.match(page.text, /room-sky-tall-evening\.svg/);
  assert.match(page.text, new RegExp(`--day-wall:${coloursOf("sky").wall};`));
  assert.match(page.text, new RegExp(`--evening-wall:${coloursOf("sky", "evening").wall};`));
  const css = readFileSync(new URL("../site/waitlist.css", import.meta.url), "utf8");
  for (const part of Object.keys(coloursOf("sky")))
    for (const time of ["day", "evening"])
      assert.ok(css.includes(`--room-${part}: var(--${time}-${part})`), `waitlist.css picks ${time}-${part}`);
  for (const room of Object.keys(HOME_WINDOW))
    for (const format of ["tall", "hero"])
      assert.ok(existsSync(new URL(`../site/assets/art/room-${room}-${format}-evening.svg`, import.meta.url)), room);
});

test("joining: stored once, an email with a code, the count only once there are enough, and a bot gets nothing", async () => {
  await openWaitlist();
  const page = await get("/waitlist?ref=ABC234&utm_source=ig");
  assert.match(page.text, /id="wl-form"/);
  assert.match(page.text, /name="ref" value="ABC234"/, "the share code is carried into the form");
  assert.match(page.text, /Black Forest/);
  assert.match(page.text, /Surprise me/);
  assert.doesNotMatch(page.text, /people have joined/, "no count below 25");

  const joined = await join({ why: "My sister's birthday, she loved the black forest at the first one." });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  assert.equal(joined.body.ok, true);
  assert.match(joined.body.html, /You’re on <br>the waitlist\.[\s\S]*Thank you, Aisha/);
  assert.match(joined.body.html, /aisha@example\.com/, "the address it went to, so a slip shows");
  assert.doesNotMatch(joined.body.html, /\?ref=/, "the share link would tell a stranger whether the email was new");

  const row = await entryOf("aisha@example.com");
  const mark = /data-signup="([\w-]{36})"/.exec(joined.body.html)?.[1];
  assert.ok(mark && mark !== row.id, "tells this browser's thank-you apart, without naming the signup");
  assert.equal(row.phone, "+60123456789");
  assert.equal(row.been, "popup");
  const repeat = await join({ been: undefined });
  assert.equal(repeat.status, 200, "the form no longer asks");
  assert.ok(repeat.body.html.includes(`data-signup="${mark}"`), "the same for someone already on the list");
  assert.equal((await entryOf("aisha@example.com")).been, "popup", "and joining again keeps an old answer");
  assert.deepEqual(JSON.parse(row.flavours), ["Black Forest"]);
  assert.equal(row.slices, 2);
  assert.equal(row.updates, 1);
  assert.ok(row.client_key, "a hash of the network, never the address");
  assert.doesNotMatch(row.client_key, /10\.0\.0/);

  const [mail] = mailsTo("aisha@example.com", /./);
  assert.match(mail.subject, /^\d{6} is your code/, "the code opens their account");
  assert.match(joined.body.html, /action="\/account\/code"/, "and the thank-you asks for it");
  assert.doesNotMatch(joined.body.html, /\d{6} is|access_key/, "without giving it away");
  assert.match(mail.text, new RegExp(`/waitlist\\?ref=${row.code}`), "their share link comes with it");

  const bot = await join({ email: "bot@example.com", website: "http://spam" });
  assert.equal(bot.status, 200, "the bot sees the same thank-you");
  assert.equal(await entryOf("bot@example.com"), null, "and nothing is stored");

  const api = await (async () => {
    const url = new URL(`${ORIGIN}/api/waitlist`);
    return (await waitlistRoutes(new Request(url), env, ctx, url))?.json();
  })();
  assert.equal(api.waitlist.phase, "open");
  assert.equal(api.waitlist.count, null, "one person isn't social proof");
});

/** As if every code so far went a while ago, so another may go. */
const codesWereEarlier = () =>
  sql()
    .prepare("UPDATE account_codes SET sent_at = ?")
    .bind(new Date(Date.now() - 2 * MIN).toISOString())
    .run();

test("joining again updates the answers only with the same phone, and emails another code", async () => {
  await openWaitlist();
  const from = "10.9.0.1";
  await join({}, { from });
  const again = await join({ slices: "4", name: "Aisha R." }, { from });
  assert.equal(again.status, 200);
  assert.equal((await entryOf("aisha@example.com")).slices, 4);
  assert.equal((await entryOf("aisha@example.com")).name, "Aisha R.");
  assert.equal(emails.length, 1, "not another code in the same minute");
  assert.match(again.body.html, /only works in the browser that requested it/, "and it doesn't say one was sent");
  assert.doesNotMatch(again.body.html, /A verification code was sent|class="code-form"/);
  await codesWereEarlier();
  await join({ slices: "4" });
  assert.equal(mailsTo("aisha@example.com", /^\d{6} is your/).length, 2);
  assert.doesNotMatch(emails[1].text, /kept your first answers/);

  await codesWereEarlier();
  const stranger = await join({ slices: "1", name: "Not Aisha", phone: "019 999 9999" });
  assert.equal(stranger.status, 200, "no hint that the email is on the list");
  assert.equal((await entryOf("aisha@example.com")).slices, 4, "someone else's phone can't rewrite her answers");
  assert.equal((await entryOf("aisha@example.com")).phone, "+60123456789");
  assert.equal((await sql().prepare("SELECT COUNT(*) AS n FROM waitlist_entries").first()).n, 1);
  assert.doesNotMatch(stranger.body.html, new RegExp((await entryOf("aisha@example.com")).id), "nor in the markup");
  assert.match(emails[2].text, /kept your first answers/, "the owner of the address hears that nothing changed");
  assert.doesNotMatch(emails[2].text, /Not Aisha/, "and nothing the stranger typed");
});

test("the account's link lets the owner of an address change what a stranger signed it up with, and confirms it", async () => {
  await openWaitlist();
  await join({ name: "A Stranger", phone: "019 999 9999" });
  const row = await entryOf("aisha@example.com");
  await join({ name: "Aisha", slices: "3" });
  assert.equal((await entryOf("aisha@example.com")).name, "A Stranger", "the form alone proves nothing");
  const link = `/waitlist?w=${row.id}&k=${row.access_key}`;
  assert.match((await get(link)).text, new RegExp(`name="k" value="${row.access_key}"`), "carried into the form");

  await join({ name: "Aisha", slices: "3", w: row.id, k: "wrong" });
  assert.equal((await entryOf("aisha@example.com")).name, "A Stranger");
  const mine = await join({ name: "Aisha", slices: "3", w: row.id, k: row.access_key });
  assert.match(mine.body.html, /confirmed[\s\S]*\?ref=/);
  const after = await entryOf("aisha@example.com");
  assert.deepEqual([after.id, after.name, after.slices, after.phone], [row.id, "Aisha", 3, "+60123456789"]);
  assert.ok(after.confirmed_at);

  await join({ name: "Rewritten", slices: "1" });
  assert.equal((await entryOf("aisha@example.com")).name, "Aisha", "once confirmed, only the link changes it");
});

test("the link to change answers opens the form with them, for the signup's own secret only", async () => {
  await openWaitlist();
  await join({ flavours: ["Mango & Cream", "Pistachio"], slices: "3", why: "For <b>Mum</b>", source: "friend" });
  const row = await entryOf("aisha@example.com");
  const filled = (/** @type {string} */ text) => ({
    ticked: [...text.matchAll(/<input type="(?:checkbox|radio)" name="([a-z]+)" value="([^"]+)"[^>]*\bchecked>/g)].map(
      (m) => `${m[1]} ${m[2]}`,
    ),
    why: /<textarea[^>]*>([^<]*)</.exec(text)?.[1],
    typed: ["name", "email", "phone"].map((id) => new RegExp(`id="${id}" name[^>]* value="([^"]*)"`).exec(text)?.[1]),
  });
  const blank = { ticked: [], why: "", typed: ["", "", ""] };
  const own = await get(`/waitlist?w=${row.id}&k=${row.access_key}`);
  assert.deepEqual(filled(own.text), {
    ticked: ["flavours Mango &amp; Cream", "flavours Pistachio", "slices 3", "source friend", "updates 1"],
    why: "For &lt;b&gt;Mum&lt;/b&gt;",
    typed: ["Aisha Rahman", "aisha@example.com", "+60123456789"],
  });
  assert.equal(own.cache, "no-store");
  assert.match(own.text, /noindex/);

  for (const link of ["", `?w=${row.id}`, `?w=${row.id}&k=wrong`, `?k=${row.access_key}`, "?w=%00&k=%00"])
    assert.deepEqual(filled((await get(`/waitlist${link}`)).text), blank, link);

  // Without JavaScript, a refused change comes back as it was sent, not as it was before.
  const refused = await join(
    { flavours: ["Pistachio"], why: "", phone: "1", w: row.id, k: row.access_key },
    { json: false },
  );
  assert.equal(refused.status, 400);
  assert.deepEqual(filled(refused.body).typed, ["Aisha Rahman", "aisha@example.com", "1"]);
  assert.equal(filled(refused.body).why, "");
  assert.deepEqual(filled(refused.body).ticked.slice(0, 1), ["flavours Pistachio"]);

  await openWaitlist({ closesIn: -MIN });
  assert.doesNotMatch((await get(`/waitlist?w=${row.id}&k=${row.access_key}`)).text, /aisha@example\.com/);
});

test("confirmation emails: a few at once per network, the rest by the cron, and never past the day's limit", async () => {
  await openWaitlist();
  for (let i = 0; i < 34; i++)
    await join(
      { email: `n${i}@example.com`, phone: `011 4000 ${String(i).padStart(4, "0")}` },
      { from: "203.0.113.7" },
    );
  assert.equal(emails.length, 30);
  await codesWereEarlier();
  const [known, stranger] = [
    await join({ email: "n0@example.com", phone: "011 4000 0000", cake: "mango-cream" }, { from: "203.0.113.7" }),
    await join({ email: "new@example.com", phone: "011 4000 9999", cake: "mango-cream" }, { from: "203.0.113.7" }),
  ].map((r) => r.body.html.replace(/data-signup="[^"]*"|\w+@example\.com/g, ""));
  assert.match(stranger, /may be delayed[\s\S]*class="code-form"/);
  assert.equal(known, stranger, "on a busy network, nothing tells who was already on the list");
  await sql().prepare("DELETE FROM waitlist_entries WHERE email = 'new@example.com'").run();
  emails = emails.slice(0, 30);
  const later = new Date(Date.now() + 10 * MIN);
  await runWaitlistSchedules(env, later);
  assert.equal(emails.length, 34, "the cron sends the others");
  const last = await entryOf(emails[33].to);
  assert.ok(emails[33].text.includes(`/waitlist/confirm?w=${last.id}&k=${last.access_key}`), "with a link, not a code");

  await sql()
    .prepare(
      "INSERT INTO notifications (kind, ref, recipient, sent_at) SELECT 'waitlist_joined', 'x' || n, 'x' || n, ? FROM generate_series(1, ?::int) AS n",
    )
    .bind(new Date().toISOString(), FORM_LIMITS.joined.total)
    .run();
  emails = [];
  const full = await join({ email: "full@example.com", phone: "011 5000 0000" });
  assert.equal(full.status, 200);
  assert.ok(await entryOf("full@example.com"), "stored all the same");
  assert.equal(emails.length, 0, "the day's have run out");
  assert.match(full.body.html, /may be delayed/, "and it doesn't say one has gone");
});

test("an address that keeps failing waits longer each time, and holds nobody else up", async () => {
  await openWaitlist();
  const send = env.EMAIL.send;
  let tries = 0;
  env.EMAIL.send = async (/** @type {{ to: string, subject: string, text: string }} */ mail) => {
    if (!mail.to.startsWith("bad")) return send(mail);
    tries++;
    throw new Error("rejected");
  };
  for (let i = 0; i < 10; i++) await join({ email: `bad${i}@example.com`, phone: `011 6000 000${i}` });
  assert.equal(tries, 10);
  const at = (/** @type {number} */ minutes) => new Date(Date.now() + minutes * MIN);
  await runWaitlistSchedules(env, at(6));
  assert.equal(tries, 10, "not again so soon");
  await sql().prepare("DELETE FROM notifications WHERE kind = 'waitlist_joined'").run();
  await join({ email: "good@example.com", phone: "011 7000 0000" });
  await sql().prepare("DELETE FROM notifications WHERE kind = 'waitlist_joined'").run();
  emails = [];
  await runWaitlistSchedules(env, at(6));
  assert.deepEqual(
    emails.map((m) => m.to),
    ["good@example.com"],
    "the ten before it are out of the way",
  );
  await runWaitlistSchedules(env, at(12));
  assert.equal(tries, 20, "and are tried again later");
});

test("a name can't carry a link into an email from our address", () => {
  for (const bad of [
    "Win at evil.com",
    "https://x.io",
    "www.evil",
    "go evil/now",
    "a@b.co",
    "Claim-now.shop",
    "go t.me",
    "Win 10.0.0.1",
  ])
    assert.equal(hasLink(bad), true, bad);
  for (const good of [
    "Kumar a/l Raj",
    "Devi A/P Muthu",
    "Mohd. Ali bin Abu",
    "J.R. Tan",
    "A.Lim",
    "Nur 'Aisyah",
    "Lim Mei-Ling",
  ])
    assert.equal(hasLink(good), false, good);
});

test("a refused field comes back by name, and without JavaScript the page is drawn again with the answers kept", async () => {
  await openWaitlist();
  const missing = await join({ name: "" });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.field, "name");

  const plain = await join({ phone: "12", why: "Because <b>cake</b>" }, { json: false });
  assert.equal(plain.status, 400);
  assert.match(plain.body, /Enter a valid phone number/);
  assert.match(plain.body, /Because &lt;b&gt;cake&lt;\/b&gt;/, "kept, and escaped");
  assert.match(plain.body, /value="aisha@example.com"/);

  const ok = await join({}, { json: false });
  assert.equal(ok.status, 200);
  assert.match(ok.body, /You’re on <br>the waitlist\.[\s\S]*Thank you, Aisha/);
});

test("a friend's link counts once they confirm, and your own link never counts", async () => {
  await openWaitlist();
  await join();
  const aisha = await entryOf("aisha@example.com");
  await join({ email: "ben@example.com", phone: "012 222 2222", name: "Ben", ref: aisha.code });
  await join({ email: "aisha.r@example.com", phone: "012-345 6789", name: "Aisha again", ref: aisha.code });
  assert.equal((await entryOf("ben@example.com")).referred_by, aisha.id);
  assert.equal((await entryOf("aisha.r@example.com")).referred_by, null, "same phone: the same person");

  const entry = async () => (await loadWaitlistEntry(signedIn(), aisha.id))?.entry;
  assert.equal((await entry())?.referrals, 0, "an unconfirmed friend doesn't count yet");
  const ben = await entryOf("ben@example.com");
  const confirmed = await get(`/waitlist/confirm?w=${ben.id}&k=${ben.access_key}`);
  assert.equal(confirmed.status, 200);
  assert.match(confirmed.text, /You’re <br>confirmed\.[\s\S]*Thank you, Ben/);
  assert.match(confirmed.text, /data-confirmed="waitlist-01"/, "the script keeps this panel for when they come back");
  assert.doesNotMatch(confirmed.text, /Confirm my email/);
  assert.ok((await entryOf("ben@example.com")).confirmed_at);
  assert.equal((await entry())?.referrals, 1);

  const wrong = await get(`/waitlist/confirm?w=${ben.id}&k=nope`);
  assert.equal(wrong.status, 404);
});

/** A signup with nothing to say, for counting. */
const blank = {
  id: "",
  flavours: [],
  slices: 1,
  been: "",
  source: "",
  landing: "",
  confirmedAt: null,
  inviteId: null,
  pass: null,
  clientKey: null,
};

/** Signs up friends by someone's link, confirming the first few. @param {string} code @param {string[]} names */
async function bringFriends(code, names, confirmed = names.length, from = "") {
  for (const [i, name] of names.entries()) {
    const email = `${name.toLowerCase()}@example.com`;
    const phone = `019${String(ip).padStart(7, "0")}`;
    await join({ name, email, phone, ref: code, source: "friend" }, from ? { from } : {});
    const e = await entryOf(email);
    if (i < confirmed) await get(`/waitlist/confirm?w=${e.id}&k=${e.access_key}`);
  }
}

test("going from person to person follows the list she came from, over all its pages", async () => {
  await openWaitlist();
  for (let i = 0; i < 52; i++)
    await join({ name: `Person ${i}`, email: `p${i}@example.com`, phone: `012 ${String(2000000 + i)}` });
  const pages = await Promise.all(["1", "2"].map((page) => loadWaitlist(signedIn(), { page })));
  const listed = pages.flatMap((v) => ("rows" in v && v.rows ? v.rows.map((r) => r.id) : []));
  assert.equal(listed.length, 52);
  assert.deepEqual(await loadWaitlistOrder(signedIn(), {}), listed);

  const { id } = await entryOf("p7@example.com");
  assert.deepEqual(await loadWaitlistOrder(signedIn(), { q: "p7@example.com" }), [id]);
  await run(pickEntry, { waitlistId: "waitlist-01", id, pick: "-1" });
  assert.deepEqual(await loadWaitlistOrder(signedIn(), { show: "passed" }), [id]);
  assert.ok(!(await loadWaitlistOrder(signedIn(), { show: "review" })).includes(id));
});

test("referrers are listed by the friends who confirmed, with what each link brought", async () => {
  await openWaitlist();
  await join();
  await join({ name: "Ben", email: "ben@example.com", phone: "012 222 2222" });
  await join({ name: "Cara", email: "cara@example.com", phone: "012 333 3333", source: "friend" });
  const [aisha, ben] = [await entryOf("aisha@example.com"), await entryOf("ben@example.com")];
  // Aisha brought more, but Ben's have confirmed.
  await bringFriends(aisha.code, ["Dan", "Eve", "Fay", "Gil", "Hana"], 1, "10.9.9.9");
  await bringFriends(ben.code, ["Ina", "Jo"]);

  const v = await loadWaitlist(signedIn(), { show: "referrers" });
  assert.ok("rows" in v && v.rows);
  assert.deepEqual(
    v.rows.map((r) => [r.name, r.brought]),
    [
      ["Ben", { joined: 2, confirmed: 2, bought: 0, network: 1 }],
      ["Aisha Rahman", { joined: 5, confirmed: 1, bought: 0, network: 5 }],
    ],
  );
  assert.equal(v.counts.referrers, 2);
  assert.equal(v.stats.byLink, 7);
  const everyone = await loadWaitlist(signedIn(), {});
  assert.ok("rows" in everyone && everyone.rows);
  assert.equal(everyone.rows.length, 10);
  assert.ok(
    everyone.rows.every((r) => r.brought === null),
    "the other tabs show their answers",
  );

  const r = (await loadWaitlistInsights(signedIn()))?.referrals;
  assert.deepEqual(r && { ...r, top: r.top.map((e) => e.name) }, {
    joined: 7,
    share: 70,
    bought: 0,
    confirmed: 43,
    othersConfirmed: 0,
    withoutLink: 1,
    referrers: 2,
    top: ["Ben", "Aisha Rahman"],
  });

  const page = await loadWaitlistEntry(signedIn(), ben.id);
  assert.deepEqual(
    page?.friends.map((f) => [f.name, f.confirmed]),
    [
      ["Ina", true],
      ["Jo", true],
    ],
  );
  assert.equal((await loadWaitlistEntry(signedIn(), (await entryOf("ina@example.com")).id))?.referrer?.name, "Ben");

  const [route] = waitlistRawRoutes;
  const csv = await (await route.handle({ env, now: new Date(), params: ["waitlist-01"] })).text();
  const lines = csv.split("\r\n");
  assert.match(lines[0], /"Referred by","Friends joined","Friends pre-ordered"$/);
  assert.match(lines.find((l) => l.includes("ben@")) ?? "", /"","2","0"$/);
  assert.match(lines.find((l) => l.includes("ina@")) ?? "", /"Ben","0","0"$/);
});

test("signups are counted by the hour and the day in Malaysia, and stop at the close", async () => {
  const closesAt = "2027-01-07T23:59:00+08:00";
  /** @param {string} createdAt @param {string | null} [referredBy] */
  const at = (createdAt, referredBy = null) =>
    /** @type {import("../worker/waitlist/plan.js").Ranked} */ ({
      ...blank,
      createdAt: new Date(createdAt).toISOString(),
      referredBy,
    });
  const entries = [
    at("2026-12-31T23:30:00+08:00"),
    at("2027-01-02T00:10:00+08:00"),
    at("2027-01-02T09:59:59+08:00", "a friend"),
    at("2027-01-02T10:00:00+08:00"),
  ];
  const morning = insightsOf(entries, { closesAt }, new Date("2027-01-02T10:20:00+08:00"));
  assert.equal(morning.open, true);
  assert.equal(morning.hours.length, 24);
  assert.deepEqual(morning.hours.slice(-2), [
    { at: "2027-01-02T01:00:00.000Z", total: 1, part: 1 },
    { at: "2027-01-02T02:00:00.000Z", total: 1, part: 0 },
  ]);
  assert.equal(
    morning.hours.reduce((n, h) => n + h.total, 0),
    3,
    "the one from New Year's Eve is more than a day ago",
  );
  assert.deepEqual(morning.days, [
    { at: "2026-12-31", total: 1, part: 0 },
    { at: "2027-01-01", total: 0, part: 0 },
    { at: "2027-01-02", total: 3, part: 1 },
  ]);

  const later = insightsOf(entries, { closesAt }, new Date("2027-02-20T12:00:00+08:00"));
  assert.equal(later.open, false);
  assert.equal(later.days.at(-1)?.at, "2027-01-07");
  assert.equal(later.hours.at(-1)?.at, "2027-01-07T15:00:00.000Z", "11pm, the hour it closed in");

  const tagged = insightsOf([{ ...entries[0], landing: "threads /  / launch" }], { closesAt }, new Date(closesAt));
  assert.deepEqual(tagged.campaigns, [{ label: "threads / launch", count: 1, share: 100 }]);

  const none = insightsOf([], { closesAt }, new Date("2027-01-02T10:20:00+08:00"));
  assert.deepEqual(none.days, [{ at: "2027-01-02", total: 0, part: 0 }]);
  assert.equal(none.referrals.share, 0);
});

test("sales are counted by when they were paid and how long after the email, for each way in", () => {
  const popup = /** @type {import("../worker/domain/popup.js").Popup} */ ({
    status: "published",
    startsAt: "2027-01-17T14:00:00+08:00",
    cutoffAt: "2027-01-16T20:00:00+08:00",
  });
  const at = (/** @type {string} */ t) => new Date(`${t}+08:00`).toISOString();
  const [night, evening] = [at("2027-01-01T05:00:00"), at("2027-01-01T21:50:00")];
  /** @param {"list" | "waitlist" | "open"} way @param {string} paidAt @param {string | null} emailedAt */
  const sale = (way, paidAt, emailedAt, slices = 1) => ({
    way,
    paidAt: at(paidAt),
    sen: 3000 * slices,
    slices,
    emailedAt,
  });
  const from = {
    emailed: [
      ...Array.from({ length: 4 }, () => ({ way: /** @type {const} */ ("list"), emailedAt: night })),
      ...Array.from({ length: 10 }, () => ({ way: /** @type {const} */ ("waitlist"), emailedAt: evening })),
    ],
    sales: [
      sale("list", "2027-01-01T05:02:00", night),
      sale("list", "2027-01-01T17:30:00", night, 2),
      sale("list", "2027-01-01T18:00:00", null),
      sale("waitlist", "2027-01-01T21:56:00", evening),
      sale("waitlist", "2027-01-01T22:05:00", evening),
      sale("open", "2027-01-02T09:00:00", null),
    ],
  };
  const v = salesInsightsOf(from, popup, new Date("2027-01-02T09:30:00+08:00"));
  const { revenue, emails: told } = v;
  assert.deepEqual([revenue.totalSen, revenue.passes, revenue.slices, revenue.open], [21000, 6, 7, true]);
  assert.deepEqual(revenue.days, [
    { at: "2027-01-01", total: 18000, part: 6000 },
    { at: "2027-01-02", total: 3000, part: 0 },
  ]);
  assert.deepEqual(revenue.hours.at(-1), { at: "2027-01-02T01:00:00.000Z", total: 3000, part: 0 });
  assert.deepEqual(
    revenue.ways.map((w) => [w.label, w.count, w.share]),
    [
      ["Waitlist invitations", "RM60", 29],
      ["Priority list", "RM120", 57],
      ["General sale", "RM30", 14],
    ],
  );
  const [invited, list] = told.ways;
  assert.deepEqual([invited.sent, invited.bought, invited.share, invited.unsent], [10, 2, 20, 0]);
  assert.deepEqual([invited.fastestMs, invited.typicalMs], [6 * MIN, 10.5 * MIN]);
  assert.deepEqual([list.sent, list.bought, list.share, list.unsent], [4, 2, 50, 1], "one came without the email");
  assert.deepEqual(
    told.waits.filter((c) => c.total).map((c) => [c.at, c.total, c.part]),
    [
      ["Within 15 minutes", 2, 1],
      ["15 minutes to 1 hour", 1, 1],
      ["12 to 24 hours", 1, 0],
    ],
  );

  // Long after: the charts stop where pre-orders did, and still add up to everything when one was paid just after.
  from.sales.push(sale("open", "2027-01-16T20:04:00", null));
  const after = salesInsightsOf(from, popup, new Date("2027-03-01T12:00:00+08:00"));
  assert.equal(after.revenue.open, false);
  assert.equal(after.revenue.days.at(-1)?.at, "2027-01-16");
  assert.equal(
    after.revenue.days.reduce((n, d) => n + d.total, 0),
    after.revenue.totalSen,
  );

  const none = salesInsightsOf({ emailed: [], sales: [] }, popup, new Date("2027-01-02T09:30:00+08:00"));
  assert.deepEqual([none.revenue.passes, none.revenue.ways, none.emails.ways], [0, [], []]);
});

test("insights join each payment to the email that led to it", async () => {
  await earlyPopup();
  await openWaitlist({ popupId: "popup-02" });
  await threeSignups();
  const before = await loadWaitlistInsights(signedIn());
  assert.ok(before?.sales);
  assert.deepEqual([before.sales.revenue.totalSen, before.sales.emails.ways], [0, []]);

  await run(emailPriority, { popupId: "popup-02" });
  const [cara, first] = [await entryOf("cara@example.com"), await entryOf("first@example.com")];
  await run(invite, { waitlistId: "waitlist-01", ids: [cara.id, first.id] });
  const ago = (/** @type {number} */ ms) => new Date(Date.now() - ms).toISOString();
  await sql()
    .prepare("UPDATE notifications SET sent_at = ? WHERE kind = 'waitlist_invite'")
    .bind(ago(20 * MIN))
    .run();
  await sql()
    .prepare("UPDATE notifications SET sent_at = ? WHERE kind = 'priority_open'")
    .bind(ago(5 * HOUR))
    .run();

  const place = await sql().prepare("SELECT id FROM priority_list WHERE waitlist_entry_id IS NULL").first();
  const caras = { name: "Cara", email: "cara@example.com", phone: "018 888 8888" };
  const nadias = { name: "Nadia Z", email: "nadia@example.com", phone: "011-1111 1111" };
  const bought = await buy({ ...caras, invite: { w: cara.id, k: cara.access_key } });
  await pay(bought.body.orderId);
  await pay((await buy({ ...nadias, invite: { p: place.id } })).body.orderId);
  const unpaid = await buy({
    name: "First In",
    email: "first@example.com",
    phone: "011 1000 0001",
    invite: { w: first.id, k: first.access_key },
  });
  assert.equal(unpaid.status, 200, "still paying, so not sold yet");

  const v = (await loadWaitlistInsights(signedIn()))?.sales;
  assert.ok(v);
  assert.deepEqual([v.popup.title, v.revenue.totalSen, v.revenue.passes, v.revenue.slices], ["Pop-up №2", 12000, 2, 4]);
  assert.deepEqual(
    v.emails.ways.map((w) => [w.name, w.sent, w.bought, w.share, w.unsent]),
    [
      ["Waitlist invitations", 2, 1, 50, 0],
      ["Priority list", 1, 1, 100, 0],
    ],
  );
  assert.deepEqual(
    v.emails.waits.filter((c) => c.total).map((c) => [c.at, c.total, c.part]),
    [
      ["15 minutes to 1 hour", 1, 1],
      ["3 to 6 hours", 1, 0],
    ],
  );
  assert.equal(v.otherWays, 1, "Nadia is on the waitlist too, and came in by her place on the list");

  // A refunded pass is no longer revenue, as on the pop-up's own page.
  await sql().prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").bind(bought.body.orderId).run();
  assert.equal((await loadWaitlistInsights(signedIn()))?.sales?.revenue.totalSen, 6000);

  await openWaitlist({ popupId: null });
  assert.equal((await loadWaitlistInsights(signedIn()))?.sales, null);
});

test("after it closes nothing more lands", async () => {
  await openWaitlist({ opensIn: -5 * DAY, closesIn: -MIN });
  const closed = await join();
  assert.equal(closed.status, 409);
  assert.match((await get("/waitlist")).text, /The waitlist is closed/);
  assert.equal(await entryOf("aisha@example.com"), null);
});

test("once it has closed the page asks for nothing, and once pre-orders are over it offers the next pop-up", async () => {
  await earlyPopup("popup-02");
  await openWaitlist({ opensIn: -5 * DAY, closesIn: -MIN, popupId: "popup-02" });
  const choosing = (await get("/waitlist")).text;
  assert.match(choosing, /Entries are under review[\s\S]*What if I’m not invited\?/);
  assert.match(choosing, /content="The waitlist for [^"]+ is closed\."/);
  assert.doesNotMatch(choosing, /improve my chances|account\/news/);

  await sql()
    .prepare("UPDATE popups SET opens_at = ?, cutoff_at = ?")
    .bind(myt(Date.now() - HOUR), myt(Date.now() - MIN))
    .run();
  const over = (await get("/waitlist")).text;
  assert.match(over, /The waitlist is closed<[\s\S]*are finished\.[\s\S]*href="\/account\/news"/);
  assert.doesNotMatch(over, /under review|Invitations are sent|you order early|>FAQ<\/h2>/);

  await sql().prepare("UPDATE popups SET status = 'cancelled', cutoff_at = NULL").run();
  const off = (await get("/waitlist")).text;
  assert.match(off, /Pre-orders are finished\.[\s\S]*href="\/account\/news"/);
  assert.doesNotMatch(off, /under review|Invitations are sent/);
});

test("by invitation only: no email or page tells anyone the slices go on sale to everyone", async () => {
  const opens = hourFrom(Date.now() + 5 * HOUR);
  await earlyPopup("popup-02", { opensAt: myt(opens), cutoffAt: myt(opens + MIN), earlyHours: 48 });
  await openWaitlist({ popupId: "popup-02" });
  await join({ email: "a@example.com", phone: "0121111111" });
  await join({ email: "b@example.com", phone: "0122222222" });
  emails = [];
  await inviteNext(1);
  await runWaitlistSchedules(env, new Date(Date.now() + 3 * HOUR + MIN));
  await sql()
    .prepare("UPDATE waitlists SET closes_at = ?")
    .bind(myt(Date.now() - MIN))
    .run();
  await run(declineRest, { waitlistId: "waitlist-01" });
  const of = (/** @type {RegExp} */ subject) => emails.find((m) => subject.test(m.subject))?.text ?? "";
  assert.match(of(/^You're invited/), /by invitation only[\s\S]*open now, until/);
  assert.match(of(/^Your early access/), /After that, pre-orders close\./);
  assert.match(of(/^Not this time/), /next pop-up/i);
  for (const m of emails) assert.doesNotMatch(m.text, /to everyone|may still get/i);
  const page = (await get("/waitlist")).text;
  assert.match(
    page,
    /The waitlist is closed<[\s\S]*href="\/account\/news">Email me next time<[\s\S]*are by invitation only/,
  );
  assert.doesNotMatch(page, /on sale to everyone/);
});

test("“not this time” mentions slices only while some can be bought, and offers the next pop-up", async () => {
  await earlyPopup("popup-02");
  await openWaitlist({ popupId: "popup-02" });
  await join({ email: "a@example.com", phone: "0121111111", updates: "" });
  await join({ email: "b@example.com", phone: "0122222222", updates: "1" });
  await sql().prepare("UPDATE waitlist_entries SET confirmed_at = created_at").run();
  const told = async () => {
    await sql().prepare("DELETE FROM notifications WHERE kind = 'waitlist_regret'").run();
    await sql().prepare("UPDATE waitlist_entries SET declined_at = NULL").run();
    emails = [];
    await run(declineRest, { waitlistId: "waitlist-01" });
    assert.equal(emails.length, 2);
    return Object.fromEntries(emails.map((m) => [m.to, m.text]));
  };
  await sql()
    .prepare("UPDATE waitlists SET closes_at = ?")
    .bind(myt(Date.now() - MIN))
    .run();
  const open = await told();
  assert.match(open["a@example.com"], /pre-orders open to everyone/);
  assert.doesNotMatch(open["a@example.com"], /walk-ins/, "none are kept for them");
  await sql().prepare("UPDATE popups SET walkin_reserve = 1").run();
  assert.match((await told())["a@example.com"], /walk-ins can buy what's left/);

  await sql()
    .prepare("UPDATE popups SET walkin_reserve = 0, opens_at = ?, cutoff_at = ?")
    .bind(myt(Date.now() - HOUR), myt(Date.now() - MIN))
    .run();
  const over = await told();
  const { id, access_key: key } = await entryOf("a@example.com");
  for (const text of Object.values(over))
    assert.doesNotMatch(text, /may still get|pre-orders|walk-ins|slices are left/i);
  assert.ok(over["a@example.com"].includes(`/account/news?w=${id}&k=${key}`));
  assert.match(over["b@example.com"], /We'll email you when the next pop-up is announced/);
  assert.doesNotMatch(over["b@example.com"], /account\/news/, "she asked already");
});

// ---- Ranking, inviting and buying ----

/** Three signups: a stranger who joined first, someone from the last pop-up's priority list, and a thoughtful answer. */
async function threeSignups() {
  await join({ email: "first@example.com", phone: "011 1000 0001", name: "First In", been: "new" });
  const list = { name: "Nadia", phone: "+601111111111", email: "nadia@example.com", note: "" };
  await insertPriorityEntry(env.DB, list, new Date());
  await join({ email: "nadia@example.com", phone: "011-1111 1111", name: "Nadia Z", been: "popup" });
  const nadia = await entryOf("nadia@example.com");
  await get(`/waitlist/confirm?w=${nadia.id}&k=${nadia.access_key}`);
  await join({
    email: "cara@example.com",
    phone: "018 888 8888",
    name: "Cara",
    been: "cake",
    why: "We order her cakes for every family birthday and the pop-up was the one thing my daughter asked for.",
  });
}

test("the list ranks the priority list first, then a considered answer, then who joined first", async () => {
  await earlyPopup();
  await openWaitlist({ popupId: "popup-02" });
  await threeSignups();
  const v = await loadWaitlist(signedIn(), {});
  assert.ok("rows" in v && v.rows);
  assert.deepEqual(
    v.rows.map((r) => [r.rank, r.name]),
    [
      [1, "Nadia Z"],
      [2, "Cara"],
      [3, "First In"],
    ],
  );
  assert.equal(v.rows[0].priority, true);
  assert.equal(v.stats.joined, 3);
  assert.equal(v.plan.problem, null);
  assert.equal(v.popup?.poolLeft, 12);
  assert.deepEqual(v.plan.names, ["Cara", "First In"], "who the next invitations go to, in order");
  assert.deepEqual(v.plan.unconfirmed, [0, 1], "neither has confirmed their address");
  assert.equal(v.plan.suggestion, 2, "twelve left: both of those without a place on the priority list already");
  assert.equal(v.plan.spare, true, "and slices left over after them");
  const insights = await loadWaitlistInsights(signedIn());
  assert.deepEqual(insights?.flavours, [{ label: "Black Forest", count: 3, share: 100 }]);

  // Marina's shortlist puts First In at the top; "not this time" puts Nadia at the bottom.
  const first = await entryOf("first@example.com");
  const nadia = await entryOf("nadia@example.com");
  await run(pickEntry, { waitlistId: "waitlist-01", id: first.id, pick: "1" });
  await run(pickEntry, { waitlistId: "waitlist-01", id: nadia.id, pick: "-1" });
  const after = await loadWaitlist(signedIn(), {});
  assert.ok("rows" in after && after.rows);
  assert.deepEqual(
    after.rows.map((r) => r.name),
    ["First In", "Cara", "Nadia Z"],
  );
  const searched = await loadWaitlist(signedIn(), { q: "cara@" });
  assert.ok("rows" in searched && searched.rows);
  assert.deepEqual(
    searched.rows.map((r) => r.name),
    ["Cara"],
  );
});

test("a typed phone or email earns nothing until it's confirmed: it shows as a hint, and doesn't rank or block", async () => {
  await earlyPopup("popup-02", { opensAt: null, earlyHours: 0 });
  await openWaitlist({ popupId: "popup-02" });
  await insertPriorityEntry(env.DB, { name: "Nadia", phone: "+601111111111", email: "", note: "" }, new Date());
  await join({ email: "copycat@example.com", phone: "011-1111 1111", name: "Copycat" });
  const copycat = async () => (await loadWaitlistEntry(signedIn(), (await entryOf("copycat@example.com")).id))?.entry;
  assert.equal((await copycat())?.score, 0);
  assert.deepEqual((await copycat())?.hints, ["May be on the priority list"]);

  // Someone else buys with her phone: she can still be invited.
  const other = await buy({ email: "other@example.com", phone: "011-1111 1111", name: "Other" });
  assert.equal(other.status, 200, other.body.error);
  await pay(other.body.orderId);
  assert.equal((await copycat())?.canInvite, true);
  assert.deepEqual((await copycat())?.hints, ["May be on the priority list", "May have pre-ordered"]);
});

test("an invitation can be taken back once the pass it bought is cancelled", async () => {
  await earlyPopup();
  await openWaitlist({ popupId: "popup-02" });
  await join();
  const { id, access_key } = await entryOf("aisha@example.com");
  await run(invite, { waitlistId: "waitlist-01", ids: [id] });
  const bought = await buy({ invite: { w: id, k: access_key } });
  await pay(bought.body.orderId);
  assert.match((await run(revoke, { id })).error ?? "", /already been used/);
  await sql().prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").bind(bought.body.orderId).run();
  assert.match((await run(revoke, { id })).to ?? "", /invite_revoked/);
  assert.equal((await buy({ invite: { w: id, k: access_key } })).status, 403);
});

test("invitations: refused until the pop-up can take early pre-orders", async () => {
  await earlyPopup("popup-02", { earlyHours: 0 });
  await openWaitlist({ popupId: null });
  await threeSignups();
  const noPopup = await inviteNext(1);
  assert.match(noPopup.error, /No linked pop-up/);

  await run(saveWaitlist, {
    waitlistId: "waitlist-01",
    title: "Pop-up №2",
    opensDate: new Date(Date.now() - DAY + 8 * HOUR).toISOString().slice(0, 10),
    opensTime: "00:00",
    closesDate: new Date(Date.now() + 8 * HOUR).toISOString().slice(0, 10),
    closesTime: "23:59",
    popupId: "popup-02",
    flavours: "Black Forest\nMango & Cream",
  });
  assert.equal((await sql().prepare("SELECT popup_id FROM waitlists").first()).popup_id, "popup-02");
  const noEarly = await inviteNext(1);
  assert.match(noEarly.error, /Early access isn't configured/);
  assert.equal((await sql().prepare("SELECT COUNT(*) AS n FROM priority_list").first()).n, 1, "only Nadia's own place");
});

test("an invitee buys in early access with their link; nobody else can, and the invitation is for this pop-up only", async () => {
  await earlyPopup("popup-02");
  await earlyPopup("popup-03", { title: "Pop-up №3" });
  await openWaitlist({ popupId: "popup-02" });
  await threeSignups();

  // Nadia has a place on the priority list, so inviting by count skips her: Marina ticks her to invite her as well.
  const ids = [(await entryOf("cara@example.com")).id, (await entryOf("nadia@example.com")).id];
  const result = await run(invite, { waitlistId: "waitlist-01", ids });
  assert.ok("to" in result, JSON.stringify(result));
  assert.match(result.to, /m=invited/);
  const cara = await entryOf("cara@example.com");
  const invites = (
    await sql().prepare("SELECT * FROM priority_list WHERE waitlist_entry_id IS NOT NULL ORDER BY name").all()
  ).results;
  assert.deepEqual(
    invites.map((p) => [p.name, p.popup_id]),
    [
      ["Cara", "popup-02"],
      ["Nadia Z", "popup-02"],
    ],
  );
  assert.equal((await listPriority(env.DB, new Date())).length, 1, "invitations stay off Marina's priority list");

  const [mail] = mailsTo("cara@example.com", /invit/i);
  assert.ok(mail, "the invitation went straight away");
  const link = `/popups/popup-02?w=${cara.id}&k=${cara.access_key}`;
  assert.ok(mail.text.includes(`${ORIGIN}${link}`), mail.text);

  // The link fills in her details on the pop-up's page.
  const pageUrl = new URL(`${ORIGIN}${link}`);
  const page = await popupRoutes(new Request(pageUrl), env, ctx, pageUrl);
  const html = await page?.text();
  assert.match(html ?? "", /You’re invited, Cara/);
  assert.match(html ?? "", /data-invitee=/);
  const forged = new URL(`${ORIGIN}/popups/popup-02?w=${cara.id}&k=wrong`);
  assert.doesNotMatch(
    (await (await popupRoutes(new Request(forged), env, ctx, forged))?.text()) ?? "",
    /You’re invited/,
  );

  const stranger = await buy({ email: "first@example.com", phone: "011 1000 0001", name: "First In" });
  assert.equal(stranger.status, 403, "not invited: waits for everyone's turn");
  const elsewhere = await buy({ popupId: "popup-03", email: "cara@example.com", phone: "018 888 8888", name: "Cara" });
  assert.equal(elsewhere.status, 403, "the invitation is for Pop-up №2 only");

  const cares = { email: "cara@example.com", phone: "018 888 8888", name: "Cara" };
  assert.equal((await buy(cares)).status, 403, "her details without her link are no proof it's her");
  const badLink = await buy({ ...cares, invite: { w: cara.id, k: "wrong" } });
  assert.equal(badLink.status, 403);
  const invite2 = { w: cara.id, k: cara.access_key };
  assert.equal((await buy({ ...cares, popupId: "popup-03", invite: invite2 })).status, 403, "nor at another pop-up");
  const bought = await buy({ ...cares, invite: invite2 });
  assert.equal(bought.status, 200, bought.body.error);
  const caraInvite = invites.find((p) => p.name === "Cara");
  assert.equal(
    (await sql().prepare("SELECT priority_id FROM orders WHERE id = ?").bind(bought.body.orderId).first()).priority_id,
    caraInvite.id,
  );
  await pay(bought.body.orderId);

  const v = await loadWaitlist(signedIn(), { show: "bought" });
  assert.ok("rows" in v && v.rows);
  assert.deepEqual(
    v.rows.map((r) => [r.name, r.pass?.state]),
    [["Cara", "bought"]],
  );
  assert.equal(v.stats.bought, 1);
  assert.equal(v.popup?.poolLeft, 10);
  assert.equal(v.stats.invited, 2);
  assert.equal(v.stats.inviteSent, 2, "both invitation emails went with the button's first batch");

  // Opening the invitation again after paying leads to the pass, not to a second pre-order with her details filled in.
  const reopened = await popupRoutes(new Request(pageUrl), env, ctx, pageUrl);
  const paidHtml = (await reopened?.text()) ?? "";
  assert.match(paidHtml, /Pre-order confirmed/);
  assert.match(paidHtml, new RegExp(`/pass/${bought.body.orderId}\\?k=`));
  assert.doesNotMatch(paidHtml, /id="pop-form"|has-bar|Select a slice above/);

  // Nadia hasn't bought: her page carries her own invitation link, ready to copy or send on WhatsApp.
  const nadiaPage = await loadWaitlistEntry(signedIn(), (await entryOf("nadia@example.com")).id);
  const nadiaRow = await entryOf("nadia@example.com");
  assert.equal(nadiaPage?.invite?.url, `${ORIGIN}/popups/popup-02?w=${nadiaRow.id}&k=${nadiaRow.access_key}`);
  assert.match(nadiaPage?.invite?.message ?? "", /^Hi Nadia Z, here's your invitation to pre-order at Pop-up №2: /);
  assert.equal((await loadWaitlistEntry(signedIn(), (await entryOf("first@example.com")).id))?.invite, null);

  // A used invitation stays; an unused one can be taken back, and then it no longer gets anyone in.
  const used = await run(revoke, { id: cara.id });
  assert.match(used.error, /already been used/);
  const nadia = await entryOf("nadia@example.com");
  assert.ok("to" in (await run(revoke, { id: nadia.id })));
  assert.equal(
    (await sql().prepare("SELECT COUNT(*) AS n FROM priority_list WHERE waitlist_entry_id = ?").bind(nadia.id).first())
      .n,
    0,
  );
  const place = await sql().prepare("SELECT id FROM priority_list WHERE waitlist_entry_id IS NULL").first();
  const nadiaBuys = await buy({
    email: "nadia@example.com",
    phone: "011-1111 1111",
    name: "Nadia Z",
    invite: { p: place.id },
  });
  assert.equal(nadiaBuys.status, 200, "her own priority-list place still gets her in");

  // Inviting twice invites nobody twice.
  const again = await run(invite, { waitlistId: "waitlist-01", ids: [cara.id] });
  assert.match(again.to ?? "", /m=invited_already/);
});

test("the cron sends invitations in batches, reminds in the last hours, and sends 'not this time' once closed", async () => {
  await earlyPopup("popup-02", { opensAt: myt(hourFrom(Date.now() + 6 * HOUR)) });
  await openWaitlist({ popupId: "popup-02" });
  const { batch } = SHARES.waitlist;
  for (let i = 0; i < batch + 5; i++)
    await join({ email: `p${i}@example.com`, phone: `011 2000 ${String(i).padStart(4, "0")}`, name: `Person ${i}` });
  emails = [];

  // Invite all but three: the button sends a first batch, the cron the rest, and nobody hears twice.
  const result = await inviteNext(batch + 2);
  assert.ok("to" in result, JSON.stringify(result));
  const invitations = () => emails.filter((m) => /invit/i.test(m.subject)).length;
  assert.equal(invitations(), batch, "one batch from the button");
  await runWaitlistSchedules(env, new Date());
  assert.equal(invitations(), batch + 2);
  await runWaitlistSchedules(env, new Date());
  assert.equal(invitations(), batch + 2, "a second run sends nothing again");

  // Three hours on, early access ends within 12 hours: the invitees who haven't bought get one reminder.
  const later = new Date(Date.now() + 3 * HOUR + MIN);
  emails = [];
  await runWaitlistSchedules(env, later);
  await runWaitlistSchedules(env, new Date(later.getTime() + 10 * MIN));
  const reminded = new Set(emails.map((m) => m.to));
  assert.equal(emails.length, batch + 2, "one reminder each, across runs");
  assert.equal(reminded.size, batch + 2);

  // "Not this time" only after the close, and only to the three not invited.
  const early = await run(declineRest, { waitlistId: "waitlist-01" });
  assert.match(early.error, /only be sent after the waitlist closes/);
  await sql()
    .prepare("UPDATE waitlists SET closes_at = ?")
    .bind(myt(Date.now() - MIN))
    .run();
  emails = [];
  const done = await run(declineRest, { waitlistId: "waitlist-01" });
  assert.ok("to" in done, JSON.stringify(done));
  const uninvited = (
    await sql()
      .prepare(
        "SELECT email FROM waitlist_entries e WHERE NOT EXISTS (SELECT 1 FROM priority_list p WHERE p.waitlist_entry_id = e.id) ORDER BY email",
      )
      .all()
  ).results.map((/** @type {{ email: string }} */ r) => r.email);
  assert.equal(uninvited.length, 3);
  assert.deepEqual(emails.map((m) => m.to).sort(), uninvited);
  await runWaitlistSchedules(env, new Date());
  assert.equal(emails.length, 3, "and only once");
  assert.ok(emails.every((m) => !/invit/i.test(m.subject)));
});

test("invited before early access opens: the email waits until its link works, then goes, and holds up nothing else", async () => {
  const opens = hourFrom(Date.now() + 30 * HOUR);
  await earlyPopup("popup-02", { opensAt: myt(opens), earlyHours: 12 });
  await openWaitlist({ popupId: "popup-02" });
  const { batch } = SHARES.waitlist;
  for (let i = 0; i < batch + 5; i++)
    await join({ email: `p${i}@example.com`, phone: `011 2000 ${String(i).padStart(4, "0")}`, name: `Person ${i}` });
  emails = [];

  const result = await inviteNext(batch);
  assert.match(result.to ?? "", /m=invited_later/);
  await runWaitlistSchedules(env, new Date());
  assert.deepEqual(emails, [], "nobody is sent a link that doesn't work yet");
  const from = new Date(opens - 12 * HOUR);
  const v = await loadWaitlist(signedIn(), {});
  assert.ok("plan" in v && v.plan);
  assert.equal(v.plan.emailsFrom, from.toISOString());
  const drawn = (await loadPopupEmails(signedIn(), "popup-02"))?.emails.find((e) => e.kind === "waitlist_invite");
  assert.match(drawn?.html ?? "", /Your early access is open now/, "the preview reads as it will when it goes");

  // As many invitations wait as one run sends, and "not this time" still goes.
  await sql()
    .prepare("UPDATE waitlists SET closes_at = ?")
    .bind(myt(Date.now() - MIN))
    .run();
  await run(declineRest, { waitlistId: "waitlist-01" });
  assert.equal(emails.length, 5);
  assert.ok(emails.every((m) => /^Not this time/.test(m.subject)));

  emails = [];
  await runWaitlistSchedules(env, new Date(from.getTime() - MIN));
  assert.equal(emails.length, 0);
  await sendInvitesAt(from);
  await sendInvitesAt(new Date(from.getTime() + 10 * MIN));
  assert.equal(emails.length, batch, "every invitation, and no reminder on its heels");
  assert.ok(emails.every((m) => /^You're invited/.test(m.subject) && /open now, until/.test(m.text)));

  // The reminder counts from the email, not from when Marina invited them.
  emails = [];
  await runWaitlistSchedules(env, new Date(from.getTime() + 3 * HOUR + 11 * MIN));
  assert.equal(emails.filter((m) => /ends/.test(m.subject)).length, batch);
});

test("an invitation not used within a day stops counting as spoken for, and the morning digest says who to invite", async () => {
  // Early access from 8pm on a Friday to 8pm on the Sunday, with six slices.
  const friday = Date.parse("2030-01-11T20:00:00+08:00");
  const flavours = [{ slug: "black-forest", name: "Black Forest", stock: 6 }];
  const start = myt(friday + 20 * DAY);
  await earlyPopup("popup-02", {
    startsAt: start,
    endsAt: myt(friday + 20 * DAY + 3 * HOUR),
    opensAt: myt(friday + 2 * DAY),
    perPersonMax: 1,
    flavours,
  });
  await openWaitlist({ popupId: "popup-02" });
  for (let i = 0; i < 10; i++)
    await join({ email: `p${i}@example.com`, phone: `011 2000 000${i}`, name: `Person ${i}` });
  const digestAt = async (/** @type {number} */ t) => {
    emails = [];
    await runSchedules(env, new Date(t));
    return emails.find((m) => m.to === ADMIN && /POP-UP №2 WAITLIST/.test(m.text))?.text ?? "";
  };
  const closes = async (/** @type {number} */ t) =>
    void (await sql()
      .prepare("UPDATE waitlists SET opens_at = ?, closes_at = ?")
      .bind(myt(t - 9 * DAY), myt(t))
      .run());

  await closes(friday - 10 * HOUR);
  const thursday = await digestAt(friday - 36 * HOUR);
  assert.match(thursday, /10 people/);
  assert.doesNotMatch(thursday, /Invite the next/, "still open: more people may join");
  assert.match(
    await digestAt(friday - 10 * HOUR + MIN),
    /6 slices not spoken for yet\. Invite the next 6 people before everyone can order, Sunday 13 January, 8pm\./,
  );

  await inviteNext(6, new Date(friday - 9 * HOUR));
  await sendInvitesAt(new Date(friday));
  const saturday = await digestAt(friday + 12 * HOUR);
  assert.match(saturday, /6 invited · 0 pre-ordered/);
  assert.doesNotMatch(saturday, /Invite the next/, "they have had one night to answer");
  assert.match(await digestAt(friday + 36 * HOUR), /6 slices not spoken for yet\. Invite the next 4 people/);
  const v = await loadWaitlist(signedIn(new Date(friday + 36 * HOUR)), {});
  assert.ok("plan" in v && v.plan);
  assert.deepEqual([v.plan.unclaimed, v.plan.suggestion], [6, 4], "the waitlist page says the same");
});

test("once early access has sold every slice, nobody is invited or reminded to choose from nothing", async () => {
  const one = [{ slug: "black-forest", name: "Black Forest", stock: 1 }];
  await earlyPopup("popup-02", { opensAt: myt(hourFrom(Date.now() + 6 * HOUR)), flavours: one });
  await openWaitlist({ popupId: "popup-02" });
  for (const [i, name] of ["Ben", "Cara", "Dee"].entries())
    await join({ email: `${name}@example.com`, phone: `011 2000 000${i}`, name });
  await inviteNext(2);
  const invited = (await sql().prepare("SELECT waitlist_entry_id AS id FROM priority_list").all()).results;
  const keys = await sql()
    .prepare("SELECT id, access_key FROM waitlist_entries WHERE id = ?")
    .bind(invited[0].id)
    .first();
  const bought = await buy({
    lines: [{ slug: "black-forest", qty: 1 }],
    invite: { w: keys.id, k: keys.access_key },
  });
  assert.equal(bought.status, 200, bought.body.error);
  await pay(bought.body.orderId);

  emails = [];
  const refused = await inviteNext(1);
  assert.match(refused.error ?? "", /is sold out/);
  await runWaitlistSchedules(env, new Date(Date.now() + 3 * HOUR + MIN));
  assert.deepEqual(emails, []);
});

test("a cancelled pop-up is news to invitees who hadn't paid, once, and an invitation to the next one still goes", async () => {
  await earlyPopup("popup-02", { opensAt: myt(hourFrom(Date.now() + 6 * HOUR)) });
  await openWaitlist({ popupId: "popup-02" });
  await join({ email: "paid@example.com", phone: "011-2000 0001", name: "Paid Up" });
  await join({ email: "waiting@example.com", phone: "011-2000 0002", name: "Still Waiting" });
  await join({ email: "uninvited@example.com", phone: "011-2000 0003", name: "Not Invited" });
  const ids = [(await entryOf("paid@example.com")).id, (await entryOf("waiting@example.com")).id];
  assert.ok("to" in (await run(invite, { waitlistId: "waitlist-01", ids })));
  const paidUp = await entryOf("paid@example.com");
  const theirs = { invite: { w: paidUp.id, k: paidUp.access_key } };
  assert.equal(
    (await buy({ email: "paid@example.com", phone: "011-2000 0001", name: "Paid Up", ...theirs })).status,
    200,
  );
  await sql().prepare("UPDATE orders SET status = 'paid', paid_at = ?").bind(new Date().toISOString()).run();

  await sql().prepare("UPDATE popups SET status = 'cancelled' WHERE id = 'popup-02'").run();
  emails = [];
  await runWaitlistSchedules(env, new Date());
  await runWaitlistSchedules(env, new Date());
  assert.deepEqual(
    emails.map((m) => m.to),
    ["waiting@example.com"],
    "whoever paid hears about their refund instead",
  );
  assert.match(emails[0].subject, /is cancelled$/);
  assert.match(emails[0].text, /You haven't paid for anything/);

  // Marina links another pop-up and invites them again: that invitation goes, and could be called off in its turn.
  await earlyPopup("popup-03", { opensAt: myt(hourFrom(Date.now() + 6 * HOUR)) });
  await sql().prepare("UPDATE waitlists SET popup_id = 'popup-03'").run();
  emails = [];
  assert.ok("to" in (await run(invite, { waitlistId: "waitlist-01", ids: [ids[1]] })));
  assert.equal(mailsTo("waiting@example.com", /invited/).length, 1);
  await sql().prepare("UPDATE popups SET status = 'cancelled' WHERE id = 'popup-03'").run();
  emails = [];
  await runWaitlistSchedules(env, new Date());
  assert.equal(mailsTo("waiting@example.com", /is cancelled$/).length, 1);
});

test("the export is ranked, opens in a spreadsheet, and never runs a formula", async () => {
  await openWaitlist();
  await join({ name: "=HYPERLINK(1)", why: 'Say "hi"' });
  const v = await loadWaitlistEntry(signedIn(), (await entryOf("aisha@example.com")).id);
  assert.ok(v);
  const csv = waitlistCsv([{ ...v.entry, rank: 1 }]);
  assert.ok(csv.startsWith('\ufeff"Rank"'));
  assert.match(csv, /"'=HYPERLINK\(1\)"/);
  assert.match(csv, /"Say ""hi"""/);
  // Opened with another separator, a cell can start in the middle of an answer.
  const split = waitlistCsv([{ ...v.entry, why: "cake;=1+1\n@SUM(1)", updates: true, confirmedAt: null, rank: 1 }]);
  assert.ok(split.includes("cake;'=1+1\n'@SUM(1)"));
  assert.doesNotMatch(split, /"Yes"/, "a stranger could have ticked the box");
});

test("the export gives its times in Malaysia, and is named for the day there", async () => {
  await openWaitlist();
  await join();
  const { id } = await entryOf("aisha@example.com");
  const at = new Date("2027-01-01T00:20:00+08:00");
  await sql().prepare("UPDATE waitlist_entries SET created_at = ? WHERE id = ?").bind(at.toISOString(), id).run();
  const [route] = waitlistRawRoutes;
  const response = await route.handle({ env, now: at, params: ["waitlist-01"] });
  assert.match(response.headers.get("content-disposition") ?? "", /waitlist-01-2027-01-01\.csv/);
  assert.match(await response.text(), /"2027-01-01 00:20"/);
});

test("inviting the next few again, after an answer that never came, invites nobody new", async () => {
  await earlyPopup("popup-02");
  await openWaitlist({ popupId: "popup-02" });
  for (let i = 0; i < 4; i++)
    await join({ email: `p${i}@example.com`, phone: `011 2000 000${i}`, name: `Person ${i}` });
  const v = await loadWaitlist(signedIn(), {});
  assert.ok("plan" in v && v.plan);
  const press = { waitlistId: "waitlist-01", which: "next", ids: v.plan.ids.slice(0, 2) };
  assert.match((await run(invite, press)).to ?? "", /m=invited(&|$)/);
  assert.match((await run(invite, press)).to ?? "", /m=invited_already/, "it says so, on a page that's up to date");
  const now = await loadWaitlist(signedIn(), {});
  assert.ok("plan" in now && now.plan);
  assert.equal(now.stats.invited, 2);
  assert.deepEqual(now.plan.ids, v.plan.ids.slice(2), "the other two are still to invite");

  // One of them invited from their own page meanwhile: the rest of the batch still goes.
  assert.match((await run(invite, { ...press, ids: v.plan.ids.slice(1, 3) })).to ?? "", /m=invited(&|$)/);
  assert.match(
    (await run(invite, { waitlistId: "waitlist-01", which: "next" })).error ?? "",
    /Select at least one entry to invite/,
  );
});

// ---- Inviting someone to order now, before early access ----

/** An invitee's own page of the pop-up, their checkout, and what the page asks as they type. */
const withInvite = async (/** @type {string} */ email) => {
  const e = await entryOf(email);
  const who = { name: e.name, email: e.email, phone: e.phone, invite: { w: e.id, k: e.access_key } };
  return {
    id: e.id,
    page: () => popupHtml(`/popups/popup-02?w=${e.id}&k=${e.access_key}`),
    buy: () => buy({ ...who, lines: [{ slug: "black-forest", qty: 1 }] }),
    early: async () => {
      const url = new URL(`${ORIGIN}/api/popup-early`);
      const body = JSON.stringify({ popupId: "popup-02", ...who });
      const headers = { origin: ORIGIN, "content-type": "application/json" };
      return (await popupRoutes(new Request(url, { method: "POST", body, headers }), env, ctx, url))?.json();
    },
  };
};
/** @param {string[]} emails @param {string} how @param {Date} [now] */
const inviteBy = async (emails, how, now) => {
  const ids = await Promise.all(emails.map(async (email) => (await entryOf(email)).id));
  return run(actOnTicked, { waitlistId: "waitlist-01", ids, do: how }, now);
};
const people = async (/** @type {string[]} */ ...names) => {
  for (const [i, name] of names.entries())
    await join({ email: `${name.toLowerCase()}@example.com`, phone: `011 2000 000${i}`, name });
  emails = [];
};
const accountOf = async (/** @type {string} */ email) => {
  const url = new URL(`${ORIGIN}/account`);
  const headers = { cookie: await accountCookie(env.DB, email) };
  return (await (await accountRoutes(new Request(url, { headers }), env, ctx, url))?.text()) ?? "";
};

test("invited now: emailed at once and can order days before early access, while the others invited wait", async () => {
  await announced();
  await openWaitlist({ popupId: "popup-02" });
  await people("Ben", "Cara", "Dee");

  assert.match((await inviteBy(["cara@example.com"], "invite")).to ?? "", /m=invited_later/);
  assert.match((await inviteBy(["ben@example.com"], "invite_now")).to ?? "", /m=invited_now/);
  assert.deepEqual(
    emails.map((m) => m.to),
    ["ben@example.com"],
    "only Ben hears",
  );
  assert.match(emails[0].text, /Your early access is open now, until/);
  assert.match(emails[0].text, /invited 1 of the 3 people/, "Cara's can still be revoked, so it isn't counted");
  await runWaitlistSchedules(env, new Date());
  assert.equal(emails.length, 1, "and only once");

  const [ben, cara, dee] = await Promise.all(["ben", "cara", "dee"].map((name) => withInvite(`${name}@example.com`)));
  const his = await ben.page();
  assert.match(his, /You’re invited, Ben/);
  assert.match(his, /data-phase="early" data-for-list/, "his page stays put as it refreshes its counts");
  assert.match(his, /id="pop-form"/);
  assert.match(await accountOf("ben@example.com"), /You’re invited[\s\S]*Choose slices/);
  assert.equal((await ben.early())?.early, true);

  // Nothing changes for Cara, who isn't told, or for anyone else.
  assert.doesNotMatch(await cara.page(), /id="pop-form"/);
  assert.doesNotMatch(await accountOf("cara@example.com"), /You’re invited/);
  assert.equal((await cara.early())?.early, false);
  assert.deepEqual([(await cara.buy()).status, (await dee.buy()).status], [409, 409]);
  assert.match(await popupHtml("/popups/popup-02"), /data-phase="upcoming"[\s\S]*Join the waitlist/);
  assert.equal((await popupState("popup-02")).listOnly, false);

  const bought = await ben.buy();
  assert.equal(bought.status, 200, bought.body.error);
  await pay(bought.body.orderId);
  assert.match(await ben.page(), /Pre-order confirmed/);

  const v = await loadWaitlist(signedIn(), {});
  assert.ok("plan" in v && v.plan);
  assert.deepEqual([v.stats.invited, v.stats.scheduled, v.stats.inviteSent, v.stats.bought], [2, 1, 1, 1]);
  assert.deepEqual([v.counts.scheduled, v.counts.invited, v.counts.bought], [1, 0, 1]);
  assert.deepEqual(v.plan.scheduled, [cara.id]);
  assert.equal(v.popup?.invitesOpen, true);
});

test("someone invited for early access can be invited now instead, and is emailed once", async () => {
  await announced();
  await openWaitlist({ popupId: "popup-02" });
  await people("Ben", "Cara", "Dee");
  await inviteBy(["ben@example.com", "cara@example.com"], "invite");
  const ben = await withInvite("ben@example.com");
  const before = await loadWaitlistEntry(signedIn(), ben.id);
  assert.deepEqual([before?.entry.scheduled, before?.entry.canOpen, before?.entry.canInvite], [true, true, false]);

  // Ticked with someone not invited yet: both can order now.
  assert.match((await inviteBy(["ben@example.com", "dee@example.com"], "invite_now")).to ?? "", /m=invited_now/);
  assert.deepEqual(emails.map((m) => m.to).sort(), ["ben@example.com", "dee@example.com"]);
  assert.match((await inviteBy(["ben@example.com", "dee@example.com"], "invite_now")).to ?? "", /m=invited_already/);
  assert.match((await inviteBy(["ben@example.com"], "invite")).to ?? "", /m=invited_already/, "nor put back to wait");
  const after = await loadWaitlistEntry(signedIn(), ben.id);
  assert.deepEqual([after?.entry.scheduled, after?.entry.canOpen], [false, false]);
  assert.equal((await ben.buy()).status, 200);

  // When early access opens, Cara hears, and nobody hears again.
  emails = [];
  const from = new Date(Date.parse((await popupState("popup-02")).earlyFrom));
  await sendInvitesAt(from);
  assert.deepEqual(
    emails.map((m) => m.to),
    ["cara@example.com"],
  );
});

test("an invitation to order now can be revoked, and takes none of the slices reserved for the priority list", async () => {
  await announced({
    flavours: [{ slug: "black-forest", name: "Black Forest", stock: 2 }],
    perPersonMax: 1,
    listReserve: 1,
  });
  await openWaitlist({ popupId: "popup-02" });
  await people("Ben", "Cara", "Dee");
  await inviteBy(["ben@example.com", "cara@example.com", "dee@example.com"], "invite_now");
  const [ben, cara, dee] = await Promise.all(["ben", "cara", "dee"].map((name) => withInvite(`${name}@example.com`)));

  assert.match((await run(revoke, { id: ben.id })).to ?? "", /m=invite_revoked/);
  assert.equal((await ben.buy()).status, 409);
  assert.doesNotMatch(await ben.page(), /You’re invited|id="pop-form"/);

  assert.equal((await cara.buy()).status, 200);
  const refused = await dee.buy();
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /reserved for the priority list/);
  assert.match((await inviteBy(["ben@example.com"], "invite_now")).error ?? "", /reserved for the priority list/);
});

test("nobody is invited once the slices have gone before early access opens, and an invitee isn't excluded", async () => {
  await announced({ flavours: [{ slug: "black-forest", name: "Black Forest", stock: 1 }], perPersonMax: 1 });
  await openWaitlist({ popupId: "popup-02" });
  await people("Ben", "Cara");
  await inviteBy(["ben@example.com"], "invite_now");
  assert.match((await inviteBy(["ben@example.com"], "pass")).error ?? "", /active invitations/);
  const bought = await (await withInvite("ben@example.com")).buy();
  await pay(bought.body.orderId);
  for (const how of ["invite", "invite_now"])
    assert.match((await inviteBy(["cara@example.com"], how)).error ?? "", /is sold out/);
});

test("signups go twelve months after their waitlist closed, with their emails' ledger rows", async () => {
  await openWaitlist();
  await join();
  assert.equal((await removePersonalData(env.DB, new Date())).waitlist, 0, "kept while the waitlist is recent");
  await sql()
    .prepare("UPDATE waitlists SET closes_at = ?")
    .bind(new Date(Date.now() - 400 * DAY).toISOString())
    .run();
  const removed = await removePersonalData(env.DB, new Date());
  assert.equal(removed.waitlist, 1);
  assert.equal((await sql().prepare("SELECT COUNT(*) AS n FROM waitlist_entries").first()).n, 0);
  assert.equal(
    (await sql().prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind LIKE 'waitlist_%'").first()).n,
    0,
  );
});

test("ticked people can be shortlisted together, even before invitations can go", async () => {
  await openWaitlist({ popupId: null });
  await threeSignups();
  const ids = [(await entryOf("first@example.com")).id, (await entryOf("cara@example.com")).id];
  const done = await run(actOnTicked, { waitlistId: "waitlist-01", do: "shortlist", ids });
  assert.ok(done.to?.includes("m=shortlisted"), JSON.stringify(done));
  const v = await loadWaitlist(signedIn(), {});
  assert.ok("rows" in v && v.rows);
  assert.deepEqual(
    v.rows.map((r) => [r.name, r.pick]),
    [
      ["Cara", 1],
      ["First In", 1],
      ["Nadia Z", 0],
    ],
  );
  const aside = await run(actOnTicked, { waitlistId: "waitlist-01", do: "pass", ids: [ids[0]] });
  assert.ok(aside.to?.includes("m=set_aside"), JSON.stringify(aside));
  assert.equal((await entryOf("first@example.com")).pick, -1);
  const refused = await run(actOnTicked, { waitlistId: "waitlist-01", do: "invite", ids });
  assert.match(refused.error ?? "", /No linked pop-up/, "inviting still waits for the pop-up");
  assert.equal(
    (await sql().prepare("SELECT COUNT(*) AS n FROM priority_list WHERE waitlist_entry_id IS NOT NULL").first()).n,
    0,
  );
});

test("the morning digest carries the waitlist while it's open and a week after, once anyone has joined", async () => {
  await openWaitlist();
  assert.equal(await waitlistDigest(env.DB, new Date()), null, "nobody yet: nothing to say");
  await join();
  await join({ email: "ben@example.com", phone: "012 222 2222", name: "Ben" });
  await sql()
    .prepare("UPDATE waitlist_entries SET created_at = ? WHERE email = 'aisha@example.com'")
    .bind(new Date(Date.now() - 2 * DAY).toISOString())
    .run();
  const w = await waitlistDigest(env.DB, new Date());
  assert.deepEqual(w, { title: "Pop-up №2", open: true, total: 2, lastDay: 1, invited: 0, bought: 0 });
  assert.ok(w);
  const telegram = morningDigestTelegram([], ORIGIN, w);
  assert.match(telegram, /<b>Pop-up №2 waitlist<\/b>\n2 people \(\+1 since yesterday\)/);
  const mail = morningDigest([], ORIGIN, w);
  assert.match(mail.text, /POP-UP №2 WAITLIST/);
  assert.match(mail.text, /2 people \(\+1 since yesterday\)/);

  await sql()
    .prepare("UPDATE waitlists SET closes_at = ?")
    .bind(new Date(Date.now() - 6 * DAY).toISOString())
    .run();
  assert.equal((await waitlistDigest(env.DB, new Date()))?.open, false);
  await sql()
    .prepare("UPDATE waitlists SET closes_at = ?")
    .bind(new Date(Date.now() - 8 * DAY).toISOString())
    .run();
  assert.equal(await waitlistDigest(env.DB, new Date()), null, "a week after closing it drops out");
});

// ---- Closing it, its limit, and people who missed out before ----

const closesAt = async () =>
  String((await sql().prepare("SELECT closes_at FROM waitlists WHERE id = 'waitlist-01'").first()).closes_at);
const someone = (/** @type {number} */ n) => ({
  email: `p${n}@example.com`,
  phone: `011 2000 ${String(n).padStart(4, "0")}`,
  name: `Person ${n}`,
});
/** The waitlist's settings, as its page would post them. @param {Record<string, string>} over */
async function settingsForm(over = {}) {
  const { waitlist } = await loadWaitlistSettings(signedIn(), "waitlist-01");
  assert.ok(waitlist);
  const { title, opens, closes, popupId, flavours, limit } = waitlist;
  const times = { opensDate: opens.date, opensTime: opens.time, closesDate: closes.date, closesTime: closes.time };
  return { waitlistId: "waitlist-01", title, ...times, popupId, flavours, limit, ...over };
}

test("the limit: the last place closes the waitlist, never one over, and Marina hears once", async () => {
  await openWaitlist();
  assert.ok("to" in (await run(saveWaitlist, await settingsForm({ limit: "3" }))));
  assert.match((await get("/waitlist")).text, /id="wl-panel"/);
  await join(someone(1));
  assert.equal(
    (await join({ ...someone(1), why: "Changed my mind" })).status,
    200,
    "the same person isn't counted twice",
  );
  assert.ok(Date.parse(await closesAt()) > Date.now(), "one on it, so still open");

  const rush = await Promise.all([2, 3, 4, 5].map((n) => join(someone(n))));
  assert.deepEqual(rush.map((r) => r.status).sort(), [200, 200, 409, 409], "two places left, and four press Join");
  const { n } = await sql().prepare("SELECT COUNT(*) AS n FROM waitlist_entries").first();
  assert.equal(n, 3);
  assert.ok(Date.parse(await closesAt()) <= Date.now());
  assert.match((await get("/waitlist")).text, /The waitlist is closed/);
  assert.equal(telegrams.filter((t) => /waitlist is full[\s\S]*3 people have joined/.test(t)).length, 1);

  // Open again only with room for someone.
  const later = new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10);
  const full = await run(saveWaitlist, await settingsForm({ closesDate: later }));
  assert.match(full.error ?? "", /^3 people have joined already\./);
  assert.ok("to" in (await run(saveWaitlist, await settingsForm({ title: "Renamed" }))), "closed, it can be renamed");
  assert.ok("to" in (await run(saveWaitlist, await settingsForm({ closesDate: later, limit: "4" }))));
  assert.equal((await join(someone(6))).status, 200);
  assert.equal((await join(someone(7))).status, 409);
  assert.equal(telegrams.length, 2, "once for each limit it reached");
});

test("the limit is a whole number of people or blank, and a new waitlist can have one", async () => {
  await openWaitlist();
  for (const limit of ["0", "-5", "2.5", "lots"])
    assert.match((await run(saveWaitlist, await settingsForm({ limit }))).error ?? "", /whole number of people/, limit);
  assert.ok("to" in (await run(saveWaitlist, await settingsForm({ limit: "1,200" }))));
  assert.equal((await settingsForm()).limit, "1200");
  assert.ok("to" in (await run(saveWaitlist, await settingsForm({ limit: "" }))));
  assert.equal((await settingsForm()).limit, "");
  const made = await run(createWaitlist, await settingsForm({ limit: "800", popupId: "" }));
  assert.ok("to" in made, JSON.stringify(made));
  const next = await sql().prepare("SELECT entry_limit FROM waitlists WHERE id <> 'waitlist-01'").first();
  assert.equal(next.entry_limit, 800);
});

test("Close waitlist: nobody else can join, everyone on it is kept and can still be invited, and pre-orders go on", async () => {
  await earlyPopup("popup-02", { invitedOnly: true, opensAt: null });
  await openWaitlist({ popupId: "popup-02" });
  await join({ why: "I'd love to bring my mum." });
  const popup = await sql().prepare("SELECT * FROM popups WHERE id = 'popup-02'").first();
  const closed = await run(closeWaitlist, { waitlistId: "waitlist-01" });
  assert.match(closed.to ?? "", /w=waitlist-01&m=waitlist_closed$/);
  const at = await closesAt();
  await run(closeWaitlist, { waitlistId: "waitlist-01" }, new Date(Date.now() + HOUR));
  assert.equal(await closesAt(), at, "pressed again, it keeps the time it closed");
  assert.equal((await join(someone(1))).status, 409);
  assert.equal((await entryOf("aisha@example.com")).why, "I'd love to bring my mum.");
  assert.deepEqual(await sql().prepare("SELECT * FROM popups WHERE id = 'popup-02'").first(), popup);

  assert.ok("to" in (await inviteNext(1)));
  const [mail] = mailsTo("aisha@example.com", /invit/i);
  assert.match(mail.text, /by invitation only/);
  assert.doesNotMatch(mail.text, /to everyone/i);
  const { id, access_key: k } = await entryOf("aisha@example.com");
  assert.equal((await buy({ invite: { w: id, k } })).status, 200);

  await openWaitlist({ opensIn: DAY });
  assert.match((await run(closeWaitlist, { waitlistId: "waitlist-01" })).error ?? "", /hasn't opened yet/);
});

test("invited only: the waitlist may stay open after people can order, and the digest says when pre-orders close", async () => {
  await earlyPopup("popup-02", { invitedOnly: true, opensAt: myt(hourFrom(Date.now() + 2 * HOUR)) });
  await openWaitlist({ popupId: "popup-02" });
  await setPopupStatus(env.DB, "popup-02", ["published"], "draft", new Date());
  assert.ok(
    "to" in (await run(publishPopup, { id: "popup-02" })),
    "it never opens to everyone, so nobody is beaten to it",
  );
  await join();
  const v = await loadWaitlist(signedIn(), {});
  assert.ok("plan" in v && v.plan);
  assert.equal(v.plan.problem, null);
  assert.deepEqual([v.popup?.inviteOnly, v.popup?.earlyUntil], [true, v.popup?.earlyUntil]);
  const w = { title: "T", open: false, total: 1, lastDay: 0, invited: 0, bought: 0 };
  const next = { slices: 4, people: 2, until: myt(Date.now() + DAY) };
  assert.match(
    morningDigest([], ORIGIN, { ...w, next: { ...next, inviteOnly: true } }).text,
    /before pre-orders close/,
  );
  assert.match(
    morningDigest([], ORIGIN, { ...w, next: { ...next, inviteOnly: false } }).text,
    /before everyone can order/,
  );
});

test("someone who missed out on an earlier waitlist ranks higher on the next, once their email is confirmed", async () => {
  await earlyPopup("popup-02");
  await openWaitlist({ popupId: "popup-02" });
  const names = ["missed", "invited", "aside", "bought", "typed"];
  for (const [i, name] of names.entries()) await join({ ...someone(i + 1), email: `${name}@example.com`, name });
  await sql().prepare("UPDATE waitlist_entries SET confirmed_at = created_at").run();
  const idOf = async (/** @type {string} */ name) => (await entryOf(`${name}@example.com`)).id;
  await run(pickEntry, { waitlistId: "waitlist-01", id: await idOf("aside"), pick: "-1" });
  for (const name of ["invited", "bought"]) await run(invite, { waitlistId: "waitlist-01", ids: [await idOf(name)] });
  const before = await loadWaitlist(signedIn(), {});
  assert.ok("rows" in before && before.rows);
  assert.ok(
    before.rows.every((r) => !r.missed),
    "nobody has on the first one they joined",
  );

  await sql()
    .prepare(
      `INSERT INTO waitlists (id, title, opens_at, closes_at, popup_id, flavours, created_at, updated_at)
       VALUES ('waitlist-02', 'Pop-up №3', ?1, ?2, NULL, '[]', ?1, ?1)`,
    )
    .bind(myt(Date.now() - HOUR), myt(Date.now() + DAY))
    .run();
  await sql()
    .prepare("UPDATE waitlists SET opens_at = ?, closes_at = ? WHERE id = 'waitlist-01'")
    .bind(myt(Date.now() - 30 * DAY), myt(Date.now() - 20 * DAY))
    .run();
  for (const [i, name] of [...names, "new"].entries())
    await join({ ...someone(i + 1), email: `${name}@example.com`, name });
  await sql()
    .prepare(
      "UPDATE waitlist_entries SET confirmed_at = created_at WHERE waitlist_id = 'waitlist-02' AND name <> 'typed'",
    )
    .run();
  const next = await loadWaitlist(signedIn(), { w: "waitlist-02" });
  assert.ok("rows" in next && next.rows);
  assert.deepEqual(
    next.rows.filter((r) => r.missed).map((r) => r.name),
    ["missed"],
    "not whoever was invited or set aside, and not an email nobody has confirmed",
  );
  assert.equal(next.rows[0].name, "missed");
  const old = await loadWaitlist(signedIn(), { w: "waitlist-01" });
  assert.ok("rows" in old && old.rows);
  assert.ok(
    old.rows.every((r) => !r.missed),
    "a later waitlist says nothing about an earlier one",
  );
});

test("searching finds what people wrote: every word, in any order, and shows the whole answer", async () => {
  await openWaitlist();
  await join({ ...someone(1), why: "I'm Pregnant and it's my\nbirthday next week." });
  await join({ ...someone(2), why: "For my mum's birthday." });
  await join({ ...someone(3), name: "Birthday Girl" });
  const find = async (/** @type {string} */ q) => {
    const v = await loadWaitlist(signedIn(), { q });
    assert.ok("rows" in v && v.rows);
    return v.rows.map((r) => [r.name, r.whyFound]).sort();
  };
  assert.deepEqual(await find("pregnant"), [["Person 1", true]]);
  assert.deepEqual(await find("BIRTHDAY  pregnant"), [["Person 1", true]]);
  assert.deepEqual(await find("birthday"), [
    ["Birthday Girl", false],
    ["Person 1", true],
    ["Person 2", true],
  ]);
  assert.deepEqual(await find("wedding"), []);
  const all = await loadWaitlist(signedIn(), {});
  assert.ok("rows" in all && all.rows?.every((r) => !r.whyFound));
});

// ---- When plans change after inviting ----

const invitationsTo = (/** @type {string} */ to) => mailsTo(to, /invit/i).length;

test("someone invited again after their invitation was taken back is emailed again", async () => {
  await earlyPopup();
  await openWaitlist({ popupId: "popup-02" });
  await threeSignups();
  const cara = await entryOf("cara@example.com");
  await run(invite, { waitlistId: "waitlist-01", ids: [cara.id] });
  assert.equal(invitationsTo("cara@example.com"), 1);
  await run(revoke, { id: cara.id });
  await run(invite, { waitlistId: "waitlist-01", ids: [cara.id] });
  assert.equal(invitationsTo("cara@example.com"), 2);
});

test("a replaced pop-up: people invited to the old one can be invited to the new one, and are emailed about it", async () => {
  await earlyPopup("popup-02");
  await earlyPopup("popup-03", { title: "Pop-up №3" });
  await openWaitlist({ popupId: "popup-02" });
  await threeSignups();
  const cara = await entryOf("cara@example.com");
  await run(invite, { waitlistId: "waitlist-01", ids: [cara.id] });
  await setPopupStatus(env.DB, "popup-02", ["published"], "cancelled", new Date());
  await openWaitlist({ popupId: "popup-03" });

  const v = await loadWaitlist(signedIn(), {});
  assert.ok("rows" in v && v.rows);
  const row = v.rows.find((r) => r.id === cara.id);
  assert.equal(row?.invited, false, "her invitation was to the pop-up that's off");
  assert.equal(row?.canInvite, true);
  assert.equal(v.stats.invited, 0);

  const again = await run(invite, { waitlistId: "waitlist-01", ids: [cara.id] });
  assert.ok("to" in again, JSON.stringify(again));
  assert.equal(invitationsTo("cara@example.com"), 2);
  assert.match(mailsTo("cara@example.com", /invit/i)[1].text, /popup-03/);
  const bought = await buy({
    popupId: "popup-03",
    email: "cara@example.com",
    phone: "018 888 8888",
    name: "Cara",
    invite: { w: cara.id, k: cara.access_key },
  });
  assert.equal(bought.status, 200, bought.body.error);
});

/** An early pop-up of three slices with some kept for the priority list, and two people invited from its waitlist. */
async function splitPopup(listReserve = 2) {
  await earlyPopup("popup-02", {
    flavours: [{ slug: "black-forest", name: "Black Forest", stock: 3 }],
    perPersonMax: 1,
    listReserve,
    opensAt: myt(hourFrom(Date.now() + 6 * HOUR)),
  });
  await openWaitlist({ popupId: "popup-02" });
  const invited = [];
  for (const [i, name] of ["Ben", "Cara"].entries()) {
    const who = { email: `${name.toLowerCase()}@example.com`, phone: `011 2000 000${i}`, name };
    await join(who);
    const e = await entryOf(who.email);
    invited.push({ ...who, id: e.id, invite: { w: e.id, k: e.access_key } });
  }
  assert.ok("to" in (await run(invite, { waitlistId: "waitlist-01", ids: invited.map((x) => x.id) })));
  return invited;
}
const oneSlice = { lines: [{ slug: "black-forest", qty: 1 }] };

test("slices kept for the priority list: only the list may take them, until pre-orders open to everyone", async () => {
  const [ben, cara] = await splitPopup();
  // Both invited press Pay at the same moment, for the one slice that isn't kept.
  const tries = await Promise.all([buy({ ...ben, ...oneSlice }), buy({ ...cara, ...oneSlice })]);
  assert.deepEqual(tries.map((t) => t.status).sort(), [200, 409]);
  assert.match(tries.find((t) => t.status === 409)?.body.error, /reserved for the priority list.*open to everyone/);
  const loser = tries[0].status === 409 ? ben : cara;
  await pay(tries.find((t) => t.status === 200)?.body.orderId);

  const url = new URL(`${ORIGIN}/popups/popup-02?w=${loser.invite.w}&k=${loser.invite.k}`);
  const theirs = (await (await popupRoutes(new Request(url), env, ctx, url))?.text()) ?? "";
  assert.match(theirs, /Remaining slices are reserved for the priority list/);
  assert.match(theirs, /Currently unavailable/);
  const api = new URL(`${ORIGIN}/api/popups/popup-02`);
  const live = await (await popupRoutes(new Request(api), env, ctx, api))?.json();
  assert.deepEqual([live.phase, live.flavours[0].left, live.flavours[0].forOthers], ["early", 2, 0]);

  // No more invitations or reminders for slices they couldn't take.
  await join({ email: "dee@example.com", phone: "011 2000 0009", name: "Dee" });
  assert.match((await inviteNext(1)).error ?? "", /remaining 2 slices are reserved/);
  emails = [];
  await runWaitlistSchedules(env, new Date(Date.now() + 3 * HOUR + MIN));
  assert.deepEqual(emails, []);

  const nadia = { name: "Nadia", phone: "+601111111111", email: "nadia@example.com" };
  const p = await insertPriorityEntry(env.DB, { ...nadia, note: "" }, new Date());
  assert.equal((await buy({ ...nadia, ...oneSlice, invite: { p } })).status, 200, "the list still has its own");
  assert.equal((await buy({ ...loser, ...oneSlice })).status, 409, "one is still kept");

  await sql()
    .prepare("UPDATE popups SET opens_at = ?")
    .bind(myt(Date.now() - HOUR))
    .run();
  assert.equal((await buy({ ...loser, ...oneSlice })).status, 200, "what the list leaves is anyone's");
});

test("a pop-up's emails can be read, added to and tested before any goes, and carry her words when they do", async () => {
  await splitPopup(0);
  await insertPriorityEntry(env.DB, { name: "Nadia", phone: "", email: "nadia@example.com", note: "" }, new Date());
  emails = [];
  const v = await loadPopupEmails(signedIn(), "popup-02");
  assert.deepEqual(
    v?.emails.map((e) => e.kind),
    [
      "priority_open",
      "priority_last",
      "waitlist_invite",
      "waitlist_release",
      "waitlist_again",
      "waitlist_turn",
      "waitlist_nudge",
      "popup_news",
    ],
  );
  assert.deepEqual(emails, [], "looking sends nothing");

  assert.match(
    (await run(saveNote, { id: "popup-02", audience: "list", note_list: "x".repeat(601) })).error ?? "",
    /600/,
  );
  const words = "Six new cakes!\nSee you <b>there</b>.";
  assert.match((await run(saveNote, { id: "popup-02", audience: "list", note_list: words })).to ?? "", /emails\?m=/);
  const after = await loadPopupEmails(signedIn(), "popup-02");
  assert.equal(after?.emails.filter((e) => e.html.includes("Six new cakes!")).length, 1, "the list's, not the others");
  assert.ok(after?.emails[0].html.includes("See you &lt;b&gt;there&lt;/b&gt;."), "her words are words, never markup");

  await run(sendTest, { id: "popup-02", kind: "priority_open" });
  assert.deepEqual(
    emails.map((m) => m.to),
    [ADMIN],
  );
  assert.match(emails[0].subject, /^Test: It's your turn/);
  await run(emailPriority, { popupId: "popup-02" });
  assert.match(
    mailsTo("nadia@example.com", /your turn/)[0]?.text ?? "",
    /Six new cakes!/,
    "a test doesn't use up the real one",
  );

  await run(saveNote, { id: "popup-02", audience: "list", note_list: " " });
  assert.equal((await loadPopupEmails(signedIn(), "popup-02"))?.notes.list, "");
  env.EMAIL.send = async () => {
    throw new Error("down");
  };
  assert.match((await run(sendTest, { id: "popup-02", kind: "priority_open" })).error ?? "", /failed to send/);
});

test("an email that fails is shown to Marina and tried again", async () => {
  await earlyPopup("popup-02");
  await insertPriorityEntry(env.DB, { name: "Nadia", phone: "", email: "nadia@example.com", note: "" }, new Date());
  const send = env.EMAIL.send;
  env.EMAIL.send = async () => {
    throw new Error("down");
  };
  await run(emailPriority, { popupId: "popup-02" });
  assert.deepEqual(
    (await loadPriorityList(signedIn())).entries.map((e) => e.telling),
    ["failed"],
  );
  env.EMAIL.send = send;
  await runWaitlistSchedules(env, new Date(Date.now() + 11 * MIN));
  assert.deepEqual(
    (await loadPriorityList(signedIn())).entries.map((e) => e.telling),
    ["sent"],
  );
});

test("'not this time' never goes to someone who has already pre-ordered", async () => {
  await earlyPopup();
  await openWaitlist({ popupId: "popup-02" });
  await threeSignups();
  await run(invite, { waitlistId: "waitlist-01", ids: [(await entryOf("cara@example.com")).id] });
  // Nadia isn't invited: her place on the priority list from the last pop-up lets her buy.
  const place = await sql().prepare("SELECT id FROM priority_list WHERE waitlist_entry_id IS NULL").first();
  const nadia = { email: "nadia@example.com", phone: "011-1111 1111", name: "Nadia Z" };
  const bought = await buy({ ...nadia, invite: { p: place.id } });
  assert.equal(bought.status, 200, bought.body.error);
  await pay(bought.body.orderId);
  await sql()
    .prepare("UPDATE waitlists SET closes_at = ?")
    .bind(myt(Date.now() - MIN))
    .run();
  const before = await loadWaitlist(signedIn(), {});
  assert.ok("rows" in before && before.rows);
  assert.equal(before.stats.undecided, 1, "only First In is still to be told");
  emails = [];
  await run(declineRest, { waitlistId: "waitlist-01" });
  assert.deepEqual(
    emails.map((m) => m.to),
    ["first@example.com"],
  );
});

test("setting aside someone invited is refused, so an open invitation never hides at the bottom of the list", async () => {
  await earlyPopup();
  await openWaitlist({ popupId: "popup-02" });
  await threeSignups();
  const cara = await entryOf("cara@example.com");
  await run(invite, { waitlistId: "waitlist-01", ids: [cara.id] });
  const refused = await run(pickEntry, { waitlistId: "waitlist-01", id: cara.id, pick: "-1" });
  assert.match(refused.error ?? "", /Revoke it first/);
  assert.equal((await entryOf("cara@example.com")).pick, 0);
});

test("an invitation email that goes late promises no head start, and none goes after pre-orders close", async () => {
  await earlyPopup("popup-02", { opensAt: myt(hourFrom(Date.now() + HOUR)) });
  await openWaitlist({ popupId: "popup-02" });
  const { batch } = SHARES.waitlist;
  for (let i = 0; i < batch + 2; i++)
    await join({ email: `q${i}@example.com`, phone: `011 3000 ${String(i).padStart(4, "0")}`, name: `Q ${i}` });
  emails = [];
  await inviteNext(batch + 2);
  assert.equal(emails.length, batch);
  emails = [];
  await runWaitlistSchedules(env, new Date(Date.now() + 3 * HOUR));
  assert.equal(emails.length, 2);
  assert.match(emails[0].text, /Pre-orders are open to everyone now/);
  assert.doesNotMatch(emails[0].text, /before anyone else|early access|go on sale to everyone/);

  await join({ email: "late@example.com", phone: "011 3000 9999", name: "Late" });
  await run(invite, { waitlistId: "waitlist-01", ids: [(await entryOf("late@example.com")).id] });
  await sql().prepare("DELETE FROM notifications WHERE kind = 'waitlist_invite'").run();
  await sql()
    .prepare("UPDATE popups SET cutoff_at = ?")
    .bind(myt(Date.now() + 2 * HOUR))
    .run();
  emails = [];
  await runWaitlistSchedules(env, new Date(Date.now() + 3 * HOUR));
  assert.equal(emails.filter((m) => /invit/i.test(m.subject)).length, 0);
});

test("the waitlist's pop-up can't be swapped while people hold invitations to it, and saving keeps one that's over", async () => {
  await earlyPopup("popup-02");
  await earlyPopup("popup-03", { title: "Pop-up №3" });
  await openWaitlist({ popupId: "popup-02", closesIn: 12 * HOUR });
  await threeSignups();
  await inviteNext(2);
  const settings = await loadWaitlistSettings(signedIn(), "waitlist-01");
  assert.ok(settings.waitlist);
  const { title, opens, closes, flavours } = settings.waitlist;
  const fields = {
    waitlistId: "waitlist-01",
    title,
    opensDate: opens.date,
    opensTime: opens.time,
    closesDate: closes.date,
    closesTime: closes.time,
    flavours,
  };
  for (const popupId of ["popup-03", ""]) {
    const refused = await run(saveWaitlist, { ...fields, popupId });
    assert.match(refused.error ?? "", /Pop-up №2 has 2 active invitations/);
  }
  await setPopupStatus(env.DB, "popup-02", ["published"], "cancelled", new Date());
  const after = await loadWaitlistSettings(signedIn(), "waitlist-01");
  assert.ok(
    after.popups.some((p) => p.id === "popup-02"),
    "still listed, so the form keeps it",
  );
  assert.ok("to" in (await run(saveWaitlist, { ...fields, title: "Renamed", popupId: "popup-02" })));
  assert.ok("to" in (await run(saveWaitlist, { ...fields, popupId: "popup-03" })));
});

test("someone told 'not this time' is skipped by the next wave, and can still be invited by name", async () => {
  await earlyPopup();
  await openWaitlist({ popupId: "popup-02" });
  await threeSignups();
  await sql()
    .prepare("UPDATE waitlists SET closes_at = ?")
    .bind(myt(Date.now() - MIN))
    .run();
  await run(declineRest, { waitlistId: "waitlist-01" });
  assert.match((await inviteNext(1)).error ?? "", /Select at least one entry to invite/, "nobody is next");
  const cara = await entryOf("cara@example.com");
  const old = await run(invite, { waitlistId: "waitlist-01", which: "next", ids: [cara.id] });
  assert.match(old.error ?? "", /already invited, excluded/, "nor from a page drawn before they were told");
  assert.ok("to" in (await run(invite, { waitlistId: "waitlist-01", ids: [cara.id] })));
  assert.equal(invitationsTo("cara@example.com"), 1);
});

test("someone invited before their 'not this time' went never gets it, even at the waitlist's next pop-up", async () => {
  await earlyPopup();
  await openWaitlist({ popupId: "popup-02" });
  await threeSignups();
  const cara = await entryOf("cara@example.com");
  // Marked to hear it, still waiting for the cron.
  await sql()
    .prepare("UPDATE waitlist_entries SET declined_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), cara.id)
    .run();
  assert.ok("to" in (await run(invite, { waitlistId: "waitlist-01", ids: [cara.id] })));
  await sql().prepare("UPDATE waitlists SET popup_id = NULL").run();
  assert.deepEqual(await declinesToSend(env.DB, new Date(), 40), []);
});

test("actions on a signup that's gone say so, and taking an invitation back twice is fine", async () => {
  await openWaitlist({ popupId: null });
  await threeSignups();
  const { id } = await entryOf("cara@example.com");
  assert.ok("to" in (await run(revoke, { id })));
  await sql().prepare("DELETE FROM waitlist_entries WHERE id = ?").bind(id).run();
  assert.match((await run(pickEntry, { waitlistId: "waitlist-01", id, pick: "1" })).error ?? "", /no longer/);
  assert.match((await run(saveEntryNote, { waitlistId: "waitlist-01", id, note: "hi" })).error ?? "", /no longer/);
});

// ---- The pop-up's page before pre-orders open to everyone ----

/** A pop-up's page as text. @param {string} path */
async function popupHtml(path) {
  const url = new URL(`${ORIGIN}${path}`);
  const response = await popupRoutes(new Request(url), env, ctx, url);
  assert.ok(response, path);
  return response.text();
}
/** @param {string} id */
const popupState = async (id) => JSON.parse(await popupHtml(`/api/popups/${id}`));

/** The pop-up published for information: early access in 6 days, everyone in 8. */
const announced = (over = {}) =>
  earlyPopup("popup-02", {
    startsAt: myt(hourFrom(Date.now() + 30 * DAY)),
    endsAt: myt(hourFrom(Date.now() + 30 * DAY) + 3 * HOUR),
    opensAt: myt(hourFrom(Date.now() + 8 * DAY)),
    ...over,
  });

test("while its waitlist is open, a pop-up's page asks people to join, and nobody can choose slices", async () => {
  await announced({
    flavours: [
      { slug: "black-forest", name: "Black Forest", stock: 32 },
      { slug: "mango", name: "Mango & Cream", stock: 31 },
    ],
  });
  await openWaitlist({ popupId: "popup-02" });
  const page = await popupHtml("/popups/popup-02");
  assert.match(page, /href="\/waitlist#join">Join the waitlist</);
  assert.match(page, /About 60 slices<[\s\S]*Up to 4 each</);
  assert.match(page, /aria-current="step"[^>]*><strong>Join the waitlist/);
  assert.match(page, /Priority list access[\s\S]*Invited guest access[\s\S]*Open to everyone/);
  assert.match(page, /class="[^"]*has-bar/);
  assert.doesNotMatch(page, /id="pop-form"|data-step|\d+ left/);
  assert.equal((await popupState("popup-02")).waitlist.phase, "open");

  await openWaitlist({ popupId: "popup-02", opensIn: DAY });
  const before = await popupHtml("/popups/popup-02");
  assert.match(before, /View waitlist/);
  assert.doesNotMatch(before, /Join the waitlist<\/a>/);
});

test("a waitlist for another pop-up, or none, stays off the page", async () => {
  await announced();
  await openWaitlist({ popupId: null });
  const page = await popupHtml("/popups/popup-02");
  assert.doesNotMatch(page, /Join the waitlist/);
  assert.match(page, /<strong>Open to everyone/);
  assert.equal((await popupState("popup-02")).waitlist, null);
});

test("once invitations are out, invitees get the form and everyone else sees when it opens to them", async () => {
  await earlyPopup("popup-02");
  await openWaitlist({ popupId: "popup-02" });
  await threeSignups();
  await inviteNext(2);
  await openWaitlist({ popupId: "popup-02", closesIn: -MIN });

  const page = await popupHtml("/popups/popup-02");
  assert.match(page, /aria-current="step"[^>]*><strong>Priority list access/);
  assert.doesNotMatch(page, /id="pop-form"|Join the waitlist<\/a>|has-bar/);

  const cara = await entryOf("cara@example.com");
  const theirs = await popupHtml(`/popups/popup-02?w=${cara.id}&k=${cara.access_key}`);
  assert.match(theirs, /You’re invited, Cara/);
  assert.match(theirs, /id="pop-form"/);

  // Passport holders have no link, so signing in shows who they are. Checkout still checks.
  assert.match(page, /href="\/account\?next=popups\/popup-02"/);
  assert.match(await popupHtml("/popups/popup-02?early"), /id="pop-form"/);
});

test("open to everyone, the page is the shop again and the waitlist is gone from it", async () => {
  await earlyPopup("popup-02", { opensAt: myt(Date.now() - 2 * MIN) });
  await openWaitlist({ popupId: "popup-02", closesIn: -MIN });
  const page = await popupHtml("/popups/popup-02");
  assert.match(page, /id="pop-form"/);
  assert.doesNotMatch(page, /pop-soon|data-waitlist="[a-z]/);
});

test("announced before its flavours are listed, a pop-up still leads to the waitlist", async () => {
  await announced({ flavours: [], opensAt: null });
  await openWaitlist({ popupId: "popup-02" });
  const page = await popupHtml("/popups/popup-02");
  assert.match(page, /Join the waitlist<\/a>/);
  assert.match(page, /After the waitlist, while slices last/);
  assert.doesNotMatch(page, /Walk-in only/);
  await openWaitlist({ popupId: "popup-02", closesIn: -MIN });
  assert.match(await popupHtml("/popups/popup-02"), /Walk-in only/);
});

test("pre-orders can't open to everyone while the waitlist is open, from the pop-up or the waitlist", async () => {
  await earlyPopup("popup-02");
  await openWaitlist({ popupId: "popup-02" });
  await setPopupStatus(env.DB, "popup-02", ["published"], "draft", new Date());
  const refused = await run(publishPopup, { id: "popup-02" });
  assert.match(refused.error ?? "", /must open after the .* waitlist closes/);
  assert.equal(refused.field, "opens");

  await openWaitlist({ popupId: "popup-02", closesIn: 12 * HOUR });
  assert.ok("to" in (await run(publishPopup, { id: "popup-02" })));

  const settings = await loadWaitlistSettings(signedIn(), "waitlist-01");
  assert.ok(settings.waitlist);
  const { title, opens, closes, flavours } = settings.waitlist;
  const fields = { waitlistId: "waitlist-01", title, opensDate: opens.date, opensTime: opens.time, flavours };
  const later = new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10);
  const longer = await run(saveWaitlist, { ...fields, closesDate: later, closesTime: "23:59", popupId: "popup-02" });
  assert.match(longer.error ?? "", /must close before .* pre-orders open to everyone/);
  assert.equal(longer.field, "closesDate");
  const same = { ...fields, closesDate: closes.date, closesTime: closes.time, popupId: "popup-02" };
  assert.ok("to" in (await run(saveWaitlist, { ...same, title: "Renamed" })));
});

// ---- Automatic invitations ----

/**
 * 10am in Malaysia the day after tomorrow: by day whenever the tests run, and over a day ahead, so an email the ledger
 * records in real time isn't taken for one from earlier in the same day.
 */
const TEN_AM = (Math.floor((Date.now() + 8 * HOUR) / DAY) + 2) * DAY + 2 * HOUR;

/** Run the cron as if at `t`, with what it sends recorded as sent then: the ledger keeps real time. */
async function cronAt(/** @type {number} */ t) {
  const began = new Date().toISOString();
  emails = [];
  await runWaitlistSchedules(env, new Date(t));
  await recordedAt(t, began);
}
/** @param {number} t @param {string} since */
const recordedAt = (t, since) =>
  sql()
    .prepare("UPDATE notifications SET sent_at = ?1 WHERE sent_at BETWEEN ?2 AND ?3")
    .bind(new Date(t).toISOString(), since, new Date().toISOString())
    .run();

/** Press Start at `t`, as the page would send it. */
async function startAt(/** @type {number} */ t, fields = {}) {
  const now = new Date(t);
  const v = await loadWaitlist(signedIn(now), {});
  assert.ok("rounds" in v && v.rounds);
  const began = new Date().toISOString();
  emails = [];
  const form = { waitlistId: "waitlist-01", keep: String(v.rounds.keep), listUntil: v.rounds.listUntil, ...fields };
  const result = await run(startAutomatic, form, now);
  await recordedAt(t, began);
  return result;
}
async function roundsAt(/** @type {number} */ t) {
  const v = await loadWaitlist(signedIn(new Date(t)), {});
  assert.ok("rounds" in v && v.rounds && v.popup);
  return { ...v.rounds, left: v.popup.poolLeft };
}
const sentLike = (/** @type {RegExp} */ subject) => emails.filter((m) => subject.test(m.subject)).map((m) => m.to);
const signup = (/** @type {number} */ i) => ({
  name: `Person ${i}`,
  email: `p${i}@example.com`,
  phone: `011 2000 ${String(i).padStart(4, "0")}`,
});

/** One of those signups pre-orders and pays, by their invitation. */
async function takes(/** @type {string} */ email) {
  const e = await entryOf(email);
  const who = { name: e.name, email, phone: e.phone };
  const bought = await buy({ ...who, ...oneSlice, invite: { w: e.id, k: e.access_key } });
  if (bought.status === 200) await pay(bought.body.orderId);
  return bought.status;
}

/**
 * How the first pop-up by invitation stood: 12 slices, 8 kept for a priority list of 6 that has taken 2, and 4 of the 6
 * invited from a waitlist of 30 have taken the rest. The other 2 have links that can't buy anything.
 */
async function stuckPopup({ listReserve = 8, told = true } = {}) {
  await earlyPopup("popup-02", {
    startsAt: myt(TEN_AM + 20 * DAY),
    endsAt: myt(TEN_AM + 20 * DAY + 3 * HOUR),
    invitedOnly: true,
    opensAt: myt(TEN_AM + 6 * DAY),
    cutoffAt: myt(TEN_AM + 8 * DAY),
    earlyHours: 0,
    perPersonMax: 1,
    listReserve,
    flavours: [{ slug: "black-forest", name: "Black Forest", stock: 12 }],
  });
  await openWaitlist({ popupId: "popup-02" });
  const list = [];
  for (let i = 0; i < 6; i++) {
    const who = { name: `Listed ${i}`, phone: `+6013000000${i}`, email: `list${i}@example.com` };
    list.push({ ...who, id: await insertPriorityEntry(env.DB, { ...who, note: "" }, new Date()) });
  }
  if (told) await run(emailPriority, { popupId: "popup-02" });
  for (let i = 0; i < 30; i++) await join(signup(i));
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push((await entryOf(`p${i}@example.com`)).id);
  await run(invite, { waitlistId: "waitlist-01", ids, do: "invite_now" });
  for (let i = 0; i < 4; i++) assert.equal(await takes(`p${i}@example.com`), 200);
  if (told)
    for (const { id, ...who } of list.slice(0, 2)) {
      const bought = await buy({ ...who, ...oneSlice, invite: { p: id } });
      assert.equal(bought.status, 200, bought.body.error);
      await pay(bought.body.orderId);
    }
  // All of it over a day before the morning she starts.
  await sql()
    .prepare("UPDATE notifications SET sent_at = ?")
    .bind(new Date(TEN_AM - 30 * HOUR).toISOString())
    .run();
  return list;
}

test("automatic invitations: the list's last turn, then those already invited, then more people until the slices go", async () => {
  await stuckPopup();
  assert.equal(await takes("p4@example.com"), 409, "invited, with nothing they can take");
  const before = await roundsAt(TEN_AM);
  assert.deepEqual([before.on, before.kept, before.list.waiting, before.left], [false, 6, 4, 0]);
  await cronAt(TEN_AM);
  assert.deepEqual(emails, [], "nothing happens until she starts them");

  const started = await startAt(TEN_AM, { keep: "2" });
  assert.match(started.to ?? "", /m=rounds_started/);
  assert.deepEqual(
    sentLike(/^We're holding a slice for you/).sort(),
    [2, 3, 4, 5].map((i) => `list${i}@example.com`),
  );
  assert.equal(emails.length, 4, "and nobody on the waitlist yet");
  const ben = await entryOf("p4@example.com");
  const url = new URL(`${ORIGIN}/popups/popup-02?w=${ben.id}&k=${ben.access_key}`);
  const page = (await (await popupRoutes(new Request(url), env, ctx, url))?.text()) ?? "";
  assert.match(page, /More open to you from/);

  const turn = TEN_AM + DAY;
  await cronAt(TEN_AM + 11 * HOUR);
  assert.deepEqual(emails, []);
  await cronAt(TEN_AM + 12 * HOUR);
  assert.equal(sentLike(/^Your slice is still here/).length, 4, "reminded halfway");
  assert.equal(emails.length, 4);
  await cronAt(turn - 10 * MIN);
  assert.deepEqual(emails, [], "once, and the slices are still the list's");
  assert.equal((await roundsAt(turn - 10 * MIN)).kept, 6);

  // Two stay for the list, and 4 open. Of the 6 invited so far 4 bought, so half are expected to: 8 more people are
  // invited, without counting on the 2 who had their day.
  await cronAt(turn);
  assert.deepEqual(sentLike(/^More slices have opened up/).sort(), ["p4@example.com", "p5@example.com"]);
  assert.equal(sentLike(/^You're invited/).length, 8);
  assert.equal(emails.length, 10);
  assert.ok(emails.every((m) => /whoever pays first gets it/.test(m.text)));
  const open = await roundsAt(turn);
  assert.deepEqual([open.kept, open.left, open.answering, open.expected, open.inviting], [2, 4, 8, 4, 0]);
  const invited = sentLike(/^You're invited/);
  await cronAt(turn + 10 * MIN);
  assert.deepEqual(emails, [], "enough people have a turn");

  // By ten in the evening one has bought, and the rest are reminded.
  assert.equal(await takes("p4@example.com"), 200, "the same link works now");
  await cronAt(turn + 12 * HOUR);
  const reminded = sentLike(/^There's still a slice/);
  assert.deepEqual(reminded.sort(), ["p5@example.com", ...invited].sort());
  assert.equal(emails.length, 9);

  // A day on, their turns are over: more people are invited, by day, and the old links still work.
  await cronAt(turn + DAY - 10 * MIN);
  assert.deepEqual(emails, []);
  await cronAt(turn + DAY);
  assert.equal(emails.length, sentLike(/^You're invited/).length);
  assert.equal(emails.length, 8, "5 of 14 bought: 3 slices need 8 more people");
  assert.ok(!emails.some((m) => invited.includes(m.to)));
  assert.equal(await takes(invited[0]), 200);

  // Once the slices are gone, nobody else is written to.
  assert.equal(await takes(invited[1]), 200);
  assert.equal(await takes(invited[2]), 200);
  assert.equal(await takes(invited[3]), 409, "the last two are the list's");
  await cronAt(turn + DAY + 9 * HOUR);
  await cronAt(turn + 3 * DAY);
  assert.deepEqual(emails, []);
});

test("automatic invitations wait for the morning, and stop when she stops them", async () => {
  await stuckPopup();
  const night = TEN_AM + 13 * HOUR + 30 * MIN;
  assert.ok("to" in (await startAt(night, { keep: "2" })));
  assert.deepEqual(emails, [], "nobody is emailed at 11:30pm");
  const nine = TEN_AM + 23 * HOUR;
  assert.equal(Date.parse((await roundsAt(night)).listUntil), nine + DAY, "a full day from the morning's email");
  await cronAt(nine);
  assert.equal(sentLike(/^We're holding a slice/).length, 4);

  const again = await startAt(nine + HOUR, { keep: "0" });
  assert.ok("to" in again);
  assert.deepEqual([(await roundsAt(nine)).keep, emails.length], [2, 0], "pressed twice, the first stands");
  assert.match((await run(declineRest, { waitlistId: "waitlist-01" })).error ?? "", /waitlist closes/);
  await sql()
    .prepare("UPDATE waitlists SET closes_at = ?")
    .bind(myt(Date.now() - MIN))
    .run();
  assert.match((await run(declineRest, { waitlistId: "waitlist-01" })).error ?? "", /Stop automatic invitations first/);

  await run(stopAutomatic, { waitlistId: "waitlist-01" });
  await cronAt(nine + DAY);
  assert.deepEqual(emails, []);
  const stopped = await roundsAt(nine + DAY);
  assert.deepEqual([stopped.on, stopped.kept], [false, 6], "the slices are still kept for the list");
});

test("automatic invitations start only once the list has been told, in time, and as the page said", async () => {
  await stuckPopup({ told: false });
  assert.match((await startAt(TEN_AM)).error ?? "", /Invite the priority list first/);
  await run(emailPriority, { popupId: "popup-02" });
  assert.match((await startAt(TEN_AM + 6 * DAY + MIN)).error ?? "", /Less than two days/);
  assert.match((await startAt(TEN_AM, { keep: "9" })).error ?? "", /from 0 to 8/);
  assert.match((await startAt(TEN_AM, { keep: "" })).error ?? "", /whole number/);
  const old = (await roundsAt(TEN_AM - 3 * HOUR)).listUntil;
  assert.match((await startAt(TEN_AM + 2 * HOUR, { keep: "2", listUntil: old })).error ?? "", /times have changed/);
  const evening = (await roundsAt(TEN_AM + 12 * HOUR + 50 * MIN)).listUntil;
  assert.match(
    (await startAt(TEN_AM + 13 * HOUR + 5 * MIN, { keep: "2", listUntil: evening })).error ?? "",
    /times have changed/,
    "too late to email them tonight, so the list would lose the night",
  );
  assert.deepEqual(emails, []);
  assert.equal((await roundsAt(TEN_AM)).on, false);
});

test("with nothing kept for the list, automatic invitations begin at once, and Marina isn't asked to invite anyone", async () => {
  await stuckPopup({ listReserve: 0 });
  await cronAt(TEN_AM);
  const shown = await loadWaitlist(signedIn(new Date(TEN_AM)), {});
  assert.ok("plan" in shown && shown.plan);
  assert.equal(shown.plan.suggestion, 6, "off, she is told one for each slice");
  assert.ok("to" in (await startAt(TEN_AM, { keep: "0" })));
  assert.equal(sentLike(/^You're invited/).length, 12, "on, half of them are expected to buy the 6 left");
  assert.equal(emails.length, 12, "nobody is told slices opened up, because none did");
  const { invitesToMake } = await import("../worker/waitlist/plan.js");
  const { livePopup } = await import("../worker/popups/live.js");
  const { getWaitlist } = await import("../worker/db/waitlist.js");
  const now = new Date(TEN_AM + 2 * DAY);
  const [live, w] = [await livePopup(env.DB, "popup-02", now), await getWaitlist(env.DB, "waitlist-01")];
  assert.ok(live && w);
  assert.equal(await invitesToMake(env.DB, { ...w, closesAt: myt(TEN_AM) }, live, now), null);
});

// ---- Everyone at once ----

/** What the page shows at someone's own link, as it stands now. */
async function pageAt(/** @type {{ id: string, access_key: string }} */ e) {
  const url = new URL(`${ORIGIN}/popups/popup-02?w=${e.id}&k=${e.access_key}`);
  return (await (await popupRoutes(new Request(url), env, ctx, url))?.text()) ?? "";
}

/** stuckPopup, with everyone's email confirmed but p29's, p28 set aside, and someone on the priority list on it too. */
async function readyForAll() {
  const list = await stuckPopup();
  await join({ name: "Listed 5", email: "list5@example.com", phone: "013 000 0005" });
  await sql().prepare("UPDATE waitlist_entries SET confirmed_at = created_at WHERE email <> 'p29@example.com'").run();
  await sql().prepare("UPDATE waitlist_entries SET pick = -1 WHERE email = 'p28@example.com'").run();
  await startAt(TEN_AM, { keep: "2" });
  return list;
}

test("everyone at once: so many of every cake go to the whole waitlist, and the rest stay for those invited", async () => {
  const list = await readyForAll();
  const forAll = (/** @type {string} */ each) => run(openToEveryone, { waitlistId: "waitlist-01", each });
  assert.match((await forAll("0")).error ?? "", /1 or more/);
  assert.match((await forAll("5")).to ?? "", /m=release_set/);
  assert.match((await forAll("")).to ?? "", /m=release_unset/);
  assert.equal((await roundsAt(TEN_AM)).release?.each, null, "back to inviting in order");
  assert.ok("to" in (await forAll("3")));
  const shown = await roundsAt(TEN_AM);
  // p4 to p27, and the one on the list as well. 6 are left: 3 for everyone, 2 kept, 1 more for those invited.
  assert.deepEqual([shown.release?.each, shown.release?.people, shown.listUntil], [3, 25, myt(TEN_AM + DAY)]);

  const turn = TEN_AM + DAY;
  const early = await entryOf("p10@example.com");
  assert.doesNotMatch(await pageAt(early), /Ready, set, cake/, "the link is nobody's until they open");
  assert.equal(await takes("p10@example.com"), 403);
  await cronAt(turn - 10 * MIN);
  assert.deepEqual(emails, []);

  await cronAt(turn);
  const told = sentLike(/^3 slices of every cake\. First come, first served\.$/);
  const everyone = [...Array.from({ length: 24 }, (_, i) => `p${i + 4}@example.com`), "list5@example.com"];
  assert.deepEqual(told.sort(), everyone.sort());
  assert.equal(emails.length, 25, "and no invitations, nor anything else");
  const mailTo = (/** @type {string} */ to) => emails.find((m) => m.to === to)?.text ?? "";
  assert.match(mailTo("p10@example.com"), /went to 25 people, for 3 slices/);
  assert.doesNotMatch(mailTo("p10@example.com"), /personal invitation/);
  assert.match(mailTo("p4@example.com"), /already have a personal invitation/);
  assert.ok(
    mailTo("list5@example.com").includes(`?p=${list[5].id}`),
    "the list's own link, which can take what is kept",
  );
  assert.deepEqual([(await roundsAt(turn)).kept, (await roundsAt(turn)).left], [2, 4]);

  // Five press at the same moment for three slices.
  assert.match(await pageAt(early), /Ready, set, cake[\s\S]*3 left/);
  const five = await Promise.all([10, 11, 12, 13, 14].map((i) => takes(`p${i}@example.com`)));
  assert.deepEqual(five.sort(), [200, 200, 200, 409, 409]);
  const late = await entryOf("p15@example.com");
  assert.match(await pageAt(late), /They’ve all gone[\s\S]*All gone/);
  const refused = await buy({
    name: late.name,
    email: late.email,
    phone: late.phone,
    ...oneSlice,
    invite: { w: late.id, k: late.access_key },
  });
  assert.match(refused.body.error, /Black Forest has just gone/);

  // The rest is still there for those invited, and then for the list.
  assert.equal(await takes("p4@example.com"), 200);
  assert.equal(await takes("p5@example.com"), 409);
  const kept = await buy({ ...list[5], ...oneSlice, invite: { p: list[5].id } });
  assert.equal(kept.status, 200, kept.body.error);

  const after = await roundsAt(turn + HOUR);
  assert.deepEqual([after.release?.told, after.release?.stock.flavours[0].released], [25, 3]);
  const v = await loadWaitlist(signedIn(new Date(turn + HOUR)), {});
  assert.ok("counts" in v && v.counts);
  assert.equal(v.counts.invited, 1, "only p5 still holds an invitation: the email gave out none");
  for (const later of [10 * MIN, 12 * HOUR, DAY, DAY + 12 * HOUR]) {
    await cronAt(turn + later);
    assert.deepEqual(emails, [], "nobody hears twice, and nobody else is invited");
  }
  assert.match((await forAll("")).error ?? "", /already/);
});

test("everyone at once: a link buys one slice, more can be opened, and stopping closes the links", async () => {
  await readyForAll();
  await run(openToEveryone, { waitlistId: "waitlist-01", each: "1" });
  await cronAt(TEN_AM + DAY);
  const [ten, eleven] = [await entryOf("p10@example.com"), await entryOf("p11@example.com")];
  const by = (/** @type {{ id: string, access_key: string }} */ e, who = {}) =>
    buy({ name: "Anyone", ...oneSlice, invite: { w: e.id, k: e.access_key }, ...who });
  const first = await by(ten, { email: "p10@example.com", phone: ten.phone });
  assert.equal(first.status, 200, first.body.error);
  assert.equal(
    (await by(eleven, { email: "p11@example.com", phone: eleven.phone })).status,
    409,
    "held until it is paid for",
  );
  await run(openToEveryone, { waitlistId: "waitlist-01", each: "3" });
  const again = await by(ten, { email: "friend@example.com", phone: "0199998888" });
  assert.equal(again.status, 409, "the link has been used, whatever details they type");
  assert.match(again.body.error, /already have an open checkout/, "and not that the cake has gone");
  await pay(first.body.orderId);
  const spent = await by(ten, { email: "friend@example.com", phone: "0199998888" });
  assert.match(spent.body.error, /link has already been used/);
  assert.match(await pageAt(ten), /Pre-order confirmed/);
  const aside = await entryOf("p28@example.com");
  assert.notEqual((await by(aside, { email: "p28@example.com", phone: aside.phone })).status, 200, "set aside");

  await run(stopAutomatic, { waitlistId: "waitlist-01" });
  assert.equal((await by(eleven, { email: "p11@example.com", phone: eleven.phone })).status, 403);
  assert.doesNotMatch(await pageAt(eleven), /Ready, set, cake/);
});
