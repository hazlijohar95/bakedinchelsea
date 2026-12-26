// @ts-check
// The email design system. An email is data: a heading, the one line that matters most (the lede), a list of blocks of
// plain strings, and for good news a picture of a cake.
// One renderer turns it into table-based HTML that holds up in Gmail, Apple Mail and Outlook, and another into its
// plain-text twin. Content never contains markup, so everything a customer typed is escaped by the `html` tag.

import { DRAWN } from "../domain/catalog.js";
import { longMoment } from "../domain/dates.js";
import { html, raw } from "../http.js";

/**
 * @typedef {{ label: string, value: string, href?: string }} Fact
 * @typedef {{ title: string, detail?: string, amount?: string }} Item
 * @typedef {{ kind: "text", text: string }
 *   | { kind: "facts", rows: Fact[], label?: string }
 *   | { kind: "items", items: Item[], total?: string }
 *   | { kind: "button", label: string, href: string }
 *   | { kind: "link", label: string, href: string }
 *   | { kind: "note", text: string }
 *   | { kind: "section", text: string }
 *   | { kind: "list", items: string[], label?: string }} Block
 * @typedef {{ room: "butter" | "blush", cake: string }} Art  Butter for whole cakes, blush for pop-ups; `cake` is a slug.
 * @typedef {{ siteUrl: string, subject: string, preheader: string, art?: Art, heading: string, lede?: string,
 *   blocks: Block[] }} Email  `siteUrl` is the origin the logo and picture are served from.
 * @typedef {{ subject: string, html: string, text: string }} Rendered
 */

// The site's tokens by value, because email clients have no custom properties.
const GROUND = "#e9e2d6";
const CARD = "#ffffff";
const PANEL = "#fbf6ee";
const INK = "#231b38";
const MUTED = "#5e564d";
const ACCENT = "#ee6a8c";
const LINK = "#b03259";
const HAIR = "#e9e2d6";
const ON_INK = "#fffaed";
const SANS = "DM Sans, Helvetica Neue, Helvetica, Arial, sans-serif";
const SERIF = "Instrument Serif, Georgia, Times New Roman, serif";
const MONO = "DM Mono, SFMono-Regular, Menlo, Consolas, monospace";
export const INSTAGRAM = "https://www.instagram.com/bakedinchelsea";

// The header logo is a PNG because Gmail strips SVG. tools/brand/build.py draws it at three times these CSS pixels.
// It carries its own dark label, so it reads the same on a page a client has darkened.
const LOGO = { path: "/assets/brand/logo-email.png", width: 164, height: 39 };

/** The picture across the top of the card. tools/art/email.mjs draws one for each room and cake, at twice this size. */
export const ART = { width: 560, height: 280 };

/** A cake that isn't drawn yet borrows the first. @param {string} siteUrl @param {Art} art */
const artUrl = (siteUrl, { room, cake }) =>
  `${siteUrl}/assets/email/${room}-${DRAWN.includes(cake) ? cake : DRAWN[0]}.png`;

/** "Tuesday 8 December, 3:45pm", "Tuesday 12 January, 8pm": a moment as every email writes it. @param {string} iso */
export const moment = (iso) => longMoment(iso).replace(/(?::00)? ([ap]m)$/, "$1");

// Apple Mail and iOS honour these. Gmail and Outlook apply their own dark mode, which the palette survives:
// ink on white, icing on ink, and raspberry only as decoration, never behind or as body text.
const STYLE = `
:root { color-scheme: light dark; supported-color-schemes: light dark; }
body { margin: 0; padding: 0; width: 100%; -webkit-text-size-adjust: 100%; }
a { color: ${LINK}; }
@media (max-width: 620px) {
  .px { padding-left: 24px !important; padding-right: 24px !important; }
  .h1 { font-size: 34px !important; line-height: 38px !important; }
}
@media (prefers-color-scheme: dark) {
  .bg { background: #1a1622 !important; }
  .card { background: ${INK} !important; }
  .panel { background: #2f2549 !important; }
  .fg { color: ${ON_INK} !important; }
  .muted { color: #cbc3d6 !important; }
  .hair { border-color: #453a63 !important; }
  .btn { background: ${ON_INK} !important; }
  .btn a { color: ${INK} !important; }
  .link { color: #fbd3dc !important; }
}`;

/** @param {string} s */
const oneLine = (s) => s.replace(/\s+/g, " ").trim();

/** @param {Fact} f */
const factValue = (f) =>
  f.href
    ? html`<a class="link" href="${f.href}" style="color:${LINK};text-decoration:underline">${f.value}</a>`
    : f.value;

/** @param {string | undefined} text */
const labelHtml = (text) =>
  text
    ? html`<p class="muted" style="margin:24px 0 8px;font-family:${MONO};font-size:12px;line-height:18px;letter-spacing:.06em;text-transform:uppercase;color:${MUTED}">${text}</p>`
    : "";

/** @param {Block} block */
function blockHtml(block) {
  const p = `margin:0 0 16px;font-family:${SANS};font-size:16px;line-height:1.6;color:${INK}`;
  switch (block.kind) {
    case "text":
      return html`<p class="fg" style="${p}">${block.text}</p>`;
    case "section":
      return html`<p class="fg" style="margin:32px 0 10px;font-family:${SANS};font-size:18px;font-weight:bold;line-height:26px;color:${INK}">${block.text}</p>`;
    case "note":
      return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">
<tr><td class="fg panel" bgcolor="${PANEL}" style="padding:16px 20px;background:${PANEL};border-radius:16px;font-family:${SANS};font-size:15px;line-height:1.5;color:${INK}">${block.text}</td></tr>
</table>`;
    case "list":
      return html`${labelHtml(block.label)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">
${block.items.map(
  (
    item,
  ) => html`<tr><td width="18" valign="top" style="font-family:${SANS};font-size:16px;line-height:1.6;color:${ACCENT}">•</td>
<td class="fg" style="font-family:${SANS};font-size:16px;line-height:1.6;color:${INK}">${item}</td></tr>`,
)}
</table>`;
    case "facts":
      return html`${labelHtml(block.label)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px">
${block.rows.map(
  (f) => html`<tr>
<td class="muted hair" width="110" valign="top" style="padding:15px 12px 13px 0;border-top:1px solid ${HAIR};font-family:${MONO};font-size:12px;line-height:18px;letter-spacing:.06em;text-transform:uppercase;color:${MUTED}">${f.label}</td>
<td class="fg hair" valign="top" style="padding:12px 0;border-top:1px solid ${HAIR};font-family:${SANS};font-size:16px;line-height:1.5;color:${INK}">${factValue(f)}</td>
</tr>`,
)}
</table>`;
    case "items":
      return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px">
${block.items.map(
  (i) => html`<tr>
<td class="fg hair" valign="top" style="padding:12px 12px 12px 0;border-top:1px solid ${HAIR};font-family:${SANS};font-size:16px;line-height:1.5;color:${INK}">${i.title}${
    i.detail ? html`<br><span class="muted" style="font-size:14px;color:${MUTED}">${i.detail}</span>` : ""
  }</td>
<td class="fg hair" valign="top" align="right" style="padding:12px 0;border-top:1px solid ${HAIR};font-family:${SANS};font-size:16px;line-height:1.5;color:${INK};white-space:nowrap">${i.amount ?? ""}</td>
</tr>`,
)}
${
  block.total
    ? html`<tr>
<td class="fg hair" style="padding:12px 12px 0 0;border-top:1px solid ${HAIR};font-family:${SANS};font-size:16px;font-weight:bold;color:${INK}">Total</td>
<td class="fg hair" align="right" style="padding:12px 0 0;border-top:1px solid ${HAIR};font-family:${SANS};font-size:16px;font-weight:bold;color:${INK};white-space:nowrap">${block.total}</td>
</tr>`
    : ""
}
</table>`;
    case "button":
      return html`<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:8px auto 24px">
<tr><td class="btn" bgcolor="${INK}" style="background:${INK};border-radius:999px;mso-padding-alt:14px 28px">
<a href="${block.href}" style="display:inline-block;padding:14px 28px;font-family:${SANS};font-size:16px;font-weight:bold;line-height:1.2;color:${ON_INK};text-decoration:none;border-radius:999px">${block.label}</a>
</td></tr>
</table>`;
    case "link":
      return html`<p style="margin:0 0 16px;font-family:${SANS};font-size:16px;line-height:1.6;text-align:center"><a class="link" href="${block.href}" style="color:${LINK};text-decoration:underline">${block.label}</a></p>`;
  }
}

/** @param {Email} email @returns {Rendered} */
export function renderEmail(email) {
  const { siteUrl } = email;
  const subject = oneLine(email.subject);
  const page = html`<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${subject}</title>
${raw("<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->")}
<style>${raw(STYLE)}</style>
</head>
<body class="bg" style="margin:0;padding:0;background:${GROUND}">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all">${oneLine(email.preheader)}${raw("&#8199;&#65279;&#847;".repeat(40))}</div>
<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${GROUND}" style="background:${GROUND}">
<tr><td align="center" style="padding:40px 12px 48px">
${raw('<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td align="center" style="padding:0 0 24px">
<a href="${siteUrl}" style="text-decoration:none"><img src="${siteUrl}${LOGO.path}" width="${LOGO.width}" height="${LOGO.height}" alt="Baked in Chelsea" style="display:block;border:0;outline:none;max-width:100%;height:auto;font-family:${SERIF};font-size:22px;line-height:${LOGO.height}px;color:${INK}"></a>
</td></tr>
${
  email.art
    ? html`<tr><td class="card" bgcolor="${CARD}" style="background:${CARD};border-radius:24px 24px 0 0;font-size:0;line-height:0">
<img src="${artUrl(siteUrl, email.art)}" width="${ART.width}" height="${ART.height}" alt="" style="display:block;border:0;outline:none;width:100%;max-width:${ART.width}px;height:auto;border-radius:24px 24px 0 0">
</td></tr>`
    : ""
}
<tr><td class="card px" bgcolor="${CARD}" style="background:${CARD};border-radius:${email.art ? "0 0 24px 24px" : "24px"};padding:36px 40px 24px">
<h1 class="fg h1" style="margin:0 0 ${email.lede ? 12 : 20}px;font-family:${SERIF};font-size:38px;font-weight:normal;line-height:42px;letter-spacing:-.01em;text-align:center;color:${INK}">${email.heading}</h1>
${email.lede ? html`<p class="muted" style="margin:0 0 24px;font-family:${SANS};font-size:18px;line-height:27px;text-align:center;color:${MUTED}">${email.lede}</p>` : ""}
${email.blocks.map(blockHtml)}
</td></tr>
<tr><td class="px muted" align="center" style="padding:24px 40px 0;font-family:${SANS};font-size:13px;line-height:1.6;color:${MUTED}">
Baked in Chelsea · Kuala Lumpur · <a class="link" href="${INSTAGRAM}" style="color:${LINK}">@bakedinchelsea</a><br>
Questions? Reply to this email.
</td></tr>
</table>
${raw("<!--[if mso]></td></tr></table><![endif]-->")}
</td></tr>
</table>
</body>
</html>`;
  return { subject, html: page.value, text: renderText(email) };
}

/** @param {Block} block @returns {string} */
function blockText(block) {
  switch (block.kind) {
    case "text":
      return block.text;
    case "section":
      return `${block.text.toUpperCase()}\n${"-".repeat(Math.min(block.text.length, 60))}`;
    case "note":
      return `> ${block.text}`;
    case "list":
      return [...(block.label ? [`${block.label}:`] : []), ...block.items.map((i) => `- ${i}`)].join("\n");
    case "facts":
      return [
        ...(block.label ? [`${block.label}:`] : []),
        ...block.rows.map((f) => `${f.label}: ${f.value}${f.href ? ` (${f.href})` : ""}`),
      ].join("\n");
    case "items":
      return [
        ...block.items.map((i) => `${i.title}${i.amount ? `  ${i.amount}` : ""}${i.detail ? `\n  ${i.detail}` : ""}`),
        ...(block.total ? [`Total  ${block.total}`] : []),
      ].join("\n");
    case "button":
    case "link":
      return `${block.label}: ${block.href}`;
  }
}

/** @param {Email} email */
function renderText(email) {
  return [
    email.heading,
    ...(email.lede ? [email.lede] : []),
    ...email.blocks.map(blockText),
    `Baked in Chelsea · Kuala Lumpur · @bakedinchelsea\n${INSTAGRAM}\nQuestions? Reply to this email.`,
  ].join("\n\n");
}
