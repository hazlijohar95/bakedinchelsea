// @ts-check
// Door mode: the event-day screen. The page downloads the guest list once and works from it, and every hand-over or
// walk-in tap is queued on the device and synced here. Online and offline taps take the same path, so there is one
// set of rules: each item carries an id made on the device, and each is applied with a compare-and-set.

import { adminPage, notFound } from "../admin/ui.js";
import { isFake, isPaid, purchaseStatus } from "../chip.js";
import { DOOR_GRACE_MS, windowsOf } from "../domain/popup.js";
import { windowText } from "../emails/popups.js";
import { field, html, json, redirect } from "../http.js";
import { confirmPayment } from "../orders/commands.js";
import { liveState } from "./live.js";
import {
  addTally,
  getPass,
  getPopup,
  passesOf,
  recordTap,
  redeemPass,
  removeTally,
  tallyCounts,
  tapAnswer,
  undoRedeem,
} from "./store.js";

/** @typedef {import("../admin/app.js").Route} Route */
/** @typedef {import("../admin/app.js").Ctx} Ctx */
/** @typedef {import("../domain/popup.js").Popup} Popup */

const MAX_ITEMS = 500;
/**
 * D1 queries one sync may spend applying taps. Workers Free allows 50 per request, a batch counting as one, and the
 * snapshot after takes a handful. Taps past the budget get no answer and the device sends them next time.
 */
const QUERY_BUDGET = 40;

/** What applying an item can cost in D1 queries, at worst. @param {DoorItem} item */
const costOf = (item) => (item.type === "redeem" ? 5 + 2 * item.replace.length : item.type === "undo_walkin" ? 1 : 3);

/** When the door can hand over passes and count walk-ins. @param {Popup} popup */
export const doorHours = (popup) => ({
  opens: Date.parse(popup.startsAt) - DOOR_GRACE_MS,
  closes: Date.parse(popup.endsAt) + DOOR_GRACE_MS,
});
const UID = /^[A-Za-z0-9_-]{8,64}$/;
const ORDER = /^BIC-[A-Z0-9]{6}$/;

/** Everything door mode needs, as one JSON document. @param {Ctx} c @param {Popup} popup */
async function snapshot(c, popup) {
  const [live, passes, tally] = await Promise.all([
    liveState(c.env.DB, popup, c.now),
    passesOf(c.env.DB, popup.id, c.now),
    tallyCounts(c.env.DB, popup.id),
  ]);
  return {
    serverTime: c.now.toISOString(),
    popup: {
      id: popup.id,
      title: popup.title,
      startsAt: popup.startsAt,
      endsAt: popup.endsAt,
      doorOpensAt: new Date(doorHours(popup).opens).toISOString(),
      doorClosesAt: new Date(doorHours(popup).closes).toISOString(),
      phase: live.phase,
      windows: windowsOf(popup).map((w) => ({ id: w.id, label: windowText(popup, w.id) })),
      flavours: popup.flavours.map((f) => ({ slug: f.slug, name: f.name })),
    },
    inventory: live.inv.flavours.map((f) => ({
      slug: f.slug,
      name: f.name,
      stock: f.stock,
      held: f.held,
      walkins: tally.filter((t) => t.slug === f.slug && t.kind === "walkin").reduce((n, t) => n + t.count, 0),
      replacements: tally.filter((t) => t.slug === f.slug && t.kind === "replacement").reduce((n, t) => n + t.count, 0),
      left: f.left,
    })),
    guests: passes.map((p) => ({
      id: p.id,
      name: p.name,
      phone: p.phone,
      lines: p.lines,
      slices: p.slices,
      window: p.windowId === "any" ? null : windowText(popup, p.windowId),
      status: p.status === "pending_payment" ? "unpaid" : p.status,
      collectedAt: p.collectedAt,
      handovers: p.handovers,
      swappedIn: p.swappedIn,
    })),
  };
}

/** @param {Ctx} c */
async function doorPage(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup || popup.status === "draft") return notFound(c.url);
  // Nobody is coming to a cancelled pop-up; its page says what happened and lists the refunds.
  if (popup.status === "cancelled") return redirect(`/admin/popups/${popup.id}`);
  return adminPage({
    title: `Door · ${popup.title}`,
    section: "popups",
    url: c.url,
    badges: c.badges,
    body: html`<div class="door" id="door" data-popup="${popup.id}">
  <header class="door-head">
    <div><p class="crumb"><a href="/admin/popups/${popup.id}">Exit door mode</a></p><h1>Door <span class="muted">· ${popup.title}</span></h1></div>
    <div class="door-head__sync"><p class="door-sync" id="door-sync" role="status" aria-live="polite">Loading the guest list…</p>
      <button class="btn small" type="button" data-sync>Sync now</button></div>
  </header>
  <section class="door-find card" aria-label="Find a pass">
    <div class="door-scanning" id="door-scanning" hidden>
      <button class="btn primary big" type="button" id="door-scan">Scan a pass</button>
      <label class="door-keep"><input type="checkbox" id="door-keep"> Keep the camera on between passes</label>
    </div>
    <div class="door-camera" id="door-camera" hidden>
      <video id="door-video" playsinline muted aria-label="Camera view"></video>
      <button class="btn" type="button" id="door-camera-close">Close camera</button>
    </div>
    <form class="door-code" id="door-code" autocomplete="off">
      <label class="field"><span>Code, name or phone</span>
        <input type="search" id="door-query" inputmode="search" autocapitalize="characters" spellcheck="false" enterkeyhint="go" placeholder="BIC-7K2M9Q, Aisha, 4567">
      </label>
    </form>
    <ul class="door-results" id="door-results"></ul>
    <p class="sr-only" role="status" id="door-found"></p>
  </section>
  <section class="door-guest card" id="door-guest" tabindex="-1" hidden aria-label="Pass"></section>
  <section class="door-issues card" id="door-issues" tabindex="-1" hidden></section>
  <p class="sr-only" role="alert" id="door-alert"></p>
  <section class="card" aria-labelledby="tally-title">
    <h2 id="tally-title">Tally</h2>
    <p class="muted">Tap a flavour in the bar below for each slice you sell to a walk-in. Slices on passes not yet collected are never counted as free.</p>
    <div id="door-tally" tabindex="-1"></div>
  </section>
  <p class="muted door-note">Keep this page open. It works without signal and syncs when the connection comes back.</p>
  <section class="door-walkins" id="door-walkins" tabindex="-1" aria-label="Walk-ins"></section>
</div>
<script type="module" src="/js/admin/door.js?v=69be597529"></script>`,
  });
}

/** @param {Ctx} c */
async function doorData(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup || popup.status === "draft") return json({ error: "Not found" }, { status: 404 });
  return json(await snapshot(c, popup));
}

/**
 * @typedef {{ uid: string, type: "redeem", orderId: string, at: string, replace: { from: string, to: string }[] }
 *   | { uid: string, type: "undo_redeem", orderId: string, at: string }
 *   | { uid: string, type: "walkin", slug: string, at: string }
 *   | { uid: string, type: "undo_walkin", target: string, at: string }} DoorItem
 */

/**
 * Parse one queued item. A device clock running ahead is pulled back to now, so a hand-over can't be dated later
 * than it arrived.
 * @param {unknown} raw @param {Date} now @returns {DoorItem | null}
 */
export function parseItem(raw, now) {
  const r = raw !== null && typeof raw === "object" ? /** @type {Record<string, unknown>} */ (raw) : {};
  const uid = typeof r.uid === "string" && UID.test(r.uid) ? r.uid : null;
  const t = typeof r.at === "string" ? Date.parse(r.at) : Number.NaN;
  if (!uid || Number.isNaN(t)) return null;
  const at = new Date(Math.min(t, now.getTime())).toISOString();
  const str = (/** @type {unknown} */ v) => (typeof v === "string" ? v.slice(0, 64) : "");
  if (r.type === "redeem" && typeof r.orderId === "string" && ORDER.test(r.orderId)) {
    const replace = Array.isArray(r.replace)
      ? r.replace
          .slice(0, 20)
          .map((x) => (x !== null && typeof x === "object" ? /** @type {Record<string, unknown>} */ (x) : {}))
          .map((x) => ({ from: str(x.from), to: str(x.to) }))
          .filter((x) => x.from && x.to)
      : [];
    return { uid, type: "redeem", orderId: r.orderId, at, replace };
  }
  if (r.type === "undo_redeem" && typeof r.orderId === "string" && ORDER.test(r.orderId))
    return { uid, type: "undo_redeem", orderId: r.orderId, at };
  if (r.type === "walkin" && str(r.slug)) return { uid, type: "walkin", slug: str(r.slug), at };
  if (r.type === "undo_walkin" && typeof r.target === "string" && UID.test(r.target))
    return { uid, type: "undo_walkin", target: r.target, at };
  return null;
}

/**
 * Apply queued items in order and say what happened to each. Applying the same item twice changes nothing.
 * @param {Ctx} c @param {Popup} popup @param {DoorItem[]} items
 */
async function apply(c, popup, items) {
  const { opens, closes } = doorHours(popup);
  /** @type {{ uid: string, outcome: string, collectedAt?: string | null, detail?: string }[]} */
  const results = [];
  let spent = 0;
  for (const item of items) {
    spent += costOf(item);
    if (spent > QUERY_BUDGET && results.length) break;
    const t = Date.parse(item.at);
    const earlier = item.type === "redeem" || item.type === "undo_redeem" ? await tapAnswer(c.env.DB, item.uid) : null;
    if (earlier) {
      results.push({ uid: item.uid, ...earlier });
      continue;
    }
    if (item.type === "redeem") {
      if (t < opens || t > closes) {
        results.push({ uid: item.uid, outcome: "outside_hours" });
        continue;
      }
      const r = await redeemPass(c.env.DB, { orderId: item.orderId, popupId: popup.id, at: item.at, actor: c.admin });
      const replaced = [];
      if (r.outcome === "collected") {
        for (const [i, swap] of item.replace.entries()) {
          const outcome = await addTally(
            c.env.DB,
            {
              id: `${item.uid}-r${i}`,
              popupId: popup.id,
              slug: swap.to,
              kind: "replacement",
              orderId: item.orderId,
              at: item.at,
              actor: c.admin,
            },
            c.now,
          );
          if (outcome === "none_left") replaced.push(swap.to);
        }
      }
      await recordTap(c.env.DB, {
        id: item.uid,
        popupId: popup.id,
        orderId: item.orderId,
        outcome: r.outcome,
        collectedAt: r.collectedAt,
      });
      results.push({
        uid: item.uid,
        outcome: r.outcome,
        collectedAt: r.collectedAt,
        detail: replaced.length ? `No free ${replaced.join(", ")} was left for the swap.` : undefined,
      });
    } else if (item.type === "undo_redeem") {
      const undone = await undoRedeem(c.env.DB, {
        orderId: item.orderId,
        popupId: popup.id,
        at: item.at,
        actor: c.admin,
      });
      const outcome = undone ? "undone" : "not_collected";
      await recordTap(c.env.DB, { id: item.uid, popupId: popup.id, orderId: item.orderId, outcome, collectedAt: null });
      results.push({ uid: item.uid, outcome });
    } else if (item.type === "walkin") {
      if (t < opens || t > closes) {
        results.push({ uid: item.uid, outcome: "outside_hours" });
        continue;
      }
      const outcome = await addTally(
        c.env.DB,
        {
          id: item.uid,
          popupId: popup.id,
          slug: item.slug,
          kind: "walkin",
          orderId: null,
          at: item.at,
          actor: c.admin,
        },
        c.now,
      );
      results.push({ uid: item.uid, outcome: outcome === "duplicate" ? "recorded" : outcome });
    } else {
      await removeTally(c.env.DB, item.target, popup.id);
      results.push({ uid: item.uid, outcome: "undone" });
    }
  }
  return results;
}

/** @param {Ctx} c */
async function doorSync(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup || popup.status === "draft") return json({ error: "Not found" }, { status: 404 });
  /** @type {unknown} */
  let payload = null;
  try {
    payload = JSON.parse(field(c.form, "payload", 60_000));
  } catch {}
  const rawItems =
    payload !== null && typeof payload === "object" && "items" in payload && Array.isArray(payload.items)
      ? payload.items
      : null;
  if (!rawItems || rawItems.length > MAX_ITEMS) return json({ error: "Bad sync" }, { status: 400 });
  const items = rawItems.map((r) => parseItem(r, c.now));
  const valid = /** @type {DoorItem[]} */ (items.filter((i) => i !== null));
  const results =
    popup.status === "cancelled"
      ? valid.map((i) => ({ uid: i.uid, outcome: "cancelled" }))
      : await apply(c, popup, valid);
  const rejected = rawItems
    .map((r, i) => (items[i] === null ? r : null))
    .filter((r) => r !== null)
    .map((r) => ({
      uid: r !== null && typeof r === "object" && "uid" in r && typeof r.uid === "string" ? r.uid.slice(0, 64) : "",
      outcome: "invalid",
    }));
  return json({ results: [...results, ...rejected], ...(await snapshot(c, popup)) });
}

/**
 * Ask CHIP about one pass the door can't hand over because it isn't paid here yet: a payment whose confirmation is
 * late, or that landed after its checkout lapsed. A paid answer confirms it the way the payment check does, then the
 * fresh guest list comes back. Needs signal, unlike the rest of door mode.
 * @param {Ctx} c
 */
async function doorCheck(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup || popup.status === "draft") return json({ error: "Not found" }, { status: 404 });
  const orderId = field(c.form, "order", 20);
  if (!ORDER.test(orderId)) return json({ error: "Bad pass code" }, { status: 400 });
  const found = await getPass(c.env.DB, orderId);
  /** @type {"paid" | "not_paid" | "refunding" | "cancelled" | "unknown" | "unreachable"} */
  let outcome = "unknown";
  if (found && found.popupId === popup.id) {
    const { pass } = found;
    // A cancelled checkout is asked about too: one paid after it was replaced is money Marina must refund.
    const ask =
      ["pending_payment", "expired", "cancelled"].includes(pass.status) && !pass.paidAt && !pass.paidAfterCancel;
    if (ask && pass.paymentId && !isFake(c.env)) {
      try {
        if (isPaid(await purchaseStatus(c.env, pass.paymentId))) await confirmPayment(c.env, pass.id, "door check");
      } catch {
        outcome = "unreachable";
      }
    }
    const after = (await getPass(c.env.DB, orderId))?.pass;
    if (outcome !== "unreachable" && after)
      outcome =
        after.status === "paid" || after.status === "collected"
          ? "paid"
          : after.status !== "cancelled"
            ? "not_paid"
            : after.paidAt || after.paidAfterCancel
              ? "refunding"
              : "cancelled";
  }
  return json({ outcome, ...(await snapshot(c, popup)) });
}

const POPUP = "([a-z0-9][a-z0-9-]{1,39})";

/** @type {Route[]} */
export const doorRoutes = [
  { method: "GET", path: new RegExp(`^/admin/popups/${POPUP}/door$`), handle: doorPage },
  { method: "GET", path: new RegExp(`^/admin/popups/${POPUP}/door/data$`), handle: doorData },
  { method: "POST", path: new RegExp(`^/admin/popups/${POPUP}/door/sync$`), handle: doorSync },
  { method: "POST", path: new RegExp(`^/admin/popups/${POPUP}/door/check$`), handle: doorCheck },
];
