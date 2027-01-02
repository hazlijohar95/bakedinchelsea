// @ts-check
// The customer side of pop-ups: the pop-up page and its live state, buying a pass, the pass page and its calendar file.

import { icsFor } from "../../site/js/calendar.js";
import { pointsFor } from "../../site/js/shop/points.js";
import { accountSession } from "../account/session.js";
import { listProducts } from "../db/menu.js";
import {
  getPass,
  insertPassIfRoom,
  mayHoldUnpaid,
  openCheckouts,
  passesOf,
  passportOf,
  slicesHeldBy,
} from "../db/passes.js";
import { getPopup, listPopups } from "../db/popups.js";
import { priorityFor, priorityPlace } from "../db/priority.js";
import { getSettings } from "../db/settings.js";
import { currentWaitlist, entryKeys, paidPassOf, waitlistOfPopup } from "../db/waitlist.js";
import { shortMoment } from "../domain/dates.js";
import { forList, liveWithout, onlyCollecting, publicView } from "../domain/live.js";
import { HELD_TOO_LONG, holdEnd, MIN_HOLD_MS, newAccessKey, newOrderId, replacedCheckout } from "../domain/order.js";
import {
  cutoffAt,
  earlyFrom,
  emailKey,
  eventDate,
  inviteOnly,
  OPEN_ALREADY,
  OPEN_PASSES_PER_CLIENT,
  opensAt,
  parsePreorder,
  passport,
  passStage,
  preorderProblem,
  sliceWord,
  unpaidSlicesMax,
  walkinsToo,
  welcomesWalkins,
  windowsOf,
} from "../domain/popup.js";
import { releasing } from "../domain/rounds.js";
import { popupWaitlist } from "../domain/waitlist.js";
import { clientKeyOf } from "../guard.js";
import { edgeCached, isEmail, json, jsonBody, page, sameOrigin, str } from "../http.js";
import { buyerOf, checkBuyer, openPayment } from "../orders/checkout.js";
import { sameSecret } from "../security/secrets.js";
import { shareImage, shell } from "../shop/layout.js";
import { livePopup, liveState } from "./live.js";
import { hasBar, isFull, passPage, popupPage } from "./pages.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../http.js").Routes} Routes */
/** @typedef {import("../domain/popup.js").Popup} Popup */

/**
 * A pop-up's page and its counts are the same for everyone, so a crowd shares a copy at the edge, never more than this
 * old, instead of each asking the database. site/js/shop/popup.js waits as long before it reloads for a new phase.
 * Checkout always reads what's left afresh.
 */
const KEPT = { edgeSeconds: 3, cache: "no-store" };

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
    if (!sameOrigin(request)) return json({ error: "Order from bakedinchelsea.com." }, { status: 403 });
    return placePreorder(request, env);
  }
  if (path === "/api/popup-early" && request.method === "POST") {
    if (!sameOrigin(request)) return json({ error: "Order from bakedinchelsea.com." }, { status: 403 });
    return earlyCheck(request, env);
  }
  const api = path.match(/^\/api\/popups\/([a-z0-9-]{2,40})$/);
  if (api && get) {
    return edgeCached(env, ctx, { key: `${url.origin}${path}`, ...KEPT }, async () => {
      const found = await shown(env.DB, api[1], new Date());
      return found ? json(found.view) : json({ error: "Not found" }, { status: 404 });
    });
  }
  const calendar = path.match(/^\/popups\/([a-z0-9-]{2,40})\/calendar\.ics$/);
  if (calendar && get) {
    const popup = await getPopup(env.DB, calendar[1]);
    if (popup?.status !== "published") return null;
    return calendarFile(popup, { title: popup.title, pageUrl: `${env.SITE_URL}/popups/${popup.id}` });
  }
  const show = path.match(/^\/popups\/([a-z0-9-]{2,40})$/);
  if (show && get) {
    const early = url.searchParams.has("early");
    const invite = await invitation(env.DB, url, show[1]);
    // Their own page, with their details on it: never kept.
    if (invite) return popupShow(env, url, show[1], { invite, early });
    const key = `${url.origin}${path}${early ? "?early" : ""}`;
    const kept = await edgeCached(
      env,
      ctx,
      { key, ...KEPT },
      async () => (await popupShow(env, url, show[1], { invite: null, early })) ?? new Response(null, { status: 404 }),
    );
    return kept.status === 404 ? null : kept;
  }
  const pass = path.match(/^\/pass\/(BIC-[A-Z0-9]{6})(\/calendar\.ics)?$/);
  if (pass && get) {
    const script = request.headers.get("accept")?.includes("application/json") ?? false;
    return script && !pass[2] ? passState(env, url, pass[1]) : passRoute(env, url, pass[1], Boolean(pass[2]));
  }
  return null;
}

/**
 * The pop-up, or a pass's collection window at it, as a file any calendar opens.
 * @param {Popup} popup
 * @param {{ title: string, pageUrl: string, window?: { startsAt: string, endsAt: string } }} event
 */
function calendarFile(popup, { title, pageUrl, window }) {
  const body = icsFor(
    {
      id: popup.id,
      title,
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
    { siteName: "Baked in Chelsea", pageUrl, now: new Date() },
  );
  return new Response(body, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `attachment; filename="${popup.id}.ics"`,
      "cache-control": "no-store",
    },
  });
}

/**
 * @param {NonNullable<Awaited<ReturnType<typeof shown>>>} found @param {Env} env @param {URL} url
 * @param {Pick<import("./pages.js").PageOptions, "menu" | "slicesOnly" | "invite" | "early">} more
 */
function pageOf({ popup, view }, env, url, more) {
  const options = {
    ...more,
    turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? "",
    cancelled: popup.status === "cancelled",
  };
  const next =
    options.cancelled || view.phase === "done"
      ? "Follow along for the next one."
      : isFull(view, options)
        ? "This pop-up is full. Leave your email to hear about the next one."
        : onlyCollecting(view)
          ? "Pre-orders are finished."
          : view.waitlist?.phase === "open"
            ? `Join the waitlist for a chance to choose your ${sliceWord(view.perPersonMax)} early.`
            : view.inviteOnly
              ? "Pre-orders are by invitation only."
              : view.preorders
                ? `Pre-order your ${sliceWord(view.perPersonMax)}, then just collect.`
                : "Walk in while slices last.";
  return shell({
    title: `${popup.title} · Baked in Chelsea`,
    description: `${popup.title} at ${popup.venue}, ${popup.area}. ${next}`,
    body: popupPage(view, options),
    noindex: Boolean(more.invite),
    url,
    script: "popup.js",
    stylesheet: "popups.css",
    dark: true,
    bodyClass: hasBar(view, options) ? "has-bar" : "",
    image: shareImage(popup.cover),
  });
}

/**
 * A pop-up's own page, or null when there's nothing to show.
 * @param {Env} env @param {URL} url @param {string} id
 * @param {{ invite: import("./pages.js").Invitee | null, early: boolean }} visitor
 */
async function popupShow(env, url, id, visitor) {
  const [found, menu, settings] = await Promise.all([
    shown(env.DB, id, new Date()),
    listProducts(env.DB, { includeHidden: true }),
    getSettings(env.DB),
  ]);
  if (!found) return null;
  // The link of someone who isn't invited is nobody's invitation once those slices have closed again, or before they open.
  const invite = visitor.invite?.released && !found.view.released ? null : visitor.invite;
  // Marina has let them in already, or they say they have early access and may be on the priority list. Checkout checks.
  const told = invite?.told || (visitor.early && found.view.listOnly);
  const view = told ? forList(found.view) : found.view;
  return page(
    pageOf({ ...found, view }, env, url, {
      menu,
      slicesOnly: settings.website === "popup",
      early: visitor.early,
      invite,
    }),
  );
}

/**
 * The home page while the website shows just the pop-up (worker/website.js): the pop-up's page, the same for everyone,
 * so it can be kept. Null when the pop-up has gone.
 * @param {Env} env @param {URL} url @param {string} id
 */
export async function popupHome(env, url, id) {
  const [found, menu] = await Promise.all([
    shown(env.DB, id, new Date()),
    listProducts(env.DB, { includeHidden: true }),
  ]);
  if (!found) return null;
  const home = new URL("/", url);
  return page(pageOf(found, env, home, { menu, slicesOnly: true }), { cache: HOME_CACHE });
}

/** A browser keeps the page but asks again each time, so flipping the switch in the admin shows on the next visit. */
export const HOME_CACHE = "no-cache";

/**
 * A pop-up and what the website shows of it, or null when there's nothing to show: no such pop-up, or a draft.
 * @param {Database} d1 @param {string} id @param {Date} now
 */
async function shown(d1, id, now) {
  const [live, waitlist] = await Promise.all([livePopup(d1, id, now), waitlistOfPopup(d1, id, now)]);
  if (!live || live.popup.status === "draft") return null;
  return { popup: live.popup, view: publicView(live, popupWaitlist(waitlist, id, now)) };
}

/**
 * The invitee whose link opened the page, from the waitlist (`?w=<signup>&k=<key>`) or the priority list
 * (`?p=<place>`), so the page can greet them and fill in their details, or once they have paid, point them to their
 * pass. The page sends the link's values back at checkout: they, and not the details typed, are what use the
 * invitation or the place.
 * @param {Database} d1 @param {URL} url @param {string} popupId
 * @returns {Promise<import("./pages.js").Invitee | null>}
 */
async function invitation(d1, url, popupId) {
  const link = Object.fromEntries(["w", "k", "p"].map((name) => [name, url.searchParams.get(name)]));
  const who = await invitee(d1, link, popupId, new Date());
  if (!who) return null;
  const pass = await paidPassOf(d1, who, popupId);
  const { name, email, phone, link: proof, placeId, released, told } = who;
  return {
    name,
    email,
    phone,
    link: proof,
    onList: placeId !== null,
    released,
    told,
    pass: pass ? `/pass/${pass.id}?k=${pass.accessKey}` : null,
  };
}

const ID = /^[0-9a-f-]{36}$/;

/**
 * Who a personal link was sent to: the signup its secret proves, when it is an invitation to this pop-up, or the place
 * on the priority list it names. `released`: a signup of this pop-up's waitlist that isn't invited, whose link counts
 * only while some slices are open to all of it.
 * @param {Database} d1 @param {unknown} link  `{ w, k }` or `{ p }`, as the link and the page's checkout carry them.
 * @param {string} popupId @param {Date} now
 */
async function invitee(d1, link, popupId, now) {
  const { w, k, p } = link !== null && typeof link === "object" ? /** @type {Record<string, unknown>} */ (link) : {};
  if (typeof p === "string" && ID.test(p)) {
    const place = await priorityPlace(d1, p, popupId, now);
    return place && { ...place, link: { p }, signupId: null, placeId: place.id, released: false };
  }
  if (typeof w !== "string" || typeof k !== "string" || !ID.test(w)) return null;
  const entry = await entryKeys(d1, w);
  if (!entry || !sameSecret(k, entry.accessKey)) return null;
  const released = entry.invitePopupId !== popupId;
  if (released && entry.popupId !== popupId) return null;
  const { name, email, phone } = entry;
  const told = released || entry.inviteOpen;
  return { name, email, phone, link: { w, k }, signupId: entry.id, placeId: null, released, told };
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

/** A pass, for whoever has its link. @param {Env} env @param {URL} url @param {string} id */
async function passByLink(env, url, id) {
  const found = await getPass(env.DB, id);
  return found && sameSecret(url.searchParams.get("k") ?? "", found.pass.accessKey) ? found : null;
}

/**
 * Where a checkout stands and what it holds, for the pop-up's page when its buyer comes back to it
 * (site/js/shop/popup.js).
 * @param {Env} env @param {URL} url @param {string} id
 */
async function passState(env, url, id) {
  const found = await passByLink(env, url, id);
  const popup = found && (await getPopup(env.DB, found.popupId));
  if (!popup || popup.status === "draft") return json({ error: "Not found" }, { status: 404 });
  const { pass } = found;
  return json({
    stage: passStage(pass, popup, new Date()),
    until: pass.holdUntil && shortMoment(pass.holdUntil),
    lines: pass.lines.map(({ slug, qty }) => ({ slug, qty })),
    windowId: pass.windowId,
  });
}

/** @param {Env} env @param {URL} url @param {string} id @param {boolean} ics */
async function passRoute(env, url, id, ics) {
  const found = await passByLink(env, url, id);
  if (!found) return null;
  // The passport stamps only show on the page, not in the calendar file.
  const [popup, card] = await Promise.all([
    getPopup(env.DB, found.popupId),
    ics ? null : passportOf(env.DB, { emailKey: found.emailKey, phone: found.pass.phone }, new Date()),
  ]);
  // A pop-up Marina has taken back to draft isn't hers to show yet, not even to someone whose checkout for it lapsed.
  if (!popup || popup.status === "draft") return null;
  const { pass } = found;
  const link = `${env.SITE_URL}/pass/${pass.id}?k=${pass.accessKey}`;
  if (ics) {
    const window = windowsOf(popup).find((w) => w.id === pass.windowId);
    return calendarFile(popup, { title: `${popup.title}, pass ${pass.id}`, pageUrl: link, window });
  }
  if (!card) return null;
  return page(
    shell({
      title: `Pass ${pass.id} · Baked in Chelsea`,
      description: `Your pass for ${popup.title}.`,
      body: passPage({
        popup,
        pass,
        link,
        passport: passport(card.stamps, card.used),
        now: new Date(),
        justPaid: url.searchParams.has("paid"),
      }),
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
  `No early access found for these details. Open your invitation link, or sign in and order with the same email.${inviteOnly(popup) ? "" : ` Pre-orders open to everyone ${shortMoment(opensAt(popup))}.`}`;

/**
 * How a buyer may pre-order in an early window: with their waitlist invitation or a place on the priority list, which
 * the pass then uses, with the link sent to the whole waitlist while some slices are open to it, or with a passport
 * reward. Null when they may not. They show who they are with their personal
 * link, or by being signed in with the email the order is for (`account`): an email and a phone anyone could have typed
 * don't count. `except` leaves out the checkouts a new one is about to replace, so replacing an early checkout doesn't
 * spend early access twice. `letInOnly`: early access hasn't opened, so only who Marina has let in already may order:
 * told on the priority list, or invited from the waitlist to order now.
 * @param {Database} d1 @param {Popup} popup
 * @param {{ emailKey: string, phone: string, invite: unknown, account: { emailKey: string } | null, letInOnly: boolean }} who
 * @param {Date} now @param {string[]} except
 * @returns {Promise<{ priorityId: string | null, release: { entryId: string, each: number } | null, onList: boolean, passport: boolean } | null>}
 */
async function earlyAccessOf(d1, popup, { emailKey, phone, invite, account, letInOnly }, now, except) {
  const invited = await invitee(d1, invite, popup.id, now);
  const accountKey = account?.emailKey === emailKey ? emailKey : null;
  const [signupId, placeId] = [invited?.signupId ?? null, invited?.placeId ?? null];
  const [place, card] = await Promise.all([
    priorityFor(d1, { accountKey, signupId, placeId, letInOnly }, popup.id, now, except),
    accountKey && !letInOnly ? passportOf(d1, { emailKey, phone }, now, except) : { stamps: 0, used: 0 },
  ]);
  const way = { priorityId: null, release: null, onList: false, passport: false };
  if (place) return { ...way, priorityId: place.id, onList: place.onList };
  const each = releasing(popup) && invited?.released && popup.rounds?.each;
  if (each && signupId) return { ...way, release: { entryId: signupId, each } };
  return passport(card.stamps, card.used).rewards > 0 ? { ...way, passport: true } : null;
}

/**
 * Whether a buyer may pre-order in a pop-up's early window, asked as soon as their email and phone are typed so
 * someone without early access learns it before choosing slices, not at Pay. Checkout checks again, the same way.
 * @param {Request} request @param {Env} env
 */
async function earlyCheck(request, env) {
  const body = (await jsonBody(request)) ?? {};
  const now = new Date();
  const { email, phone } = buyerOf(body);
  if (!isEmail(email) || !phone) return refuse("Not found", 404);
  const key = emailKey(email);
  const who = { clientKey: await clientKeyOf(request, env), replaces: replacedCheckout(body.replaces) };
  const [popup, open, account] = await Promise.all([
    getPopup(env.DB, str(body.popupId, 40)),
    openCheckouts(env.DB, who, now),
    accountSession(request, env, now),
  ]);
  if (popup?.status !== "published") return refuse("Not found", 404);
  const mine = open.filter((o) => o.own && o.popupId === popup.id).map((o) => o.id);
  const letInOnly = now.getTime() < Date.parse(earlyFrom(popup) ?? "");
  const buyer = { emailKey: key, phone, invite: body.invite, account, letInOnly };
  const early = await earlyAccessOf(env.DB, popup, buyer, now, mine);
  const share = early?.onList ? "left" : early?.release ? "forAll" : "forOthers";
  return json(early ? { early: true, share } : { early: false, message: notEarly(popup) });
}

/** @param {Request} request @param {Env} env */
async function placePreorder(request, env) {
  const body = await jsonBody(request);
  if (!body) return refuse("Something went wrong. Refresh the page and try again.");
  const now = new Date();
  const popupId = str(body.popupId, 40);
  const buyer = buyerOf(body);
  const { email } = buyer;
  const key = emailKey(email);
  const clientKey = await clientKeyOf(request, env);
  // Everything checkout reads, asked for at once rather than one query after another, so it waits for the database
  // once, not five times. The checks below still run in their order, so a refusal reads the same as before.
  const [current, settings, open, passes, account] = await Promise.all([
    livePopup(env.DB, popupId, now),
    getSettings(env.DB),
    openCheckouts(env.DB, { clientKey, replaces: replacedCheckout(body.replaces) }, now),
    passesOf(env.DB, popupId, now),
    accountSession(request, env, now),
  ]);
  if (!current || current.popup.status === "draft") return refuse("This pop-up isn’t accepting pre-orders.", 404);
  const { popup } = current;
  if (!settings.ordersOpen) return refuse("Pre-orders are temporarily paused. Try again later.");

  const checked = checkBuyer(buyer);
  if (!checked.ok) return refuse(checked.error);
  const { phone } = checked.customer;

  const parsed = parsePreorder(body.lines, body.windowId, popup);
  if (!parsed.ok) return refuse(parsed.error);
  const preorder = parsed.value;

  // A buyer who goes back and checks out again replaces their earlier checkout for this pop-up. It has to be theirs
  // (see OWN_CHECKOUT in db/rows.js): someone who knows their email and phone can't cancel it. The new checkout is
  // judged as if the old one had let go, and the old one is cancelled only once the new one can be paid, so a refused
  // change leaves the buyer with what they had.
  const mine = open.filter((o) => o.own && o.popupId === popup.id);
  const replaces = mine.map((o) => o.id);
  const live = liveWithout(
    current,
    passes.filter((p) => replaces.includes(p.id)),
    now,
  );

  /** What lets this pass in early, if anything. */
  let early = null;
  if (live.listPhase === "early") {
    const letInOnly = live.phase !== "early";
    early = await earlyAccessOf(
      env.DB,
      popup,
      { emailKey: key, phone, invite: body.invite, account, letInOnly },
      now,
      replaces,
    );
    if (!early)
      return letInOnly && !popup.listOpen
        ? refuse(closedMessage(popup, live.phase), 409)
        : refuse(notEarly(popup), 403);
  } else if (live.listPhase !== "open") {
    return refuse(closedMessage(popup, live.listPhase), 409);
  }

  const cutoff = Date.parse(cutoffAt(popup));
  if (cutoff - now.getTime() < MIN_HOLD_MS)
    return refuse(
      `Pre-orders are closing and there isn’t enough time to complete payment.${walkinsToo(welcomesWalkins(popup))}`,
      409,
    );
  const held = holdEnd(
    now,
    settings.holdMinutes,
    mine.map((o) => o.began),
  );
  if (held.getTime() - now.getTime() < MIN_HOLD_MS) return refuse(HELD_TOO_LONG, 409);
  const holdUntil = new Date(Math.min(held.getTime(), cutoff));

  const others = open.filter((o) => !mine.includes(o) && !o.placed);
  const unpaidMax = unpaidSlicesMax(popup);
  const unpaid = { popupId: popup.id, clientKey, replaces, slices: preorder.slices, max: unpaidMax };
  if (
    clientKey &&
    !early?.priorityId &&
    !early?.release &&
    (others.length >= OPEN_PASSES_PER_CLIENT || !(await mayHoldUnpaid(env.DB, unpaid, now)))
  )
    return refuse(
      "Too many open checkouts from your connection. Complete them or wait for them to expire, then try again.",
      429,
    );

  const who = { emailKey: key, phone, clientKey };
  const onList = early?.onList ?? false;
  const release = early?.release ?? null;
  const way = { onList, each: release?.each ?? null };
  const before =
    linkUsed(passes, release, replaces) ??
    preorderProblem(popup, live, preorder, await slicesHeldBy(env.DB, popup.id, who, replaces, now), way);
  if (before) return refuse(before, 409);

  const pass = {
    id: newOrderId(),
    accessKey: newAccessKey(),
    popupId: popup.id,
    ...checked.customer,
    emailKey: key,
    pickupDate: eventDate(popup),
    windowId: preorder.windowId,
    lines: preorder.lines,
    slices: preorder.slices,
    unitPriceSen: popup.priceSen,
    pointsEarn: pointsFor(
      {
        lines: [{ slug: "", qty: preorder.slices, unitPriceSen: popup.priceSen }],
        paidSen: preorder.slices * popup.priceSen,
        date: "",
      },
      settings.points,
    ),
    holdUntil: holdUntil.toISOString(),
    clientKey,
    unpaidMax,
    priorityId: early?.priorityId ?? null,
    release,
    onList,
    passport: early?.passport ?? false,
    replaces,
  };
  if (!(await insertPassIfRoom(env.DB, pass, now))) {
    const [after, stillMine, slices] = await Promise.all([
      liveState(env.DB, popup, now),
      passesOf(env.DB, popup.id, now),
      slicesHeldBy(env.DB, popup.id, who, replaces, now),
    ]);
    const left = liveWithout(
      after,
      stillMine.filter((p) => p.status === "pending_payment" && replaces.includes(p.id)),
      now,
    );
    return refuse(
      linkUsed(stillMine, release, replaces) ??
        preorderProblem(popup, left, preorder, slices, way) ??
        "The selected slices are no longer available. Refresh the page and select again.",
      409,
    );
  }

  const products = preorder.lines.map((l) => ({
    name: `${l.name} slice, ${popup.title}`,
    priceSen: popup.priceSen,
    qty: l.qty,
  }));
  const payment = await openPayment(env, pass, products, mine);
  if (!payment.ok) return refuse(payment.error, payment.code === "conflict" ? 409 : 502);
  return json({ url: payment.url, orderId: pass.id, orderKey: pass.accessKey });
}

/**
 * Why a link sent to the whole waitlist can't buy again, or null if it can: each makes one pre-order, whoever holds it
 * and wherever they opened it. insertPassIfRoom decides; this only finds the words.
 * @param {import("../db/passes.js").Pass[]} passes @param {{ entryId: string } | null} release @param {string[]} replaces
 */
function linkUsed(passes, release, replaces) {
  const pass = passes.find(
    (p) => release && p.releasedTo === release.entryId && p.status !== "cancelled" && !replaces.includes(p.id),
  );
  if (!pass) return null;
  return pass.status === "pending_payment" ? OPEN_ALREADY : "Your link has already been used for a pre-order.";
}

/** @param {Popup} popup @param {import("../domain/popup.js").Phase} phase */
export function closedMessage(popup, phase) {
  if (phase === "upcoming")
    return inviteOnly(popup) ? "Pre-orders are by invitation only." : `Pre-orders open ${shortMoment(opensAt(popup))}.`;
  const walkins = walkinsToo(welcomesWalkins(popup));
  if (phase === "sold_out") return `Pre-orders are sold out.${walkins}`;
  if (phase === "closed" || phase === "live") return `Pre-orders are closed.${walkins}`;
  if (phase === "cancelled") return "This pop-up is cancelled.";
  return "This pop-up has ended.";
}
