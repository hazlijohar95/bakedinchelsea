// @ts-check
// The public side of the waitlist: the page, joining it, the confirmation link, and a small state answer for the
// home page. Joining emails a code that opens their account (worker/account/session.js). It answers the same whether the
// email was new or already there, so the form can't be used to find out who is on the list; the share link, which would
// tell, comes in the email and in the account.

import { codeEmail, codeRoom, deliverCode } from "../account/notify.js";
import { accountSession, codeCookie, codeWaiting, dropCode, issueCode } from "../account/session.js";
import { signupLink } from "../db/accounts.js";
import { getPopup } from "../db/popups.js";
import {
  answersOf,
  confirmEntry,
  countEntries,
  currentWaitlist,
  entryKeys,
  getWaitlist,
  joinsFrom,
  joinWaitlist,
  menuCakes,
} from "../db/waitlist.js";
import { DRAWN } from "../domain/catalog.js";
import { cutoffAt, emailKey, inviteOnly } from "../domain/popup.js";
import {
  flavourChoices,
  joinUrl,
  offerOf,
  parseSignup,
  SHOW_COUNT_FROM,
  theWaitlist,
  waitlistPhase,
} from "../domain/waitlist.js";
import { answersUrl, shareUrl } from "../emails/waitlist.js";
import { clientKeyOf } from "../guard.js";
import { edgeCached, isEmail, json, normalisePhone, page, redirect, sameOrigin } from "../http.js";
import { FORM_LIMITS, hasRoom } from "../notify.js";
import { logEvent } from "../security/log.js";
import { hmacHex, sameSecret } from "../security/secrets.js";
import { shareImage, shell } from "../shop/layout.js";
import { sendFull, sendJoined } from "./notify.js";
import { confirmPage, joinedPanel, waitlistPage } from "./pages.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../http.js").Routes} Routes */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../domain/waitlist.js").Offer} Offer */
/** @typedef {import("./pages.js").Refused} Refused */
/** @typedef {import("./pages.js").Done} Done */

/** Query values the page carries into the form, so a share code and a campaign link are kept with the signup. */
const CARRY = ["ref", "utm_source", "utm_medium", "utm_campaign"];
/** The signup's id and secret, from the email's "Change my answers" link: they let its owner answer again. */
const OWNER = ["w", "k"];

/**
 * How many codes one network's signups get at once in a day, so that nobody can use up the day's emails. After that the
 * cron sends a link to confirm instead, sharing its runs out between networks. A phone company's customers share an
 * address too: they can still ask for a code on /account.
 */
const AT_ONCE_PER_NETWORK = 30;

/**
 * What ties a thank-you to its confirmation link in the browser (site/js/shop/waitlist.js): the same for an address
 * whether it was new to the list or already on it, and nothing anyone could look up, so it doesn't tell which.
 * @param {Env} env @param {string} waitlistId @param {string} email
 */
async function markOf(env, waitlistId, email) {
  const hash = await hmacHex(`waitlist-mark:${env.TURNSTILE_SECRET ?? ""}`, `${waitlistId}:${emailKey(email)}`);
  return hash.slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

/** Which cake a browser was given, kept only to give it the same one again. */
const CAKE_COOKIE = "waitlist_cake";

/**
 * The cake this visitor builds: the one their browser already has, else any drawn cake on offer, all equally likely.
 * It is picked here rather than by the page's script, so the room never changes colour in front of them.
 * @param {Offer | null} offer @param {unknown[]} had  Where theirs may be named, best first.
 */
function cakeFor(offer, ...had) {
  const offered = DRAWN.filter((slug) => offer?.cakes.some((c) => c.drawing === slug));
  const cakes = offered.length ? offered : DRAWN;
  const theirs = had.find((slug) => typeof slug === "string" && cakes.includes(slug));
  return typeof theirs === "string" ? theirs : cakes[Math.floor(Math.random() * cakes.length)];
}

/** @param {Request} request */
const cakeCookie = (request) =>
  new RegExp(`(?:^|;\\s*)${CAKE_COOKIE}=([a-z-]+)`).exec(request.headers.get("cookie") ?? "")?.[1];

/** @param {string} cake */
const keepCake = (cake) => ({
  "set-cookie": `${CAKE_COOKIE}=${cake}; Path=/waitlist; Max-Age=${90 * 86_400}; HttpOnly; Secure; SameSite=Lax`,
});

/** @type {Routes} */
export async function waitlistRoutes(request, env, ctx, url) {
  const path = url.pathname.replace(/\/+$/, "");
  const get = request.method === "GET" || request.method === "HEAD";
  if (path === "/api/waitlist" && get) {
    // The home page asks on every view; a few seconds at the edge turns a launch crowd into one read per data centre.
    const keep = { key: `${url.origin}/api/waitlist`, edgeSeconds: 30, cache: "public, max-age=30" };
    return edgeCached(env, ctx, keep, () => stateApi(env));
  }
  if (path === "/waitlist" && get) return showPage(request, env, url, null, null);
  if (path === "/waitlist" && request.method === "POST") {
    if (!sameOrigin(request)) return json({ error: "Join from bakedinchelsea.com." }, { status: 403 });
    return join(request, env, ctx, url);
  }
  if (path === "/waitlist/confirm" && get) return confirm(request, env, url);
  return null;
}

/** @param {Env} env */
async function stateApi(env) {
  const w = await currentWaitlist(env.DB, new Date());
  if (!w) return json({ waitlist: null });
  const count = await countEntries(env.DB, w.id);
  const phase = waitlistPhase(w, new Date());
  return json({
    waitlist: {
      title: w.title,
      phase,
      opensAt: w.opensAt,
      closesAt: w.closesAt,
      count: count >= SHOW_COUNT_FROM ? count : null,
      url: joinUrl(phase),
    },
  });
}

/** What the form asks about, and the pop-up it's for. @param {Env} env @param {Waitlist} w */
async function offerFor(env, w) {
  const [menu, popup] = await Promise.all([menuCakes(env.DB), w.popupId ? getPopup(env.DB, w.popupId) : null]);
  return { popup, offer: offerOf(w, popup, menu) };
}

/**
 * The page, as it stands now: before, open or closed. `refused` shows a no-JavaScript post's problem with its values;
 * `done` shows the thank-you panel in place of the form.
 * @param {Request} request @param {Env} env @param {URL} url @param {Refused | null} refused @param {Done | null} done
 * @param {number} [status] @param {string} [cake]  The cake the posted form was built with.
 */
async function showPage(request, env, url, refused, done, status = 200, cake = "") {
  const now = new Date();
  const w = await currentWaitlist(env.DB, now);
  if (!w) return null;
  const phase = waitlistPhase(w, now);
  const [count, { popup, offer }] = await Promise.all([countEntries(env.DB, w.id), offerFor(env, w)]);
  /** @type {Record<string, string>} */
  const carry = {};
  for (const key of CARRY) {
    const value = (refused?.values[key] ?? url.searchParams.get(key) ?? "").toString().slice(0, 40);
    if (value) carry[key] = value;
  }
  for (const key of OWNER) {
    const value = (refused?.values[key] ?? url.searchParams.get(key) ?? "").toString().slice(0, 64);
    if (value) carry[key] = value;
  }
  // Someone signed in who has joined already sees that, on any device. "?new" asks for the questions all the same, for a
  // second person, and the emailed link to change their answers carries its own key.
  const session =
    done || refused || carry.w || url.searchParams.has("new") ? null : await accountSession(request, env, now);
  const signup = session && (await signupLink(env.DB, session.emailKey, w.id));
  // Their own link opens the form with what they answered before, so changing one answer doesn't lose the others.
  const before =
    phase === "open" && !done && !refused && carry.w && carry.k
      ? await answersOf(env.DB, w.id, { id: carry.w, key: carry.k })
      : null;
  const theirs = cakeFor(offer, cake, cakeCookie(request));
  const view = {
    cake: theirs,
    waitlist: w,
    phase,
    count,
    offer,
    popup: popup?.status === "published" ? { title: popup.title, url: `/popups/${popup.id}` } : null,
    inviteOnly: popup?.status === "published" && inviteOnly(popup),
    over:
      popup?.status === "cancelled" || (popup?.status === "published" && now.getTime() >= Date.parse(cutoffAt(popup))),
    turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? "",
    carry,
    refused,
    answers: before && { ...before, slices: String(before.slices), updates: before.updates ? "1" : "" },
    done,
    member:
      session && signup
        ? { email: session.email, change: answersUrl("", { id: signup.id, accessKey: signup.key }) }
        : null,
  };
  return page(
    shell({
      title: `${w.title} waitlist · Baked in Chelsea`,
      description:
        phase === "closed"
          ? `The waitlist for ${w.title} is closed.`
          : `Join ${theWaitlist(w.title)}. Slices are cut by hand, so invitations to pre-order go out by email. Not first come, first served.`,
      body: waitlistPage(view),
      url,
      script: "waitlist.js",
      stylesheet: "waitlist.css",
      dark: true,
      noindex: Boolean(done || refused || before),
      image: shareImage(popup?.status === "published" ? popup.cover : undefined),
    }),
    { status, headers: keepCake(theirs) },
  );
}

/**
 * Read a join from JSON (the page's script) or a posted form (no JavaScript) into one shape.
 * @param {Request} request
 * @returns {Promise<{ json: boolean, read: (k: string) => unknown, readAll: (k: string) => unknown[], values: Record<string, string | string[]> } | null>}
 */
async function readJoin(request) {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const parsed = await request.json().catch(() => null);
    if (parsed === null || typeof parsed !== "object") return null;
    const body = /** @type {Record<string, unknown>} */ (parsed);
    return {
      json: true,
      read: (k) => body[k],
      readAll: (k) => (Array.isArray(body[k]) ? /** @type {unknown[]} */ (body[k]).slice(0, 20) : []),
      values: {},
    };
  }
  const form = await request.formData().catch(() => null);
  if (!form) return null;
  /** @type {Record<string, string | string[]>} */
  const values = {};
  for (const key of new Set(form.keys())) {
    const all = form
      .getAll(key)
      .filter((v) => typeof v === "string")
      .map((v) => String(v).slice(0, 300));
    values[key] = all.length > 1 ? all : (all[0] ?? "");
  }
  return {
    json: false,
    read: (k) => form.get(k),
    readAll: (k) => form.getAll(k).slice(0, 20),
    values,
  };
}

/** @param {Request} request @param {Env} env @param {ExecutionContext} ctx @param {URL} url */
async function join(request, env, ctx, url) {
  const input = await readJoin(request);
  if (!input) return json({ error: "Something went wrong. Refresh the page and try again." }, { status: 400 });
  const cake = String(input.read("cake") ?? "");
  /** @param {string} error @param {string} field @param {number} status */
  const refuse = (error, field, status) =>
    input.json
      ? json({ error, field }, { status })
      : showPage(request, env, url, { values: input.values, error, field }, null, status, cake).then(
          (r) => r ?? json({ error }, { status }),
        );

  const now = new Date();
  const w = await currentWaitlist(env.DB, now);
  if (!w) return refuse("No waitlist is currently open.", "", 404);
  const phase = waitlistPhase(w, now);
  if (phase === "before") return refuse(`The waitlist isn’t open yet.`, "", 409);
  if (phase === "closed") return refuse("The waitlist is closed.", "", 409);

  const { offer } = await offerFor(env, w);
  /**
   * The thank-you: for the script, the panel's markup to put in place of the poster, drawn here so both read alike; for
   * a plain post, the whole page.
   * @param {Done} done @param {string} [cookie]
   */
  const thank = async (done, cookie) => {
    const theirs = cakeFor(offer, cake, cakeCookie(request));
    const response =
      (input.json ? null : await showPage(request, env, url, null, done, 200, cake)) ??
      json({ ok: true, html: joinedPanel(done, w, theirs).value });
    if (cookie) response.headers.append("set-cookie", cookie);
    return response;
  };

  const name = typeof input.read("name") === "string" ? String(input.read("name")).trim().slice(0, 100) : "";
  const email = typeof input.read("email") === "string" ? String(input.read("email")).trim().slice(0, 254) : "";
  // A bot fills every box, including the one people never see. It gets the same thank-you and nothing is stored.
  const trap = input.read("website");
  if (typeof trap === "string" && trap.trim()) {
    // Counted, so a person whose autofill fills the hidden box would show up in the logs.
    logEvent("waitlist_trap", { path: "/waitlist" });
    return thank({ name, email, share: null, signup: await markOf(env, w.id, email) });
  }

  const parsed = parseSignup(input.read, input.readAll, {
    flavours: flavourChoices(offer),
    slices: offer.slices,
    normalisePhone,
    isEmail,
  });
  if (!parsed.ok) return refuse(parsed.error, parsed.field, 400);

  const clientKey = await clientKeyOf(request, env);
  const session = await accountSession(request, env, now);
  // Signed in with this address, so any signup it already has is theirs to change.
  const signedIn = session?.emailKey === parsed.value.emailKey;
  const link = (signedIn ? await signupLink(env.DB, parsed.value.emailKey, w.id) : null) ?? {
    id: String(input.read("w") ?? "").slice(0, 36),
    key: String(input.read("k") ?? "").slice(0, 64),
  };
  // Worked out before joining and for everyone alike, so what the thank-you says never tells who was already on the list.
  const [joins, joinedRoom, codes] = await Promise.all([
    joinsFrom(env.DB, clientKey, now),
    hasRoom(env, FORM_LIMITS.joined, now),
    codeRoom(env.DB, clientKey, now),
  ]);
  const busy = joins >= AT_ONCE_PER_NETWORK || !joinedRoom || codes === "full";
  const joined = await joinWaitlist(env.DB, w.id, parsed.value, clientKey, now, link);
  if (!joined) return refuse("The waitlist is closed.", "", 409);
  if (joined.filled) ctx.waitUntil(sendFull(env, w));
  const outgoing = {
    id: joined.id,
    waitlistId: w.id,
    accessKey: joined.accessKey,
    code: joined.code,
    name: joined.name,
    email: joined.email,
    popupId: null,
  };
  const byLink = link.id === joined.id && sameSecret(link.key, joined.accessKey);
  const mine = joined.created || byLink || (!joined.confirmed && joined.phone === parsed.value.phone);
  if (signedIn) {
    await confirmEntry(env.DB, joined.id, now);
    return input.json ? json({ ok: true, url: "/account" }) : redirect("/account");
  }
  // Their own link proved the address already, so there is nothing to enter a code for.
  // The code confirms this signup only when it was made here: one already there may be anyone's.
  const issued = byLink
    ? null
    : await issueCode(env.DB, parsed.value.email, now, { clientKey, signupId: mine ? joined.id : null });
  if (issued) {
    const first = joined.created && !busy;
    // Over the network's share or the day's, nothing goes now; the cron writes to them.
    if (first || (!joined.created && codes !== "full"))
      ctx.waitUntil(
        deliverCode(env, issued, (i) =>
          // Not theirs as far as we can tell, so nothing changed: the email says so, and the account can change it.
          first ? sendJoined(env, outgoing, w, i) : codeEmail(env, { kept: !mine })(i),
        ),
      );
    else await dropCode(env.DB, issued.secret);
  }
  // Too soon after another code for one to go now. That one works here only if this browser asked for it.
  const waiting = issued || byLink ? null : await codeWaiting(request, env, now);
  const here = Boolean(waiting?.live && emailKey(waiting.email) === parsed.value.emailKey);
  return thank(
    {
      code: issued ? (busy ? "busy" : "sent") : here ? "sent" : "earlier",
      name: parsed.value.name,
      email: parsed.value.email,
      share: byLink ? shareUrl(env.SITE_URL, joined) : null,
      confirmed: byLink,
      signup: await markOf(env, w.id, parsed.value.email),
    },
    issued ? codeCookie(env).set(issued.secret) : undefined,
  );
}

/** `/waitlist/confirm?w=<signup>&k=<key>`: mark the email confirmed. @param {Request} request @param {Env} env @param {URL} url */
async function confirm(request, env, url) {
  const id = url.searchParams.get("w") ?? "";
  const entry = /^[0-9a-f-]{36}$/.test(id) ? await entryKeys(env.DB, id) : null;
  const ok = entry !== null && sameSecret(url.searchParams.get("k") ?? "", entry.accessKey);
  if (ok) await confirmEntry(env.DB, entry.id, new Date());
  const w = entry ? await getWaitlist(env.DB, entry.waitlistId) : null;
  const cake = cakeFor(w && (await offerFor(env, w)).offer, cakeCookie(request));
  return page(
    shell({
      title: "Waitlist · Baked in Chelsea",
      description: "Your waitlist entry.",
      body: confirmPage(
        {
          ok,
          name: ok ? entry.name : "",
          share: ok ? shareUrl(env.SITE_URL, entry) : null,
          change: ok && w && waitlistPhase(w, new Date()) === "open" ? answersUrl("", entry) : null,
          signup: ok ? await markOf(env, entry.waitlistId, entry.email) : "",
        },
        w,
        cake,
      ),
      url,
      script: "waitlist.js",
      stylesheet: "waitlist.css",
      dark: true,
      noindex: true,
    }),
    { status: ok ? 200 : 404, headers: keepCake(cake) },
  );
}
