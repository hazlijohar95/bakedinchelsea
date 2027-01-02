// @ts-check
// Markup for the waitlist page: a poster with one button, and behind it the questions, one on a screen. Every answer
// adds a piece of cake to an empty stand. site/js/shop/waitlist.js opens the questions over the page and sends them
// without a reload; without JavaScript they all show at once below the poster and the form posts as it is.
//
// The page is built on a few well-tested ideas, applied honestly:
// - One question at a time, easy ones first and contact details last: by then people have a cake half built, so fewer
//   drop off (the "foot in the door" and the endowed progress of something visibly growing).
// - Real scarcity and a real deadline only. Slices are limited and the close date is true; no invented numbers.
// - Each question says what it is for, in words that need no second reading, and nothing asks for money or a promise.
// - It says plainly it isn't first come, first served, which takes away the rush and asks for a considered answer.
// - Social proof only when it helps: the count of people waiting shows once it is past SHOW_COUNT_FROM.
// - A share link with a capped, stated reward, so referrals bring friends without letting anyone farm the list.

import { icon } from "../../site/js/icons.js";
import { dayMonth, shortMoment } from "../domain/dates.js";
import { BUILDS, notesOf } from "../domain/rooms.js";
import { FLAVOURS_MAX, SHOW_COUNT_FROM, SOURCES, SURPRISE, WHY_MAX } from "../domain/waitlist.js";
import { shareOnWhatsApp } from "../emails/waitlist.js";
import { html, raw } from "../http.js";
import { botCheckWidget, logo } from "../shop/layout.js";
import { codeForm } from "../shop/member.js";
import { COVERED, cakeArt, room, roomStyle, scene } from "../shop/scene.js";

/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../domain/waitlist.js").WaitlistPhase} WaitlistPhase */
/** @typedef {import("../http.js").Html} Html */

/**
 * What the form had in it, to show again after a refused post without JavaScript.
 * @typedef {{ values: Record<string, string | string[]>, error: string, field: string }} Refused
 */

/**
 * Someone who has joined, for their thank-you. `email` is the address they typed, so a slip shows; `confirmed` is the
 * page their confirmation link opens. `signup` (markOf in public.js) ties the thank-you to one signup, so a
 * confirmation link opened later on
 * the same device updates it only if it is the same person's. `change` is a link to answer again. `code` is what became
 * of their code: it went now; the day is busy, so it may take a while and bring a link instead; or one went a short
 * while ago, for another browser.
 * @typedef {{ name: string, email: string, share: string | null, signup: string, code?: "sent" | "busy" | "earlier",
 *   confirmed?: boolean, change?: string | null }} Done
 */

/**
 * @typedef {object} PageView
 * @property {Waitlist} waitlist
 * @property {WaitlistPhase} phase
 * @property {number} count  Signups so far.
 * @property {string} cake  The cake drawn for this visitor, which they build. Its room is the page's colour.
 * @property {import("../domain/waitlist.js").Offer} offer  The cakes and slices to ask about.
 * @property {{ title: string, url: string } | null} popup  The pop-up it's for, once published.
 * @property {boolean} inviteOnly  Only people with early access can pre-order for it.
 * @property {boolean} over  That pop-up is cancelled or takes no more pre-orders, so no invitation is still to come.
 * @property {string} turnstileSiteKey
 * @property {Record<string, string>} carry  The share code and utm values the visitor arrived with.
 * @property {Refused | null} refused
 * @property {Refused["values"] | null} answers  What they answered before, when their own link opened the page to change it.
 * @property {Done | null} done  Joined: the thank-you takes the form's place.
 * @property {{ email: string, change: string } | null} member  Signed in and on the list already. `change`: their link to
 *   answer again.
 */

/** @param {Record<string, string | string[]> | undefined} values @param {string} key */
const answersFor = (values, key) => {
  const v = values?.[key];
  return Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
};

/** @param {boolean} on */
const checked = (on) => (on ? raw("checked") : "");

/** The key that picks an answer on a computer: A, B, C and so on. @param {number} i */
const keyOf = (i) => String.fromCharCode(65 + i);
/** @param {string} key */
const keyBox = (key) => html`<kbd class="wlq-key" aria-hidden="true">${key}</kbd>`;
const TICK = raw('<span class="wlq-tick" aria-hidden="true"></span>');

/**
 * One question: its own fieldset, so a screen reader hears the question as the group's name.
 * @param {{ name: string, ask: string[], hint?: string, keys: string, body: Html | Html[] }} q
 *   name: the answer it asks for, as the form sends it. ask: one entry a line. keys: what a keyboard can do here, beside the button on a computer.
 */
const step = ({
  name,
  ask,
  hint,
  keys,
  body,
}) => html`<fieldset class="wlq-step" data-name="${name}" data-keys="${keys}" ${hint ? html`aria-describedby="wlq-hint-${name}"` : ""}>
  <legend class="wlq-ask" id="wlq-ask-${name}" tabindex="-1">${ask.map((line, i) => (i ? html` <br>${line}` : line))}</legend>
  ${hint ? html`<p class="wlq-hint" id="wlq-hint-${name}">${hint}</p>` : ""}
  ${body}
</fieldset>`;

/** @param {string} name @param {Refused | null} refused */
const fieldError = (name, refused) =>
  html`<p class="wlq-help wlq-help--error" id="${name}-error" ${refused?.field === name ? "" : raw("hidden")}>${refused?.field === name ? refused.error : ""}</p>`;

/** Whether to ask how many slices. With one each, the cake question says so instead. @param {PageView} v */
const asksSlices = (v) => v.offer.slices.length > 1;

/** The questions, in order. @param {PageView} v */
function questions(v) {
  const values = v.refused?.values ?? v.answers ?? undefined;
  const one = (/** @type {string} */ key) => answersFor(values, key)[0] ?? "";
  const many = (/** @type {string} */ key) => new Set(answersFor(values, key));
  const sources = Object.entries(SOURCES);
  const { cakes, slices, more } = v.offer;
  const choices = [
    ...cakes.map((c) => ({
      name: c.name,
      art: html`<img src="${c.drawing ? cakeArt(c.drawing) : COVERED}" width="310" height="326" alt="">`,
    })),
    { name: SURPRISE, art: raw(icon("sparkle")) },
  ];
  return [
    {
      name: "flavours",
      ask: ["Which cakes do you want?"],
      hint: asksSlices(v)
        ? `Select up to ${FLAVOURS_MAX}.`
        : `Select up to ${FLAVOURS_MAX}. Limit of one slice per person.`,
      keys: "or press Enter",
      body: html`<div class="wlq-cakes" data-max="${FLAVOURS_MAX}">
    ${choices.map((c, i) => html`<label class="wlq-answer wlq-cake"><input type="checkbox" name="flavours" value="${c.name}" ${checked(many("flavours").has(c.name))}><span>${i < 26 ? keyBox(keyOf(i)) : ""}${c.art}<b>${c.name}</b>${TICK}</span></label>`)}
  </div>${fieldError("flavours", v.refused)}`,
    },
    ...(asksSlices(v)
      ? [
          {
            name: "slices",
            ask: ["How many slices", "would you like?"],
            hint: "No payment is taken at this stage.",
            keys: `Press ${slices.slice(0, -1).join(", ")} or ${slices.at(-1)}`,
            body: html`<div class="wlq-slices">
    ${slices.map((n) => html`<label class="wlq-answer wlq-slice"><input type="radio" name="slices" value="${n}" required ${checked(one("slices") === String(n))}><span>${more && n === slices.at(-1) ? html`${n}+<span class="visually-hidden"> or more</span>` : n}</span></label>`)}
  </div>${fieldError("slices", v.refused)}`,
          },
        ]
      : []),
    {
      name: "why",
      ask: ["Why would you", "love a slice?"],
      hint: "Optional",
      keys: "or press Enter",
      body: html`<textarea class="wlq-line" id="why" name="why" rows="1" maxlength="${WHY_MAX}" enterkeyhint="next" placeholder="It’s my mum’s birthday" aria-labelledby="wlq-ask-why" aria-describedby="wlq-hint-why">${one("why")}</textarea>
  <p class="wlq-help" id="why-count" role="status" hidden></p>`,
    },
    {
      name: "source",
      ask: ["How did you hear", "about us?"],
      keys: `or press ${keyOf(0)} to ${keyOf(sources.length - 1)}`,
      body: html`<div class="wlq-rows wlq-rows--two">
    ${sources.map(([code, label], i) => html`<label class="wlq-answer wlq-row"><input type="radio" name="source" value="${code}" ${checked(one("source") === code)}><span>${keyBox(keyOf(i))}${label}${code === "instagram" || code === "threads" ? logo(code) : ""}${TICK}</span></label>`)}
  </div>`,
    },
    {
      name: "details",
      ask: ["Your contact details"],
      hint: "Invitations are sent by email.",
      keys: "or press Enter",
      body: html`<div class="wlq-fields">
    <div class="wlq-field">
      <label for="name">Name</label>
      <input class="wlq-line" id="name" name="name" autocomplete="name" autocapitalize="words" enterkeyhint="next" required maxlength="100" value="${one("name")}" aria-describedby="name-error">
      ${fieldError("name", v.refused)}
    </div>
    <div class="wlq-field">
      <label for="email">Email</label>
      <input class="wlq-line" id="email" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" required maxlength="254" placeholder="you@example.com" value="${one("email")}" aria-describedby="email-error email-suggest">
      ${fieldError("email", v.refused)}
      <div class="wlq-slip" id="email-suggest" role="status" hidden></div>
    </div>
    <div class="wlq-field">
      <label for="phone">Phone number</label>
      <input class="wlq-line" id="phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" enterkeyhint="go" required maxlength="30" placeholder="012 345 6789" value="${one("phone")}" aria-describedby="phone-error">
      ${fieldError("phone", v.refused)}
    </div>
  </div>
  <label class="check wlq-updates"><input type="checkbox" name="updates" value="1" ${checked(one("updates") === "1")}><span>Email me about future pop-ups</span></label>
  <p class="wlq-fine">Your details are deleted within a year of the waitlist closing. <a href="/privacy/" target="_blank">Privacy</a></p>
  ${botCheckWidget(v.turnstileSiteKey, { quiet: true, dark: true })}
  <p class="wlq-help wlq-help--error" id="wl-error" role="alert" ${v.refused && !v.refused.field ? "" : raw("hidden")}>${v.refused && !v.refused.field ? v.refused.error : ""}</p>`,
    },
  ];
}

/** @param {PageView} v */
function flow(v) {
  const all = questions(v);
  return html`<div class="wlq wl-room" id="wl-flow" style="${roomStyle(v.cake)}" data-cake="${v.cake}" data-tops="${BUILDS[v.cake].tops.join(" ")}" data-notes="${JSON.stringify(notesOf(v.cake))}">
  <div class="wlq__stage" aria-hidden="true">${room(v.cake, false)}<p class="wlq__note" id="wlq-note"></p></div>
  <form class="wlq__view" id="wl-form" method="post" action="/waitlist" novalidate data-waitlist="${v.waitlist.id}">
    <div class="wlq__bar">
      <button class="wlq__icon wlq__back" type="button" data-back>${raw(icon("back"))}<span class="visually-hidden">Back</span></button>
      <img class="wlq__logo" src="/assets/brand/logo.svg" width="196" height="46" alt="Baked in Chelsea">
      <p class="wlq__count" id="wlq-count">1 of ${all.length}</p>
      <button class="wlq__icon" type="button" id="wlq-close">${raw(icon("close"))}<span class="visually-hidden">Close form</span></button>
    </div>
    <div class="wlq__steps" id="wlq-steps">
      ${all.map(step)}
    </div>
    <div class="wlq__foot" id="wlq-foot">
      <button class="btn btn--ink wlq__go" type="submit" id="wlq-go">Join the waitlist</button>
      <p class="wlq__keys" id="wlq-keys" aria-hidden="true"></p>
      <button class="wlq__return" type="button" data-back>${raw(icon("back"))}Back</button>
    </div>
    <div class="wl-trap" aria-hidden="true"><label for="website">Leave this blank</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div>
    <input type="hidden" name="cake" value="${v.cake}">
    ${Object.entries(v.carry).map(([k, val]) => html`<input type="hidden" name="${k}" value="${val}">`)}
  </form>
</div>`;
}

/** What became of the code, and where it goes. @param {Done} done */
function codeStep(done) {
  const to = done.email ? html` to <span class="wl-done__email">${done.email}</span>` : "";
  const change = html`<button class="wl-done__change" type="button" data-change hidden>Use a different email</button>`;
  if (done.code === "earlier")
    return html`<p>A code was sent${to} recently. It only works in the browser that requested it. You can request a new one in a few minutes. ${change}</p>
    <p><a class="btn btn--ink wl-done__open" href="/account">Go to my account</a></p>`;
  return html`<p>${
    done.code === "busy"
      ? html`Your email${to} may be delayed due to high demand. Enter the code here or open the link when it arrives.`
      : html`A verification code was sent${to}. Enter it to confirm your email.`
  } ${change}</p>
    ${codeForm()}
    <p class="wl-done__resend">Didn’t receive it? Check your spam folder or <a href="/account?new">request a new code</a>.</p>`;
}

/**
 * The thank-you, after joining and after confirming: the finished cake in its room, and one thing to do. The script
 * puts the same markup in place of the poster and keeps the latest one for when they come back.
 * @param {Done} done @param {Waitlist} w @param {string} cake
 */
export function joinedPanel(done, w, cake) {
  // The full name, where a long one can wrap: the first word of a Malaysian Chinese name is the surname.
  const thanks = done.name ? `Thank you, ${done.name}.` : "Thank you.";
  return html`<div class="wl-done" id="wl-done" tabindex="-1" data-room data-signup="${done.signup}">
  <a class="wl-done__logo" href="/"><img src="/assets/brand/logo.svg" width="196" height="46" alt="Baked in Chelsea, home"></a>
  <div class="wl-done__room wl-room" style="${roomStyle(cake)}">${room(cake, true)}</div>
  <h2 class="wl-done__title">${done.confirmed ? html`You’re <br>confirmed.` : html`You’re on <br>the waitlist.`}</h2>
  <div class="wl-done__words">
    <p><strong>${thanks}${done.confirmed ? "" : html`<span data-last-step> Confirm your email to finish.</span>`}</strong></p>
    ${
      done.confirmed
        ? html`<p>No further action is needed. If you’re selected, you’ll receive an early access link by email.${done.change ? html` <a href="${done.change}" data-own-link>Edit answers</a>` : ""}</p>`
        : codeStep(done)
    }
    ${done.confirmed ? html`<p><a href="/account">Go to my account</a></p>` : ""}
  </div>
  ${
    done.share
      ? html`<div class="wl-done__share">
    <p>Share your referral link. Each friend who joins and confirms their email moves you up the waitlist (maximum 3).</p>
    <div class="wl-done__actions">
      <a class="btn btn--ink" href="${shareOnWhatsApp(w, done.share)}" target="_blank" rel="noopener">${logo("whatsapp")}Share on WhatsApp</a>
      <button class="btn wl-done__copy" type="button" data-copy="${done.share}">${logo("link")}<span>Copy link</span></button>
    </div>
  </div>`
      : ""
  }
</div>`;
}

/** The date that matters now, beside the button. @param {PageView} v */
function sideNote(v) {
  const at = v.phase === "before" ? v.waitlist.opensAt : v.waitlist.closesAt;
  const word = v.phase === "before" ? "Opens" : v.phase === "open" ? "Closes" : "Closed";
  return html`<p class="bar__amount"><strong><time datetime="${at}">${dayMonth(at)}</time></strong><span ${v.phase === "closed" ? "" : html`data-countdown="${at}"`}>${word}</span></p>`;
}

/** @param {PageView} v */
function body(v) {
  if (v.phase === "before")
    return html`<div class="wl-panel">
  <h2 class="h2">The waitlist opens ${shortMoment(v.waitlist.opensAt)}</h2>
  <p>It closes ${shortMoment(v.waitlist.closesAt)}${v.waitlist.limit ? ", or sooner if it fills up" : ""}. Joining early doesn’t affect selection.</p>
</div>`;
  const thanks = html`Thank you to everyone who joined${v.count >= SHOW_COUNT_FROM ? html`, all ${v.count.toLocaleString("en-GB")} of you` : ""}.`;
  if (v.phase === "closed" && v.over)
    return html`<div class="wl-panel">
  <h2 class="h2">The waitlist is closed</h2>
  <p>${thanks} Pre-orders${v.popup ? ` for ${v.popup.title}` : ""} are finished.</p>
  <p><a class="btn btn--ink" href="/account/news">Email me next time</a></p>
  ${v.popup ? html`<p><a href="${v.popup.url}">View ${v.popup.title}</a></p>` : ""}
</div>`;
  if (v.phase === "closed" && v.inviteOnly && !v.member)
    return html`<div class="wl-panel">
  <h2 class="h2">The waitlist is closed</h2>
  <p>${thanks} Entries are under review. Invitations are sent by email.</p>
  <p>Didn’t join in time? Leave your email and you’ll be among the first to hear about the next pop-up.</p>
  <p><a class="btn btn--ink" href="/account/news">Email me next time</a></p>
  ${v.popup ? html`<p><a href="${v.popup.url}">View ${v.popup.title}</a></p>` : ""}
</div>`;
  if (v.phase === "closed")
    return html`<div class="wl-panel">
  <h2 class="h2">The waitlist is closed</h2>
  <p>${thanks} Entries are under review. Invitations are sent by email.</p>
  ${v.member ? html`<p><a class="btn btn--ink" href="/account">View my entry</a></p>` : v.popup ? html`<p><a class="btn btn--ink" href="${v.popup.url}">View ${v.popup.title}</a></p>` : ""}
</div>`;
  if (v.member)
    return html`<div class="wl-panel">
  <h2 class="h2">You’re already on the waitlist</h2>
  <p>You joined with <strong>${v.member.email}</strong>. View your entry and referral link in your account.</p>
  <p><a href="${v.member.change}">Edit answers</a></p> <p><a href="/waitlist?new">Add another person</a></p>
</div>`;
  return html`<div class="wl-panel" id="wl-panel">${v.done ? joinedPanel(v.done, v.waitlist, v.cake) : flow(v)}</div>`;
}

/** What joining leads to, in order. @param {PageView} v */
const steps = (v) => [
  ["Join the waitlist", `${asksSlices(v) ? "Five" : "Four"} short questions. No payment required.`],
  ["Entries are reviewed", "Selected entrants receive an invitation by email."],
  [
    "Early access",
    `Choose your ${asksSlices(v) ? "slices" : "slice"} and pay ${v.inviteOnly ? "online" : "before pre-orders open to everyone"}, while slices last.`,
  ],
];

/** What people ask. Once it has closed there is no joining and no moving up, only who is chosen. @param {PageView} v @returns {[string, string | Html][]} */
const faq = (v) => [
  [
    "Is it first come, first served?",
    "No. Joining early doesn’t affect selection. Priority is given to the priority list, then returning customers, then other entries based on their answers.",
  ],
  ...(v.phase === "closed"
    ? []
    : /** @type {[string, string][]} */ ([
        [
          "How can I improve my chances?",
          "Confirm your email with the code we send, then share your referral link. Each friend who joins and confirms their email moves you up (maximum 3).",
        ],
      ])),
  [
    "What if I’m not invited?",
    v.inviteOnly
      ? html`Pre-orders for this pop-up are by invitation only. We can <a href="/account/news">email you about the next one</a>.`
      : "Any slices left go on sale to everyone after early access.",
  ],
  [
    "I didn’t receive a code",
    html`Your entry is still saved. Check your spam folder or <a href="/account?new">request a new code</a>.`,
  ],
];

/** @param {PageView} v */
export function waitlistPage(v) {
  const w = v.waitlist;
  const open = v.phase === "open" && !v.done && !v.member;
  // Links to the questions end in #join. Someone on the list already has none, and would land below their button.
  const place = raw(v.member ? 'aria-label="Your entry"' : 'id="join" aria-label="Join the waitlist"');
  return html`${
    open
      ? html`<link rel="preload" href="/assets/art/pieces/${v.cake}.svg" as="fetch" type="image/svg+xml" crossorigin>
<link rel="modulepreload" href="/js/shop/waitlist-room.js">`
      : ""
  }<article class="wl" data-phase="${v.phase}">
  <header class="billboard">
    ${scene({ room: BUILDS[v.cake].room, cake: v.cake, format: "tall", title: ["Save me", "a slice."], line: v.over ? `${w.title} waitlist.` : html`${w.title} waitlist.<br>If you’re invited, you order early.`, evening: true })}
    <div class="billboard__actions">
      ${sideNote(v)}
      ${v.phase !== "open" ? "" : v.member ? html`<a class="btn btn--ink btn--lg" href="/account">Go to my account</a>` : html`<a class="btn btn--ink btn--lg" href="#join" id="wl-open">Join the waitlist</a>`}
    </div>
  </header>

  <section class="wl-main" ${place}>${body(v)}</section>

  ${
    v.phase === "closed" || v.done || v.member
      ? ""
      : html`<section class="wl-how" aria-labelledby="wl-how-title">
    <h2 class="h2" id="wl-how-title">How it works</h2>
    <ol>${steps(v).map(([what, how]) => html`<li><h3 class="h4">${what}</h3><p>${how}</p></li>`)}</ol>
  </section>`
  }

  ${
    v.phase === "closed" && v.over
      ? ""
      : html`<section class="wl-faq" aria-labelledby="wl-faq-title">
    <h2 class="h2" id="wl-faq-title">FAQ</h2>
    ${v.phase === "open" && v.count >= SHOW_COUNT_FROM ? html`<p><strong>${v.count.toLocaleString("en-GB")}</strong> people have joined.</p>` : ""}
    ${faq(v).map(([q, a]) => html`<details class="acc"><summary>${q}</summary><p>${a}</p></details>`)}
  </section>`
  }
</article>`;
}

/**
 * The page after the confirmation link: done, or a link that doesn't work.
 * @param {{ ok: boolean, name: string, share: string | null, change: string | null, signup: string }} r @param {Waitlist | null} w @param {string} cake
 */
export function confirmPage(r, w, cake) {
  if (!r.ok || !w)
    return html`<article class="wl wl--slim"><div class="wl-panel">
  <h1 class="h1">Invalid link</h1> <p>The link may be incomplete. Open it again from the email, or <a href="/waitlist">go to the waitlist</a>.</p>
</div></article>`;
  return html`<article class="wl">
  <h1 class="visually-hidden">${w.title} waitlist</h1>
  <section class="wl-main">
    <div class="wl-panel" id="wl-panel" data-confirmed="${w.id}">${joinedPanel({ ...r, email: "", confirmed: true }, w, cake)}</div>
  </section>
</article>`;
}
