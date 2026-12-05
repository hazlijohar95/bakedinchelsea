// @ts-check
// The email design system. An email is data: a heading and a list of blocks of plain strings.
// One renderer turns it into table-based HTML that holds up in Gmail, Apple Mail and Outlook, and another into its
// plain-text twin. Content never contains markup, so everything a customer typed is escaped by the `html` tag.

import { html, raw } from "../http.js";

/**
 * @typedef {{ label: string, value: string, href?: string }} Fact
 * @typedef {{ title: string, detail?: string, amount?: string }} Item
 * @typedef {{ kind: "text", text: string }
 *   | { kind: "facts", rows: Fact[], label?: string }
 *   | { kind: "items", items: Item[], total?: string }
 *   | { kind: "button", label: string, href: string }
 *   | { kind: "note", text: string }
 *   | { kind: "section", text: string }
 *   | { kind: "list", items: string[], label?: string }} Block
 * @typedef {{ siteUrl: string, subject: string, preheader: string, heading: string, blocks: Block[] }} Email  `siteUrl` is the origin the logo is served from.
 * @typedef {{ subject: string, html: string, text: string }} Rendered
 */

const PAPER = "#faf7f0";
const CARD = "#fffdf8";
const INK = "#1a1714";
const MUTED = "#5e564d";
const BERRY = "#ee6a8c";
const LINK = "#c33d68";
const HAIR = "#e6ddcd";
const SANS = "Helvetica Neue, Helvetica, Arial, sans-serif";
const SERIF = "Georgia, Times New Roman, serif";
export const INSTAGRAM = "https://www.instagram.com/bakedinchelsea";

// The header logo is a PNG because Gmail strips SVG. tools/brand/build.py draws it at twice these CSS pixels, on a
// paper slab so it survives clients that darken the page. LOGO_INSET is the slab's own left padding.
const LOGO = { path: "/assets/brand/logo-email.png", width: 340, height: 48 };
const LOGO_INSET = 14;

// Apple Mail and iOS honour these. Gmail and Outlook apply their own dark mode, which the palette survives:
// ink on paper, paper on ink, and berry only as decoration, never behind or as body text.
const STYLE = `
:root { color-scheme: light dark; supported-color-schemes: light dark; }
body { margin: 0; padding: 0; width: 100%; -webkit-text-size-adjust: 100%; }
a { color: ${LINK}; }
@media (max-width: 620px) {
  .px { padding-left: 20px !important; padding-right: 20px !important; }
  .logo { padding-left: ${20 - LOGO_INSET}px !important; padding-right: 20px !important; }
  .h1 { font-size: 26px !important; }
}
@media (prefers-color-scheme: dark) {
  .bg { background: ${INK} !important; }
  .card { background: #24201c !important; border-color: #4a423a !important; }
  .fg { color: ${PAPER} !important; }
  .muted { color: #c9bfb2 !important; }
  .hair { border-color: #3a342e !important; }
  .btn { background: ${PAPER} !important; }
  .btn a { color: ${INK} !important; }
  .link { color: #f6b7c6 !important; }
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
    ? html`<p class="muted" style="margin:0 0 6px;font-family:${SANS};font-size:12px;line-height:1.5;letter-spacing:.08em;text-transform:uppercase;color:${MUTED}">${text}</p>`
    : "";

/** @param {Block} block */
function blockHtml(block) {
  const p = `margin:0 0 16px;font-family:${SANS};font-size:16px;line-height:1.6;color:${INK}`;
  switch (block.kind) {
    case "text":
      return html`<p class="fg" style="${p}">${block.text}</p>`;
    case "section":
      return html`<p class="fg" style="margin:28px 0 10px;font-family:${SERIF};font-size:19px;line-height:1.3;color:${INK}">${block.text}</p>`;
    case "note":
      return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">
<tr><td width="4" bgcolor="${BERRY}" style="background:${BERRY};width:4px"></td>
<td class="fg" style="padding:10px 14px;font-family:${SANS};font-size:15px;line-height:1.5;color:${INK}">${block.text}</td></tr>
</table>`;
    case "list":
      return html`${labelHtml(block.label)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">
${block.items.map(
  (
    item,
  ) => html`<tr><td class="muted" width="18" valign="top" style="font-family:${SANS};font-size:16px;line-height:1.6;color:${MUTED}">·</td>
<td class="fg" style="font-family:${SANS};font-size:16px;line-height:1.6;color:${INK}">${item}</td></tr>`,
)}
</table>`;
    case "facts":
      return html`${labelHtml(block.label)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px">
${block.rows.map(
  (f) => html`<tr>
<td class="muted hair" width="110" valign="top" style="padding:10px 12px 10px 0;border-top:1px solid ${HAIR};font-family:${SANS};font-size:13px;line-height:1.5;letter-spacing:.06em;text-transform:uppercase;color:${MUTED}">${f.label}</td>
<td class="fg hair" valign="top" style="padding:10px 0;border-top:1px solid ${HAIR};font-family:${SANS};font-size:16px;line-height:1.5;color:${INK}">${factValue(f)}</td>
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
<td class="fg hair" style="padding:12px 12px 0 0;border-top:1.5px solid ${INK};font-family:${SANS};font-size:16px;font-weight:bold;color:${INK}">Total</td>
<td class="fg hair" align="right" style="padding:12px 0 0;border-top:1.5px solid ${INK};font-family:${SANS};font-size:16px;font-weight:bold;color:${INK};white-space:nowrap">${block.total}</td>
</tr>`
    : ""
}
</table>`;
    case "button":
      return html`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px">
<tr><td class="btn" bgcolor="${INK}" style="background:${INK};border-radius:999px;mso-padding-alt:14px 28px">
<a href="${block.href}" style="display:inline-block;padding:14px 28px;font-family:${SANS};font-size:16px;font-weight:bold;line-height:1.2;color:${PAPER};text-decoration:none;border-radius:999px">${block.label}</a>
</td></tr>
</table>`;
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
<body class="bg" style="margin:0;padding:0;background:${PAPER}">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all">${oneLine(email.preheader)}${raw("&#8199;&#65279;&#847;".repeat(40))}</div>
<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAPER}" style="background:${PAPER}">
<tr><td align="center" style="padding:24px 12px 40px">
${raw('<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
<tr><td class="logo" style="padding:0 32px 12px ${32 - LOGO_INSET}px">
<a href="${siteUrl}" style="text-decoration:none"><img class="fg" src="${siteUrl}${LOGO.path}" width="${LOGO.width}" height="${LOGO.height}" alt="Baked in Chelsea" style="display:block;border:0;outline:none;max-width:100%;height:auto;font-family:${SERIF};font-size:20px;line-height:${LOGO.height}px;color:${INK}"></a>
</td></tr>
<tr><td class="card px" bgcolor="${CARD}" style="background:${CARD};border:1.5px solid ${INK};border-radius:20px;padding:36px 32px 20px">
<h1 class="fg h1" style="margin:0 0 20px;font-family:${SERIF};font-size:30px;font-weight:normal;line-height:1.2;color:${INK}">${email.heading}</h1>
${email.blocks.map(blockHtml)}
</td></tr>
<tr><td class="px muted" style="padding:20px 32px 0;font-family:${SANS};font-size:13px;line-height:1.6;color:${MUTED}">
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
      return `${block.label}: ${block.href}`;
  }
}

/** @param {Email} email */
function renderText(email) {
  return [
    email.heading,
    ...email.blocks.map(blockText),
    `Baked in Chelsea · Kuala Lumpur · @bakedinchelsea\n${INSTAGRAM}\nQuestions? Reply to this email.`,
  ].join("\n\n");
}
