// @ts-check
// The words of every pop-up message, as pure functions. worker/popups/notify.js decides when they go out.

import { mapsUrl } from "../../site/js/maps.js";
import { format, timeRange } from "../../site/js/schedule.js";
import { DRAWN } from "../domain/catalog.js";
import { rm } from "../domain/money.js";
import {
  BEARER_NOTE,
  NO_SHOW_POLICY,
  REFUND_ON_CHANGE,
  REFUND_TIMING,
  STAMPS_FOR_REWARD,
  slicesText,
  sliceWord,
  windowsOf,
} from "../domain/popup.js";
import { html } from "../http.js";
import { FROM_MARINA, INSTAGRAM, ONE_QUESTION, renderEmail } from "./layout.js";

/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../db/passes.js").Pass} Pass */
/** @typedef {import("../domain/popup.js").Live} Live */
/** @typedef {import("./layout.js").Block} Block */
/** @typedef {import("./layout.js").Fact} Fact */
/** @typedef {import("./layout.js").Rendered} Rendered */

/** How anyone hears of the next one, for emails that end without a slice. */
export const NEXT_POPUP = "The next pop-up goes on Instagram first, at @bakedinchelsea.";

/** @param {string} iso */
const at = (iso) => new Date(iso);

/** "Saturday 9 January, 3–5pm". @param {Pick<Popup, "startsAt" | "endsAt">} p */
export const whenText = (p) =>
  `${format.weekday.format(at(p.startsAt))} ${format.dayOfMonth.format(at(p.startsAt))} ${format.month.format(at(p.startsAt))}, ${timeRange({ startAt: at(p.startsAt), endAt: at(p.endsAt) })}`;

/** The pass's collection window as text, or null when the pop-up has none. @param {Pick<Popup, "startsAt" | "endsAt" | "windowMinutes">} p @param {string} windowId */
export function windowText(p, windowId) {
  const w = windowsOf(p).find((x) => x.id === windowId);
  return w ? timeRange({ startAt: at(w.startsAt), endAt: at(w.endsAt) }) : null;
}

/** @param {string} siteUrl @param {Pick<Pass, "id" | "accessKey">} pass */
export const passUrl = (siteUrl, pass) => `${siteUrl}/pass/${pass.id}?k=${pass.accessKey}`;

/** @param {Popup} p @param {Pass} pass @returns {Fact[]} */
function passFacts(p, pass) {
  const window = windowText(p, pass.windowId);
  return [
    { label: "When", value: whenText(p) },
    ...(window ? [{ label: "Collect", value: `${window}, your window` }] : []),
    { label: "Where", value: `${p.venue}, ${p.area}`, href: mapsUrl(p) },
    { label: "Pass", value: pass.id },
  ];
}

/** @param {Pass} pass @param {boolean} prices @returns {Block} */
const slices = (pass, prices) => ({
  kind: "items",
  items: pass.lines.map((l) => ({
    title: `${l.qty} × ${l.name}`,
    detail: l.qty === 1 ? "Slice" : "Slices",
    art: DRAWN.includes(l.slug) ? { room: /** @type {const} */ ("blush"), cake: l.slug } : undefined,
  })),
  total: prices ? rm(pass.totalSen) : undefined,
});

/** @param {string} siteUrl @param {Pass} pass @returns {Block[]} */
const passButtons = (siteUrl, pass) => [
  { kind: "button", label: "Open my pass", href: passUrl(siteUrl, pass) },
  { kind: "link", label: "Add it to my calendar", href: `${siteUrl}/pass/${pass.id}/calendar.ics?k=${pass.accessKey}` },
];

/** The first flavour on the pass, drawn. @param {Pass} pass */
const art = (pass) => ({ room: /** @type {const} */ ("blush"), cake: pass.lines[0]?.slug ?? "" });

/** @param {Popup} p @param {Pass} pass @param {string} siteUrl @returns {Rendered} */
export function passConfirmed(p, pass, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `Your pass for ${p.title}, ${whenText(p)} (${pass.id})`,
    preheader: `Show it at the table and collect your ${sliceWord(pass.slices)}. No queue to pay.`,
    art: art(pass),
    heading: `Your ${sliceWord(pass.slices)} ${pass.slices === 1 ? "is" : "are"} set aside, ${pass.name}.`,
    lede: "You've paid, so on the day just show your pass at the table and collect. No queue to pay.",
    blocks: [
      ...passButtons(siteUrl, pass),
      { kind: "facts", rows: passFacts(p, pass) },
      slices(pass, true),
      { kind: "note", text: BEARER_NOTE },
      { kind: "text", text: NO_SHOW_POLICY },
    ],
  });
}

/** @param {Popup} p @param {Pass} pass @param {string} siteUrl @returns {Rendered} */
export function passReminder(p, pass, siteUrl) {
  const window = windowText(p, pass.windowId);
  return renderEmail({
    siteUrl,
    subject: `${p.title} is tomorrow at ${p.venue}${window ? `. Collect ${window}` : ""}`,
    preheader: `${whenText(p)}. Your pass is ${pass.id}.`,
    art: art(pass),
    heading: `See you tomorrow, ${pass.name}.`,
    lede: "Open your pass before you leave home, so it works even without signal at the venue.",
    blocks: [
      ...passButtons(siteUrl, pass),
      { kind: "facts", rows: passFacts(p, pass) },
      slices(pass, false),
      { kind: "note", text: BEARER_NOTE },
    ],
  });
}

/** The day after, to everyone who collected. @param {Popup} p @param {Pass} pass @param {string} siteUrl @returns {Rendered} */
export function passThanks(p, pass, siteUrl) {
  return renderEmail({
    siteUrl,
    fromName: FROM_MARINA,
    subject: pass.slices === 1 ? "How was the slice?" : "How were the slices?",
    preheader: `Thanks for coming to ${p.title}. ${ONE_QUESTION}`,
    art: art(pass),
    heading: `Thanks for coming, ${pass.name}.`,
    lede: `We hope your ${sliceWord(pass.slices)} made it home. No judgement if ${pass.slices === 1 ? "it" : "they"} didn't.`,
    blocks: [
      { kind: "note", text: `${ONE_QUESTION} Just reply to this email.` },
      {
        kind: "text",
        text: `Your pop-up passport has a new stamp. Collect ${STAMPS_FOR_REWARD} and the next pop-up opens to you before everyone else.`,
      },
      { kind: "button", label: "See my passport", href: passUrl(siteUrl, pass) },
      { kind: "text", text: "Got a photo? Tag @bakedinchelsea on Instagram. We'd love to see it." },
      { kind: "link", label: "Open Instagram", href: INSTAGRAM },
    ],
  });
}

/** @param {Popup} p @param {Pass} pass @param {string} siteUrl @returns {Rendered} */
export function popupChanged(p, pass, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `${p.title} is now ${whenText(p)} at ${p.venue}`,
    preheader: "Your pass still works. Here are the new details.",
    heading: `${p.title} has new details.`,
    lede: `We've had to change the time or place. Your pass still works, and your ${sliceWord(pass.slices)} ${pass.slices === 1 ? "is" : "are"} still yours.`,
    blocks: [
      { kind: "facts", rows: passFacts(p, pass), label: "Now" },
      ...passButtons(siteUrl, pass),
      { kind: "text", text: REFUND_ON_CHANGE },
    ],
  });
}

/** What was cancelled, and the refund it brings. @param {Popup} p @param {Pass} pass @returns {Block[]} */
const refundBlocks = (p, pass) => [
  { kind: "note", text: `It goes back to the card or account you paid with. ${REFUND_TIMING}` },
  {
    kind: "facts",
    rows: [
      { label: "Pop-up", value: `${p.title}, ${whenText(p)}` },
      { label: "Pass", value: pass.id },
    ],
  },
  slices(pass, true),
];

/** @param {Popup} p @param {Pass} pass @param {string} siteUrl @returns {Rendered} */
export function popupCancelled(p, pass, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `${p.title} on ${whenText(p)} is cancelled`,
    preheader: `We're refunding your ${rm(pass.totalSen)} in full.`,
    heading: `We're sorry, ${p.title} is cancelled.`,
    lede: `We're refunding your ${rm(pass.totalSen)} in full. There's nothing you need to do.`,
    blocks: [...refundBlocks(p, pass), { kind: "text", text: NEXT_POPUP }],
  });
}

/** One pass cancelled while the pop-up goes ahead, usually because its holder asked. @param {Popup} p @param {Pass} pass @param {string} siteUrl @returns {Rendered} */
export function passCancelled(p, pass, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `Your pass ${pass.id} for ${p.title} is cancelled`,
    preheader: `We're refunding your ${rm(pass.totalSen)} in full.`,
    heading: `Your pass is cancelled, ${pass.name}.`,
    lede: `We're refunding your ${rm(pass.totalSen)} in full. There's nothing you need to do.`,
    blocks: [
      ...refundBlocks(p, pass),
      {
        kind: "text",
        text: "Changed your mind? The pop-up still goes ahead, and walk-ins are welcome while slices last.",
      },
    ],
  });
}

// ---- Telegram to Marina. The html tag escapes every value. ----

/** "1 pass", "3 passes". @param {number} n */
const passesText = (n) => `${n} ${n === 1 ? "pass" : "passes"}`;

/** @param {Live} live */
const flavourLines = (live) =>
  live.inv.flavours.map((f) => html`${f.name}: ${f.held} on passes, ${f.left} left for walk-ins`);

/** @param {Live} live @param {string} siteUrl */
export function soldOutTelegram(live, siteUrl) {
  return [
    html`🍰 <b>${live.popup.title} is sold out</b>`,
    html`${slicesText(live.usage.held)} on ${passesText(live.usage.passes)}. ${live.popup.walkinReserve} kept back for walk-ins.`,
    html`${siteUrl}/admin/popups/${live.popup.id}`,
  ].join("\n");
}

/** @param {Live} live @param {string} siteUrl */
export function cutoffTelegram(live, siteUrl) {
  const p = live.popup;
  const windows = windowsOf(p)
    .map((w) => ({ w, n: live.usage.windows.get(w.id) ?? 0 }))
    .filter((x) => x.n > 0)
    .map((x) => html`${timeRange({ startAt: at(x.w.startsAt), endAt: at(x.w.endsAt) })}: ${x.n}`);
  return [
    html`<b>Pre-orders closed for ${p.title}</b>`,
    html`${whenText(p)} · ${p.venue}`,
    html`${passesText(live.usage.passes)}, ${slicesText(live.usage.held)} to hand over.`,
    ...flavourLines(live),
    ...(windows.length ? [html`<i>Passes per window</i>`, ...windows] : []),
    html`Door mode: ${siteUrl}/admin/popups/${p.id}/door`,
  ].join("\n");
}

/**
 * Passes that share an email or a phone, but not both, and together go over the per-person limit. It may be a family on
 * one number, so she decides: checkout can't say anything without telling a stranger who has a pass.
 * @param {Popup} p @param {Pass} pass @param {Pass[]} others @param {string} siteUrl
 */
export function alikePassTelegram(p, pass, others, siteUrl) {
  return [
    html`<b>Same email or phone on more than one pass</b> · ${p.title}`,
    html`${[pass, ...others].map((x) => x.id).join(", ")} go over ${p.perPersonMax} per person together. If it's one person, you can cancel and refund a pass.`,
    html`${siteUrl}/admin/popups/${p.id}`,
  ].join("\n");
}

/**
 * A payment that landed after its hold expired, or that oversold a flavour. The pass is honoured; `short` lists the
 * flavours on it now promised beyond stock.
 * @param {Popup} p @param {Pass} pass @param {{ late: boolean, short: { name: string, by: number }[] }} why @param {string} siteUrl
 */
export function latePassTelegram(p, pass, { late, short }, siteUrl) {
  return [
    html`⚠️ <b>${late ? "Late payment on" : "Not enough slices for"} pass ${pass.id}</b> · ${p.title}`,
    late
      ? html`It was paid after its checkout hold expired. The pass is valid.`
      : html`It's paid, and the pass is valid.`,
    short.length
      ? html`<b>Now over stock:</b> ${short.map((s) => `${s.name} by ${s.by}`).join(", ")}. Find the slices, or cancel the pass and refund it.`
      : html`There was still stock for it, so nothing is oversold.`,
    html`${siteUrl}/admin/popups/${p.id}`,
  ].join("\n");
}
