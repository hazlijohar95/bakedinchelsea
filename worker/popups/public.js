// @ts-check
// The customer side of pop-ups: the pop-up page and its live state, buying a pass, the pass page and its calendar file.

import { icsFor } from "../../site/js/calendar.js";
import { cancelPurchase, createPurchase } from "../chip.js";
import { moveOrder, setPayment } from "../db/orders.js";
import { getPass, insertPassIfRoom, openCheckouts, passesOf, passportOf } from "../db/passes.js";
import { getPopup, listPopups } from "../db/popups.js";
import { priorityFor } from "../db/priority.js";
import { getSettings } from "../db/settings.js";
import { currentWaitlist, entryKeys, paidPassOf } from "../db/waitlist.js";
import { shortMoment } from "../domain/dates.js";
import { newAccessKey, newOrderId, OPEN_CHECKOUTS_PER_CLIENT } from "../domain/order.js";
import {
  cutoffAt,
  emailKey,
  eventDate,
  MIN_HOLD_MS,
  opensAt,
  parsePreorder,
  passport,
  preorderProblem,
  windowsOf,
} from "../domain/popup.js";
import { popupWaitlist } from "../domain/waitlist.js";
import { clientKeyOf } from "../guard.js";
import { edgeCached, isEmail, json, normalisePhone, page, sameOrigin } from "../http.js";
import { sameSecret } from "../security/secrets.js";
import { shareImage, shell } from "../shop/layout.js";
import { livePopup, liveState, liveWithout, publicView } from "./live.js";
import { hasBar, passPage, popupPage } from "./pages.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../http.js").Routes} Routes */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../db/passes.js").Pass} Pass */

/** @type {Routes} */
export async function popupRoutes(request, env, ctx, url) {
  const get = request.method === "GET" || request.method === "HEAD";
  const path = url.pathname.replace(/\/+$/, "");
  if (path === "/api/popups" && get) {
    // Every home page view asks for this. A few seconds at the edge turns a crowd at a pop-up's launch into one read
    // per data centre, and each pop-up's own page still answers live.
    const keep = { key: `${url.origin}/api/popups`, edgeSeconds: 5, cache: "public, max-age=30" };
    return edgeCached(env, ctx, keep, () => listApi(env));
  }
  if (path === "/api/popup-orders" && request.method === "POST") {
    if (!sameOrigin(request)) return json({ error: "Please order from bakedinchelsea.com." }, { status: 403 });
    return placePreorder(request, env);
  }
  if (path === "/api/popup-early" && request.method === "POST") {
    if (!sameOrigin(request)) return json({ error: "Please order from bakedinchelsea.com." }, { status: 403 });
    return earlyCheck(request, env);
  }
  const api = path.match(/^\/api\/popups\/([a-z0-9-]{2,40})$/);
  if (api && get) {
    const view = await shown(env.DB, api[1], new Date());
    return view ? json(view.view) : json({ error: "Not found" }, { status: 404 });
  }
  const show = path.match(/^\/popups\/([a-z0-9-]{2,40})$/);
  if (show && get) {
    const found = await shown(env.DB, show[1], new Date());
    if (!found) return null;
    const { popup, view } = found;
    const invite = await invitation(env.DB, url, popup.id);
    const options = {
      turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? "",
      cancelled: popup.status === "cancelled",
      invite,
      early: url.searchParams.has("early"),
    };
    const joining = view.waitlist?.phase === "open";
    return page(
      shell({
        title: `${popup.title} · Baked in Chelsea`,
        description: `${popup.title} at ${popup.venue}, ${popup.area}. ${joining ? "Join the waitlist to choose your slices first." : "Pre-order your slices, then just collect."}`,
        body: popupPage(view, options),
        noindex: invite !== null,
        url,
        script: "popup.js",
        stylesheet: "popups.css",
        dark: true,
        bodyClass: hasBar(view, options) ? "has-bar" : "",
        image: shareImage(popup.cover),
      }),
    );
  }
  const pass = path.match(/^\/pass\/(BIC-[A-Z0-9]{6})(\/calendar\.ics)?$/);
  if (pass && get) return passRoute(env, url, pass[1], Boolean(pass[2]));
  return null;
}

/**
 * A pop-up and what the website shows of it, or null when there's nothing to show: no such pop-up, or a draft.
 * @param {Database} d1 @param {string} id @param {Date} now
 */
async function shown(d1, id, now) {
  const [live, waitlist] = await Promise.all([livePopup(d1, id, now), currentWaitlist(d1, now)]);
  if (!live || live.popup.status === "draft") return null;
  return { popup: live.popup, view: publicView(live, popupWaitlist(waitlist, id, now)) };
}

/**
 * The invitee whose link opened the page (`?w=<signup>&k=<key>`), when it's their invitation to this pop-up, so the
 * page can greet them and fill in their details, or once they have paid, point them to their pass. The link only fills
 * the form: checkout matches the place by the email or phone typed, as for anyone on the priority list.
 * @param {Database} d1 @param {URL} url @param {string} popupId
 * @returns {Promise<import("./pages.js").Invitee | null>}
 */
async function invitation(d1, url, popupId) {
  const id = url.searchParams.get("w") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const entry = await entryKeys(d1, id);
  if (!entry || entry.invitePopupId !== popupId || !sameSecret(url.searchParams.get("k") ?? "", entry.accessKey))
    return null;
  const pass = await paidPassOf(d1, entry, popupId);
  return {
    name: entry.name,
    email: entry.email,
    phone: entry.phone,
    pass: pass ? `/pass/${pass.id}?k=${pass.accessKey}` : null,
  };
}

/** Published pop-ups for the home page, oldest first, as the content.js list used to be. @param {Env} env */
async function listApi(env) {
  const now = new Date();
  const yearAgo = new Date(now.getTime() - 365 * 24 * 60 * 60_000).toISOString();
  const [popups, waitlist] = await Promise.all([
    listPopups(env.DB, { statuses: ["published"], endedAfter: yearAgo }),
    currentWaitlist(env.DB, now),
  ]);
  const views = await Promise.all(
    popups.map(async (p) => publicView(await liveState(env.DB, p, now), popupWaitlist(waitlist, p.id, now))),
  );
  return json({ popups: views }, { headers: { "cache-control": "public, max-age=30" } });
}

/** @param {Env} env @param {URL} url @param {string} id @param {boolean} ics */
async function passRoute(env, url, id, ics) {
  const found = await getPass(env.DB, id);
  if (!found || !sameSecret(url.searchParams.get("k") ?? "", found.pass.accessKey)) return null;
  // The passport stamps only show on the page, not in the calendar file.
  const [popup, card] = await Promise.all([
    getPopup(env.DB, found.popupId),
    ics ? null : passportOf(env.DB, found.emailKey, new Date()),
  ]);
  if (!popup) return null;
  const { pass } = found;
  const link = `${env.SITE_URL}/pass/${pass.id}?k=${pass.accessKey}`;
  if (ics) {
    const window = windowsOf(popup).find((w) => w.id === pass.windowId);
    const body = icsFor(
      {
        id: popup.id,
        title: `${popup.title}, pass ${pass.id}`,
        start: popup.startsAt,
        end: popup.endsAt,
        startAt: new Date(window?.startsAt ?? popup.startsAt),
        endAt: new Date(window?.endsAt ?? popup.endsAt),
        venue: popup.venue,
        area: popup.area,
        mapsQuery: popup.mapsQuery,
        notes: [],
        partners: [],
      },
      { siteName: "Baked in Chelsea", pageUrl: link, now: new Date() },
    );
    return new Response(body, {
      headers: {
        "content-type": "text/calendar; charset=utf-8",
        "content-disposition": `attachment; filename="${popup.id}.ics"`,
        "cache-control": "no-store",
      },
    });
  }
  if (!card) return null;
  return page(
    shell({
      title: `Pass ${pass.id} · Baked in Chelsea`,
      description: `Your pass for ${popup.title}.`,
      body: passPage({ popup, pass, link, passport: passport(card.stamps, card.used), now: new Date() }),
      url,
      script: "pass.js",
      stylesheet: "popups.css",
      dark: true,
      noindex: true,
      bodyClass: "shop--pass",
    }),
  );
}

/** @param {string} error @param {number} [status] */
const refuse = (error, status = 400) => json({ error }, { status });

/** Why a buyer can't pre-order in the early window. @param {Popup} popup */
const notEarly = (popup) =>
  `No early access on these details. Pre-orders open to everyone ${shortMoment(opensAt(popup))}. Until then they're for people invited from the waitlist, people on the priority list, and passport holders with five stamps.`;

/**
 * How an email and phone may pre-order in an early window: on the priority list, which names the entry the pass will
 * use, or with a passport reward, which names none. Null when they may not. `except` leaves out the checkouts a new
 * one is about to replace, so replacing an early checkout doesn't spend early access twice.
 * @param {Database} d1 @param {string} popupId @param {string} key  The email key. @param {string} phone @param {Date} now
 * @param {string[]} except
 * @returns {Promise<{ priorityId: string | null } | null>}
 */
async function earlyAccessOf(d1, popupId, key, phone, now, except) {
  const [priorityId, card] = await Promise.all([
    priorityFor(d1, { emailKey: key, phone }, popupId, now, except),
    passportOf(d1, key, now, except),
  ]);
  if (priorityId) return { priorityId };
  return passport(card.stamps, card.used).rewards > 0 && card.phones.includes(phone) ? { priorityId: null } : null;
}

/**
 * Whether an email and phone together may pre-order in a pop-up's early window, asked as soon as both are typed so a
 * buyer without early access learns it before choosing slices, not at Pay. Checkout checks again, the same way.
 * @param {Request} request @param {Env} env
 */
async function earlyCheck(request, env) {
  const parsed = await request.json().catch(() => null);
  const body = parsed !== null && typeof parsed === "object" ? /** @type {Record<string, unknown>} */ (parsed) : {};
  const str = (/** @type {unknown} */ v, /** @type {number} */ max) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";
  const now = new Date();
  const email = str(body.email, 254).toLowerCase();
  const phone = normalisePhone(str(body.phone, 30));
  if (!isEmail(email) || !phone) return refuse("Not found", 404);
  const key = emailKey(email);
  const [popup, open] = await Promise.all([
    getPopup(env.DB, str(body.popupId, 40)),
    openCheckouts(env.DB, { emailKey: key, clientKey: "" }, now),
  ]);
  if (popup?.status !== "published") return refuse("Not found", 404);
  const mine = open.filter((o) => o.emailKey === key && o.phone === phone && o.popupId === popup.id).map((o) => o.id);
  const early = (await earlyAccessOf(env.DB, popup.id, key, phone, now, mine)) !== null;
  return json(early ? { early } : { early, message: notEarly(popup) });
}

/** @param {Request} request @param {Env} env */
async function placePreorder(request, env) {
  /** @type {Record<string, unknown>} */
  let body;
  try {
    const parsed = await request.json();
    body = parsed !== null && typeof parsed === "object" ? /** @type {Record<string, unknown>} */ (parsed) : {};
  } catch {
    return refuse("Something went wrong. Please refresh and try again.");
  }
  const str = (/** @type {unknown} */ v, /** @type {number} */ max) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";
  const now = new Date();
  const popupId = str(body.popupId, 40);
  const name = str(body.name, 100);
  const email = str(body.email, 254).toLowerCase();
  const phone = normalisePhone(str(body.phone, 30));
  const key = emailKey(email);
  const clientKey = await clientKeyOf(request);
  // Everything checkout reads, asked for at once rather than one query after another, so it waits for the database
  // once, not five times. The checks below still run in their order, so a refusal reads the same as before.
  const [current, settings, open, passes] = await Promise.all([
    livePopup(env.DB, popupId, now),
    getSettings(env.DB),
    openCheckouts(env.DB, { emailKey: key, clientKey }, now),
    passesOf(env.DB, popupId, now),
  ]);
  if (!current || current.popup.status === "draft") return refuse("That pop-up isn't taking pre-orders.", 404);
  const { popup } = current;
  if (!settings.ordersOpen) return refuse("Pre-orders are paused for a moment. Please try again soon.");

  if (!name) return refuse("Please add your name.");
  if (!isEmail(email)) return refuse("Please check your email address.");
  if (!phone) return refuse("Please check your phone number, for example 012 345 6789.");

  const parsed = parsePreorder(body.lines, body.windowId, popup);
  if (!parsed.ok) return refuse(parsed.error);
  const preorder = parsed.value;

  // A buyer who goes back and checks out again replaces their earlier checkout for this pop-up. Both email and phone
  // must match, so someone who knows only an email can't cancel another person's checkout. The new checkout is judged
  // as if the old one had let go, and the old one is cancelled only once the new one passes, so a refused change
  // leaves the buyer with what they had.
  const mine = open.filter((o) => o.emailKey === key && o.phone === phone && o.popupId === popup.id);
  const mineIds = new Set(mine.map((o) => o.id));
  const live = liveWithout(
    current,
    passes.filter((p) => mineIds.has(p.id)),
    now,
  );

  /** The priority-list entry whose early access this pass uses. */
  let priorityId = null;
  if (live.phase === "early") {
    const access = await earlyAccessOf(env.DB, popup.id, key, phone, now, [...mineIds]);
    if (!access) return refuse(notEarly(popup), 403);
    priorityId = access.priorityId;
  } else if (live.phase !== "open") {
    return refuse(closedMessage(popup, live.phase), 409);
  }

  const cutoff = Date.parse(cutoffAt(popup));
  const holdUntil = new Date(Math.min(now.getTime() + settings.holdMinutes * 60_000, cutoff));
  if (holdUntil.getTime() - now.getTime() < MIN_HOLD_MS)
    return refuse("Pre-orders close in a few minutes, which isn't enough time to pay. Walk-ins are welcome.", 409);

  if (clientKey && open.length - mine.length >= OPEN_CHECKOUTS_PER_CLIENT)
    return refuse(
      "There are already checkouts open from your connection. Finish paying for those, or try again later.",
      429,
    );

  /** Slices on this person's other passes for the pop-up. @param {Pass[]} xs */
  const personSlices = (xs) =>
    xs
      .filter((p) => p.status !== "cancelled" && !mineIds.has(p.id) && (emailKey(p.email) === key || p.phone === phone))
      .reduce((n, p) => n + p.slices, 0);
  const before = preorderProblem(popup, live, preorder, personSlices(passes));
  if (before) return refuse(before, 409);
  // The replaced checkouts let go here, so the new one has room, but they're given back if it can't go ahead: another
  // buyer takes the slices first, or CHIP can't start the payment. Their payments are stopped at CHIP only once the
  // new one has its own.
  /** @type {typeof mine} */
  const released = [];
  for (const o of mine)
    if (await moveOrder(env.DB, o.id, ["pending_payment"], "cancelled", "customer", now)) released.push(o);
  const giveBack = () =>
    Promise.all(released.map((o) => moveOrder(env.DB, o.id, ["cancelled"], "pending_payment", "customer", new Date())));

  const pass = {
    id: newOrderId(),
    accessKey: newAccessKey(),
    popupId: popup.id,
    name,
    email,
    emailKey: key,
    phone,
    pickupDate: eventDate(popup),
    windowId: preorder.windowId,
    lines: preorder.lines,
    slices: preorder.slices,
    unitPriceSen: popup.priceSen,
    holdUntil: holdUntil.toISOString(),
    clientKey,
    priorityId,
  };
  if (!(await insertPassIfRoom(env.DB, pass, now))) {
    const after = preorderProblem(
      popup,
      await liveState(env.DB, popup, now),
      preorder,
      personSlices(await passesOf(env.DB, popup.id, now)),
    );
    await giveBack();
    return refuse(after ?? "Those slices have just gone. Please refresh and choose again.", 409);
  }

  try {
    const purchase = await createPurchase(env, {
      orderId: pass.id,
      accessKey: pass.accessKey,
      customer: { name, email, phone },
      products: preorder.lines.map((l) => ({
        name: `${l.name} slice, ${popup.title}`,
        priceSen: popup.priceSen,
        qty: l.qty,
      })),
      due: holdUntil,
    });
    await setPayment(env.DB, pass.id, purchase.id, purchase.checkoutUrl);
    for (const o of released) if (o.paymentId) await cancelPurchase(env, o.paymentId);
    return json({ url: purchase.checkoutUrl, orderId: pass.id });
  } catch (error) {
    console.error(error);
    await moveOrder(env.DB, pass.id, ["pending_payment"], "cancelled", "system", new Date());
    await giveBack();
    return refuse("We couldn't start the payment. Please try again in a minute.", 502);
  }
}

/** @param {Popup} popup @param {import("../domain/popup.js").Phase} phase */
export function closedMessage(popup, phase) {
  if (phase === "upcoming") return `Pre-orders open ${shortMoment(opensAt(popup))}.`;
  if (phase === "sold_out") return "Pre-orders are sold out. Walk-ins are welcome while slices last.";
  if (phase === "closed" || phase === "live") return "Pre-orders are closed. Walk-ins are welcome while slices last.";
  if (phase === "cancelled") return "This pop-up is cancelled.";
  return "This pop-up has ended.";
}
