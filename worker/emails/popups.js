// @ts-check
// The words of every pop-up message, as pure functions. worker/popups/notify.js decides when they go out.

import { format, timeRange } from "../../site/js/schedule.js";
import { rm } from "../domain/money.js";
import { BEARER_NOTE, NO_SHOW_POLICY, REFUND_ON_CANCEL, REFUND_ON_CHANGE, windowsOf } from "../domain/popup.js";
import { html } from "../http.js";
import { renderEmail } from "./layout.js";

/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../popups/store.js").Pass} Pass */
/** @typedef {import("../popups/live.js").Live} Live */
/** @typedef {import("./layout.js").Block} Block */
/** @typedef {import("./layout.js").Fact} Fact */
/** @typedef {import("./layout.js").Rendered} Rendered */

/** @param {string} iso */
const at = (iso) => new Date(iso);

/** "Saturday 9 January, 3–5pm". @param {Pick<Popup, "startsAt" | "endsAt">} p */
export const whenText = (p) =>
  `${format.weekday.format(at(p.startsAt))} ${format.dayOfMonth.format(at(p.startsAt)).replace(/^0/, "")} ${format.month.format(at(p.startsAt))}, ${timeRange({ startAt: at(p.startsAt), endAt: at(p.endsAt) })}`;

/** The pass's collection window as text, or null when the pop-up has none. @param {Pick<Popup, "startsAt" | "endsAt" | "windowMinutes">} p @param {string} windowId */
export function windowText(p, windowId) {
  const w = windowsOf(p).find((x) => x.id === windowId);
  return w ? timeRange({ startAt: at(w.startsAt), endAt: at(w.endsAt) }) : null;
}

/** @param {Pick<Popup, "mapsQuery" | "venue" | "area">} p */
export const mapsUrl = (p) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.mapsQuery || `${p.venue} ${p.area}`)}`;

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
  items: pass.lines.map((l) => ({ title: `${l.qty} × ${l.name}`, detail: l.qty === 1 ? "Slice" : "Slices" })),
  total: prices ? rm(pass.totalSen) : undefined,
});

/** @param {string} siteUrl @param {Pass} pass @returns {Block[]} */
const passButtons = (siteUrl, pass) => [
  { kind: "button", label: "Open your pass", href: passUrl(siteUrl, pass) },
  {
    kind: "text",
    text: `Add it to your calendar: ${siteUrl}/pass/${pass.id}/calendar.ics?k=${pass.accessKey}`,
  },
];

/** @param {Popup} p @param {Pass} pass @param {string} siteUrl @returns {Rendered} */
export function passConfirmed(p, pass, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `Your pass for ${p.title}, ${whenText(p)} (${pass.id})`,
    preheader: "Show it at the table and collect your slices. No queue to pay.",
    heading: `You're on the list, ${pass.name}.`,
    blocks: [
      {
        kind: "text",
        text: "Your slices are set aside. On the day, show your pass at the table and collect them. You've already paid, so you skip the queue.",
      },
      { kind: "facts", rows: passFacts(p, pass) },
      slices(pass, true),
      ...passButtons(siteUrl, pass),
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
    heading: `See you tomorrow, ${pass.name}.`,
    blocks: [
      { kind: "facts", rows: passFacts(p, pass) },
      slices(pass, false),
      { kind: "text", text: "Open your pass before you leave home, so it works even without signal at the venue." },
      ...passButtons(siteUrl, pass),
      { kind: "note", text: BEARER_NOTE },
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
    blocks: [
      { kind: "text", text: "We've had to change the time or place. Your pass and your slices are unchanged." },
      { kind: "facts", rows: passFacts(p, pass), label: "Now" },
      { kind: "text", text: REFUND_ON_CHANGE },
      ...passButtons(siteUrl, pass),
    ],
  });
}

/** @param {Popup} p @param {Pass} pass @param {string} siteUrl @returns {Rendered} */
export function popupCancelled(p, pass, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `${p.title} on ${whenText(p)} is cancelled`,
    preheader: `We're refunding your ${rm(pass.totalSen)}.`,
    heading: `We're sorry, ${p.title} is cancelled.`,
    blocks: [
      { kind: "text", text: `${REFUND_ON_CANCEL.replace("{amount}", rm(pass.totalSen))}` },
      {
        kind: "facts",
        rows: [
          { label: "Pop-up", value: `${p.title}, ${whenText(p)}` },
          { label: "Pass", value: pass.id },
        ],
      },
      slices(pass, true),
      { kind: "text", text: "We'll post the next pop-up on Instagram first." },
    ],
  });
}

/** One pass cancelled while the pop-up goes ahead, usually because its holder asked. @param {Popup} p @param {Pass} pass @param {string} siteUrl @returns {Rendered} */
export function passCancelled(p, pass, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `Your pass ${pass.id} for ${p.title} is cancelled`,
    preheader: `We're refunding your ${rm(pass.totalSen)}.`,
    heading: `Your pass is cancelled, ${pass.name}.`,
    blocks: [
      { kind: "text", text: REFUND_ON_CANCEL.replace("{amount}", rm(pass.totalSen)) },
      {
        kind: "facts",
        rows: [
          { label: "Pop-up", value: `${p.title}, ${whenText(p)}` },
          { label: "Pass", value: pass.id },
        ],
      },
      slices(pass, true),
      { kind: "text", text: "The pop-up itself goes ahead. Walk-ins are welcome while slices last." },
    ],
  });
}

// ---- Telegram to Marina. The html tag escapes every value. ----

/** @param {Live} live */
const flavourLines = (live) =>
  live.inv.flavours.map((f) => html`${f.name}: ${f.held} on passes, ${f.left} left for walk-ins`);

/** @param {Live} live @param {string} siteUrl */
export function soldOutTelegram(live, siteUrl) {
  return [
    html`🍰 <b>${live.popup.title} is sold out</b>`,
    html`${live.usage.held} slices on ${live.usage.passes} passes. ${live.popup.walkinReserve} kept back for walk-ins.`,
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
    html`${live.usage.passes} passes, ${live.usage.held} slices to hand over.`,
    ...flavourLines(live),
    ...(windows.length ? [html`<i>Passes per window</i>`, ...windows] : []),
    html`Door mode: ${siteUrl}/admin/popups/${p.id}/door`,
  ].join("\n");
}

/**
 * A payment that landed after its hold lapsed. The pass is honoured; `short` lists flavours now promised beyond stock.
 * @param {Popup} p @param {Pass} pass @param {{ name: string, by: number }[]} short @param {string} siteUrl
 */
export function latePassTelegram(p, pass, short, siteUrl) {
  return [
    html`⚠️ <b>Late payment on pass ${pass.id}</b> · ${p.title}`,
    html`It was paid after its checkout hold expired. The pass is valid.`,
    short.length
      ? html`<b>Now over stock:</b> ${short.map((s) => `${s.name} by ${s.by}`).join(", ")}. Refund it in CHIP, or find the slices.`
      : html`There was still stock for it, so nothing is oversold.`,
    html`${siteUrl}/admin/popups/${p.id}`,
  ].join("\n");
}
