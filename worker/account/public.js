// @ts-check
// A customer's account: signing in with an emailed code, the page itself, and receipts. Everyone who has joined a
// waitlist or bought something has one already, so there is no sign-up. Asking for a code answers the same for every
// address, so nobody can find out who is a customer. docs/accounts.md explains it.

import {
  confirmSignup,
  detailsOf,
  hasRecords,
  recordsOfAccount,
  saveDetails,
  signupLink,
  startUpdates,
} from "../db/accounts.js";
import { listProducts } from "../db/menu.js";
import { getsNews, stopNews } from "../db/news.js";
import { addOccasion, occasionExists, occasionsOf, removeOccasion } from "../db/occasions.js";
import { getOrder } from "../db/orders.js";
import { passportOf } from "../db/passes.js";
import { pointsOf } from "../db/points.js";
import { listPopups } from "../db/popups.js";
import { getSettings } from "../db/settings.js";
import { currentWaitlist, entryKeys } from "../db/waitlist.js";
import { websiteNow } from "../db/website.js";
import { publicView } from "../domain/live.js";
import { isYearDay, OCCASIONS_MAX } from "../domain/occasions.js";
import { emailKey, mailbox, passport } from "../domain/popup.js";
import { clientKeyOf } from "../guard.js";
import { field, isEmail, json, normalisePhone, page, redirect, sameOrigin } from "../http.js";
import { liveState } from "../popups/live.js";
import { logEvent } from "../security/log.js";
import { sameSecret } from "../security/secrets.js";
import { shell } from "../shop/layout.js";
import { datesPage, newsPage, stopNewsPage, stopPage } from "./dates.js";
import { codeEmail, codeRoom, deliverCode } from "./notify.js";
import { accountPage, detailsPage, noReceipt, receiptPage, signInPage } from "./pages.js";
import {
  accountSession,
  codeCookie,
  codeWait,
  codeWaiting,
  issueCode,
  redeemCode,
  signOut,
  signOutEverywhere,
} from "./session.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../http.js").Html} Html */
/** @typedef {import("../http.js").Routes} Routes */

const HOME = "/account";
const DATES = `${HOME}/dates`;
/** Where someone asks to hear about the next pop-up. */
const NEWS = `${HOME}/news`;
/** The account's own pages that signing in can lead to. Nothing else gets through, so a link can't send anyone away. */
const OWN_PAGE = /^(?:dates|details|news|receipt\/BIC-[A-Z0-9]{6})$/;
/** What `?next=` says, or the page asked for while signed out. @param {URL} url */
const wanted = (url) => {
  const path = url.pathname.replace(/\/+$/, "").slice(HOME.length + 1);
  return OWN_PAGE.test(path) ? path : (url.searchParams.get("next") ?? "");
};
/** A pop-up someone signs in for, to use their early access: a place on the priority list, or their stamps. */
const POPUP = /^popups\/[a-z0-9-]{2,40}$/;
/** Where signing in leads: the account, unless `?next=` names one of the pages that ask for it. @param {URL} url */
const nextOf = (url) => {
  const next = wanted(url);
  if (next === "checkout") return "/checkout";
  if (POPUP.test(next)) return `/${next}?early`;
  return OWN_PAGE.test(next) ? `${HOME}/${next}` : HOME;
};
/** That choice, carried along the way. @param {URL} url */
const carried = (url) => (nextOf(url) === HOME ? "" : `?next=${wanted(url)}`);
/** The sign-in page, with a word on how they got there. @param {URL} url @param {string} flag */
const signInUrl = (url, flag) => `${HOME}?${flag}${carried(url).replace("?", "&")}`;

const WRONG_CODE = "Incorrect code. Check the email and try again.";
const CODE_OVER = "Code expired. Request a new one below.";
const ASK_AGAIN = "Code expired. Request a new one.";

/** @param {Request} request */
const fromScript = (request) => request.headers.get("accept")?.includes("application/json") ?? false;

const NO_CODES = "Daily code limit reached. Use a link from an earlier email, or try again tomorrow.";

/** @param {number} ms */
const inMinutes = (ms) => (ms <= 60_000 ? "in a minute" : `in ${Math.ceil(ms / 60_000)} minutes`);

/** @param {URL} url @param {string} title @param {Html} body @param {{ status?: number, cookie?: string | null }} [options] */
const show = (url, title, body, { status = 200, cookie = null } = {}) =>
  page(
    shell({
      title: `${title} · Baked in Chelsea`,
      description: "Your waitlist status, passes and receipts.",
      body,
      url,
      script: "account.js",
      stylesheet: "account.css",
      dark: true,
      noindex: true,
    }),
    { status, headers: cookie ? { "set-cookie": cookie } : {} },
  );

/** @type {Routes} */
export async function accountRoutes(request, env, ctx, url) {
  const path = url.pathname.replace(/\/+$/, "");
  if (path !== HOME && !path.startsWith(`${HOME}/`)) return null;
  const now = new Date();
  // From a reminder's email, so it works without signing in. Opening it changes nothing: mail apps open links too.
  const stop = /^\/account\/dates\/stop\/([\w-]{20,60})$/.exec(path);
  // The same, from an email about a pop-up. Mail apps post here too, for their own unsubscribe button (RFC 8058).
  const news = /^\/account\/news\/stop\/([\w-]{1,60})$/.exec(path);
  if (request.method === "POST") {
    if (!sameOrigin(request)) return json({ error: "Sign in from bakedinchelsea.com." }, { status: 403 });
    if (stop) {
      await removeOccasion(env.DB, stop[1], now);
      return show(url, "Reminder stopped", stopPage(true));
    }
    if (news) {
      await stopNews(env.DB, news[1]);
      return show(url, "Unsubscribed", stopNewsPage(true));
    }
    if (path === NEWS) return askForNews(request, env, now);
    if (path === DATES) return addDate(request, env, url, now);
    if (path === `${DATES}/remove`) return removeDate(request, env, now);
    if (path === `${HOME}/sign-in`) return askForCode(request, env, ctx, url, now);
    if (path === `${HOME}/code`) return enterCode(request, env, url, now);
    if (path === `${HOME}/sign-out`) return redirect(`${HOME}?out`, { "set-cookie": await signOut(request, env) });
    if (path === `${HOME}/sign-out-everywhere`)
      return redirect(`${HOME}?out`, { "set-cookie": await signOutEverywhere(request, env, now) });
    if (path === `${HOME}/details`) return changeDetails(request, env, url, now);
    if (path === `${HOME}/signup`) return keepSignup(request, env, now);
    return null;
  }
  if (["sign-in", "code", "sign-out", "sign-out-everywhere", "signup"].some((name) => path === `${HOME}/${name}`))
    return redirect(HOME);

  // For the pop-up's order form and its way onto the waitlist: its page is one shared copy for everyone
  // (site/js/shop/popup.js). `waitlist` is the current one, when they are on it.
  if (path === `${HOME}/me`) {
    const who = await accountSession(request, env, now);
    if (!who) return json({ member: null });
    const [{ name, phone }, w] = await Promise.all([detailsOf(env.DB, who.emailKey), currentWaitlist(env.DB, now)]);
    const waitlist = w && (await signupLink(env.DB, who.emailKey, w.id)) ? w.id : null;
    return json(
      { member: { name, email: who.email, phone, waitlist } },
      who.renewal ? { headers: { "set-cookie": who.renewal } } : {},
    );
  }

  if (stop) return show(url, "Stop reminder", stopPage(!(await occasionExists(env.DB, stop[1]))));
  if (news) return show(url, "Unsubscribe from pop-up emails", stopNewsPage(!(await getsNews(env.DB, news[1]))));

  if (path === NEWS) {
    const link = linkOf(url.searchParams);
    const reader = await newsReader(request, env, link, now);
    if (!reader) return show(url, "Hear about the next pop-up", await signedOut(request, env, url, now));
    const { updates } = await detailsOf(env.DB, reader.emailKey);
    const body = newsPage({ email: reader.email, on: updates, link });
    return show(url, "Hear about the next pop-up", body, { cookie: reader.renewal });
  }

  const receipt = /^\/account\/receipt\/(BIC-[A-Z0-9]{6})$/.exec(path);
  const details = path === `${HOME}/details`;
  if (path !== HOME && path !== DATES && !details && !receipt) return null;
  const session = await accountSession(request, env, now);
  if (!session) return show(url, "Sign in", await signedOut(request, env, url, now));
  const cookie = session.renewal;
  if (path === HOME && nextOf(url) !== HOME) return redirect(nextOf(url), cookie ? { "set-cookie": cookie } : {});
  if (path === DATES)
    return show(url, "Date reminders", await dates(env, session, now, { saved: url.searchParams.has("saved") }), {
      cookie,
    });
  if (details) {
    const values = await detailsOf(env.DB, session.emailKey);
    const saved = url.searchParams.has("saved");
    return show(url, "My details", detailsPage({ email: session.email, values, saved }), { cookie });
  }
  if (!receipt) return show(url, "My account", await account(env, session, now), { cookie });
  const order = await getOrder(env.DB, receipt[1]);
  // Someone else's order answers as if it weren't there.
  if (!order?.paidAt || !order.email || emailKey(order.email) !== session.emailKey)
    return show(url, "Receipt", noReceipt(), { status: 404, cookie });
  const { receiptDetails } = await getSettings(env.DB);
  return show(url, `Receipt ${order.id}`, receiptPage(order, receiptDetails), { cookie });
}

/** @param {Env} env @param {URL} url @param {Omit<Parameters<typeof signInPage>[0], "turnstileSiteKey" | "query">} v */
const signIn = (env, url, v) =>
  signInPage({ ...v, query: carried(url), turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? "" });

/** The code box while this browser's code can be used, else the box for an email. @param {Request} request @param {Env} env @param {URL} url @param {Date} now */
async function signedOut(request, env, url, now) {
  const { searchParams } = url;
  const waiting = await codeWaiting(request, env, now);
  const email = waiting?.email ?? "";
  if (waiting?.live && !searchParams.has("new")) {
    const wait = searchParams.has("recent") ? await codeWait(env.DB, email, await clientKeyOf(request, env), now) : 0;
    const another = wait === Number.POSITIVE_INFINITY ? "tomorrow" : inMinutes(wait);
    const note = wait ? `Your current code is still valid. You can request another ${another}.` : "";
    return signIn(env, url, { sentTo: email, note });
  }
  return signIn(env, url, {
    sentTo: null,
    email,
    error: waiting && !waiting.live && !searchParams.has("new") ? ASK_AGAIN : "",
    note: searchParams.has("out") ? "You’ve been signed out." : "",
  });
}

/** @param {Request} request @param {string} name */
async function typed(request, name) {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    /** @type {unknown} */
    const body = await request.json().catch(() => null);
    const value = body !== null && typeof body === "object" ? Reflect.get(body, name) : "";
    return typeof value === "string" ? value.trim().slice(0, 254) : "";
  }
  const value = (await request.formData().catch(() => null))?.get(name);
  return typeof value === "string" ? value.trim().slice(0, 254) : "";
}

/** Email a code, then ask for it. @param {Request} request @param {Env} env @param {ExecutionContext} ctx @param {URL} url @param {Date} now */
async function askForCode(request, env, ctx, url, now) {
  const email = await typed(request, "email");
  const script = fromScript(request);
  /** @param {string} error @param {number} status */
  const refuse = (error, status) =>
    script
      ? json({ error }, { status })
      : show(url, "Sign in", signIn(env, url, { sentTo: null, email, error }), { status });
  /** @param {string} to @param {HeadersInit} [headers] */
  const go = (to, headers) => (script ? json({ ok: true, url: to }, { headers }) : redirect(to, headers));
  if (!isEmail(email)) return refuse("Enter a valid email address, e.g. name@example.com.", 400);
  const clientKey = await clientKeyOf(request, env);
  const room = await codeRoom(env.DB, clientKey, now);
  if (room === "full") {
    logEvent("code_limit_reached");
    return refuse(NO_CODES, 503);
  }
  const issued = await issueCode(env.DB, email, now, { clientKey });
  if (!issued) {
    const waiting = await codeWaiting(request, env, now);
    // The code they have still works here, so they need its box and not a refusal.
    if (waiting?.live && emailKey(waiting.email) === emailKey(email)) return go(signInUrl(url, "recent"));
    const waitMs = await codeWait(env.DB, email, clientKey, now);
    if (waitMs === Number.POSITIVE_INFINITY)
      return refuse(
        "Daily code limit reached for this address. Use a link from an earlier email, or try again tomorrow.",
        429,
      );
    const wait = inMinutes(waitMs);
    return refuse(
      `A code was sent to this address recently. It only works in the browser that requested it. You can request a new one ${wait}.`,
      429,
    );
  }
  const asked = () => go(`${HOME}${carried(url)}`, { "set-cookie": codeCookie(env).set(issued.secret) });
  if (room === "kept") {
    // The last of the day's codes are for people with something to sign in to. Whoever asks gets the same answer, just
    // as fast, so it still doesn't say who is a customer; anyone else has an empty account to miss.
    ctx.waitUntil(
      hasRecords(env.DB, emailKey(email)).then(async (known) => {
        if (known) await deliverCode(env, issued, codeEmail(env));
      }),
    );
    return asked();
  }
  const went = await deliverCode(env, issued, codeEmail(env));
  if (went === "full") return refuse(NO_CODES, 503);
  if (went === "failed") return refuse("The email couldn’t be sent. Try again in a few minutes.", 503);
  return asked();
}

/** @param {Request} request @param {Env} env @param {URL} url @param {Date} now */
async function enterCode(request, env, url, now) {
  const script = fromScript(request);
  const result = await redeemCode(request, env, await typed(request, "code"), now);
  if (typeof result === "object") {
    // The page that asked for the code said what entering it does.
    if (wanted(url) === "news") await startUpdates(env.DB, result, now.toISOString());
    const headers = new Headers({ "set-cookie": result.cookie });
    headers.append("set-cookie", codeCookie(env).clear());
    return script ? json({ ok: true, url: nextOf(url) }, { headers }) : redirect(nextOf(url), headers);
  }
  const over = result === "over";
  if (script) return json({ error: over ? CODE_OVER : WRONG_CODE, over }, { status: 400 });
  const waiting = await codeWaiting(request, env, now);
  const email = waiting?.email ?? "";
  const view = waiting?.live ? { sentTo: email, error: WRONG_CODE } : { sentTo: null, email, error: ASK_AGAIN };
  return show(url, "Sign in", signIn(env, url, view), { status: 400 });
}

/** The values of a waitlist signup's own link. @param {{ get(name: string): unknown }} values */
const linkOf = (values) => {
  const [w, k] = ["w", "k"].map((name) => String(values.get(name) ?? "").slice(0, 64));
  return w && k ? { w, k } : null;
};

/**
 * Who is asking to hear about the next pop-up: whoever a "not this time" email was sent to, by the link in it, or
 * whoever is signed in here. Both have shown the address is theirs.
 * @param {Request} request @param {Env} env @param {{ w: string, k: string } | null} link @param {Date} now
 * @returns {Promise<{ email: string, emailKey: string, renewal: string | null } | null>}
 */
async function newsReader(request, env, link, now) {
  const entry = link && (await entryKeys(env.DB, link.w));
  if (entry?.email && sameSecret(link?.k ?? "", entry.accessKey))
    return { email: mailbox(entry.email), emailKey: emailKey(entry.email), renewal: null };
  return accountSession(request, env, now);
}

/** "Email me", on that page. @param {Request} request @param {Env} env @param {Date} now */
async function askForNews(request, env, now) {
  const link = linkOf(await request.formData().catch(() => new FormData()));
  const reader = await newsReader(request, env, link, now);
  if (!reader) return redirect(NEWS);
  await startUpdates(env.DB, reader, now.toISOString());
  const back = link ? `${NEWS}?${new URLSearchParams(link)}` : NEWS;
  return redirect(back, reader.renewal ? { "set-cookie": reader.renewal } : {});
}

/** Save the name, phone and email choice for next time. @param {Request} request @param {Env} env @param {URL} url @param {Date} now */
async function changeDetails(request, env, url, now) {
  const session = await accountSession(request, env, now);
  if (!session) return redirect(`${HOME}?next=details`);
  const form = await request.formData().catch(() => new FormData());
  const values = { name: field(form, "name", 100), phone: field(form, "phone", 30), updates: form.has("updates") };
  const phone = normalisePhone(values.phone);
  const errors = {
    name: values.name ? "" : "Enter your name.",
    phone: phone ? "" : "Enter a valid phone number, e.g. 012 345 6789.",
  };
  if (errors.name || !phone)
    return show(url, "My details", detailsPage({ email: session.email, values, errors }), { status: 400 });
  await saveDetails(env.DB, { ...values, phone, email: session.email, emailKey: session.emailKey }, now.toISOString());
  return redirect(`${HOME}/details?saved`, session.renewal ? { "set-cookie": session.renewal } : {});
}

/** "Yes, that's me", on a signup made with their email. @param {Request} request @param {Env} env @param {Date} now */
async function keepSignup(request, env, now) {
  const session = await accountSession(request, env, now);
  if (!session) return redirect(HOME);
  const id = field(await request.formData().catch(() => new FormData()), "id", 36);
  await confirmSignup(env.DB, session.emailKey, id, now.toISOString());
  return redirect(HOME, session.renewal ? { "set-cookie": session.renewal } : {});
}

/**
 * @param {Env} env @param {{ emailKey: string }} who @param {Date} now
 * @param {{ saved?: boolean, values?: import("./dates.js").DateForm, error?: string }} v
 */
async function dates(env, who, now, v) {
  const [occasions, settings, { popupOnly }] = await Promise.all([
    occasionsOf(env.DB, who.emailKey),
    getSettings(env.DB),
    websiteNow(env.DB, now),
  ]);
  return datesPage({ ...v, occasions, settings, shopOpen: !popupOnly, now });
}

/** Save a day to be reminded of. @param {Request} request @param {Env} env @param {URL} url @param {Date} now */
async function addDate(request, env, url, now) {
  const session = await accountSession(request, env, now);
  if (!session) return redirect(`${HOME}?next=dates`);
  const form = await request.formData().catch(() => new FormData());
  const own = form.has("own");
  const values = {
    label: field(form, "label", 60).replace(/\s+/g, " "),
    day: Number(field(form, "day", 2)),
    month: Number(field(form, "month", 2)),
    own,
  };
  /** @param {string} error */
  const refuse = async (error) =>
    show(url, "Date reminders", await dates(env, session, now, { values, error }), { status: 400 });
  if (!values.label && !own) return refuse("Enter a label, e.g. “Mum’s birthday”.");
  if (!isYearDay(values)) return refuse("Select a valid day and month.");
  const label = own ? "My birthday" : values.label;
  if (!(await addOccasion(env.DB, { ...values, label, email: session.email, emailKey: session.emailKey }, now)))
    return refuse(
      own
        ? "Your birthday is already saved. Remove it before adding a new one."
        : `You can save up to ${OCCASIONS_MAX} dates.`,
    );
  return redirect(`${DATES}?saved`, session.renewal ? { "set-cookie": session.renewal } : {});
}

/** Remove one of their own days. @param {Request} request @param {Env} env @param {Date} now */
async function removeDate(request, env, now) {
  const session = await accountSession(request, env, now);
  if (!session) return redirect(`${HOME}?next=dates`);
  const id = field(await request.formData().catch(() => new FormData()), "id", 60);
  if ((await occasionsOf(env.DB, session.emailKey)).some((o) => o.id === id)) await removeOccasion(env.DB, id, now);
  return redirect(DATES, session.renewal ? { "set-cookie": session.renewal } : {});
}

/** @param {Env} env @param {{ email: string, emailKey: string }} who @param {Date} now */
async function account(env, who, now) {
  const [records, details, products, settings, { popupOnly }, popups, points, occasions] = await Promise.all([
    recordsOfAccount(env.DB, who.emailKey, now),
    detailsOf(env.DB, who.emailKey),
    listProducts(env.DB),
    getSettings(env.DB),
    websiteNow(env.DB, now),
    listPopups(env.DB, { statuses: ["published"], endedAfter: now.toISOString() }),
    pointsOf(env.DB, who.emailKey, now),
    occasionsOf(env.DB, who.emailKey),
  ]);
  const passes = records.orders.filter((o) => o.kind === "popup");
  // A stamp needs the email and phone of the pass that earned it, so the card is read with their latest pass's phone.
  const phone = (passes.find((o) => o.status === "collected") ?? passes[0])?.phone;
  const [stamps, live] = await Promise.all([
    phone ? passportOf(env.DB, { emailKey: who.emailKey, phone }, now) : { stamps: 0, used: 0 },
    Promise.all(popups.map(async (p) => publicView(await liveState(env.DB, p, now), null))),
  ]);
  return accountPage({
    email: who.email,
    name: details.name,
    records,
    settings,
    menu: popupOnly ? null : products,
    popups: live,
    points,
    occasions,
    passport: passport(stamps.stamps, stamps.used),
    stampsPhone: phone && phone !== details.phone ? phone : null,
    siteUrl: env.SITE_URL,
    now,
  });
}
