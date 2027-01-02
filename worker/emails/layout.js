// @ts-check
// The email design system, on React Email's components (react.email). An email is data: a heading, the one line that
// matters most (the lede), a list of blocks of plain strings, and for good news a picture of a cake. `renderEmail` turns
// it into table-based HTML that holds up in Gmail, Apple Mail and Outlook, and into a plain-text twin. Content never
// contains markup, so React escapes everything a customer typed.
//
// The markup is written with createElement (`h`), not JSX, because node runs these files as they are in the tests. It is
// rendered with react-dom rather than React Email's own `render`, which would put Prettier and an HTML-to-text parser in
// the Worker for a worse text version than `renderText` below.

import { Fragment, createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Body,
  Button,
  Column,
  Container,
  Font,
  Head,
  Heading,
  Html,
  Img,
  Link,
  Preview,
  Row,
  Section,
  Text,
} from "react-email";
import { DRAWN } from "../domain/catalog.js";
import { longMoment } from "../domain/dates.js";

/**
 * @typedef {import("react").CSSProperties} Style
 * @typedef {{ room: "butter" | "blush", cake: string }} Art  Butter for whole cakes, blush for pop-ups; `cake` is a slug.
 * @typedef {{ label: string, value: string, href?: string }} Fact
 * @typedef {{ title: string, detail?: string, amount?: string, art?: Art }} Item  `art` draws the cake beside it.
 * @typedef {{ name: string, detail: string, photo: string | null, art: string }} Cake  `photo` is a studio photo's name
 *   (domain/photos.js's inEmails). Without one it is drawn: `art` is a slug.
 * @typedef {{ kind: "text", text: string }
 *   | { kind: "facts", rows: Fact[], label?: string }
 *   | { kind: "items", items: Item[], off?: { label: string, amount: string }, total?: string }
 *   | { kind: "button", label: string, href: string }
 *   | { kind: "link", label: string, href: string }
 *   | { kind: "note", text: string }
 *   | { kind: "section", text: string }
 *   | { kind: "code", code: string }
 *   | { kind: "cakes", cakes: Cake[], href: string }
 *   | { kind: "list", items: string[], label?: string }} Block
 * @typedef {{ siteUrl: string, subject: string, preheader: string, art?: Art, heading: string, lede?: string,
 *   blocks: Block[], fromName?: string, list?: List }} Email  `siteUrl` is the origin the pictures and fonts are served from.
 * @typedef {{ why: string, stopUrl: string, business: string }} List  For an email that isn't about something they did:
 *   why they get it, their link to stop it, and the registered name and address, a line each.
 * @typedef {{ subject: string, html: string, text: string, fromName?: string }} Rendered  `fromName` is who the inbox
 *   says it's from, when that isn't just the shop.
 */

// The site's tokens by value, because email clients have no custom properties.
const GROUND = "#e9e2d6";
const CARD = "#ffffff";
const PANEL = "#fbf6ee";
const TINT = "#fdeef2";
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
/** Who an email that asks for an answer is from: people write back to a person sooner than to a shop. */
export const FROM_MARINA = "Marina at Baked in Chelsea";
/** What the thank-yous ask. The answers come back as replies, to REPLY_TO. */
export const ONE_QUESTION = "One question: what should we change for next time?";

// Apple Mail and iOS load these; Gmail and Outlook fall back to the next name in each stack. React Email's Font also
// sets its family on every element, so DM Sans, the body's, comes last.
const FONTS = /** @type {const} */ ([
  {
    family: "Instrument Serif",
    fallback: "Georgia",
    weight: 400,
    src: "/assets/fonts/instrument-serif-latin.woff2?v=60c06664b5",
  },
  {
    family: "DM Mono",
    fallback: "monospace",
    weight: 400,
    src: "/assets/fonts/dm-mono-400-latin.woff2?v=fd7521f353",
  },
  {
    family: "DM Sans",
    fallback: "Arial",
    weight: "400 700",
    src: "/assets/fonts/dm-sans-latin.woff2?v=9a8a3a93db",
  },
]);

// The header logo is a PNG because Gmail strips SVG. tools/brand/build.py draws it at three times these CSS pixels.
// It carries its own dark label, so it reads the same on a page a client has darkened.
const LOGO = { path: "/assets/brand/logo-email.png", width: 164, height: 39 };

// tools/art/email.mjs draws both of these for each room and cake, at twice the size.
/** The picture across the top of the card. */
export const ART = { width: 560, height: 280 };
/** The cake beside a line of an order, square. */
export const THUMB = 56;
/** A photo of a cake, two side by side in the card. tools/email-photos.mjs makes them over twice this. */
const PHOTO = 232;

/** A cake that isn't drawn yet borrows the first. @param {string} siteUrl @param {Art} art @param {"" | "-small"} [size] */
const artUrl = (siteUrl, { room, cake }, size = "") =>
  `${siteUrl}/assets/email/${room}-${DRAWN.includes(cake) ? cake : DRAWN[0]}${size}.png`;

/** "Tuesday 8 December, 3:45pm", "Tuesday 12 January, 8pm": a moment as every email writes it. @param {string} iso */
export const moment = (iso) => longMoment(iso).replace(/(?::00)? ([ap]m)$/, "$1");

// Apple Mail and iOS honour the dark colours. Gmail and Outlook apply their own dark mode, which the palette survives:
// ink on white, icing on ink, and raspberry only as decoration, never behind or as body text. `Body` repeats its style on
// a table cell inside it and gives that cell no class, so `.bg` names the cell too.
const STYLE = `
:root { color-scheme: light dark; supported-color-schemes: light dark; }
body { margin: 0; padding: 0; width: 100%; -webkit-text-size-adjust: 100%; }
@media (max-width: 620px) {
  .px { padding-left: 24px !important; padding-right: 24px !important; }
  .h1 { font-size: 38px !important; line-height: 40px !important; }
  .btn { display: block !important; }
}
@media (prefers-color-scheme: dark) {
  .bg, .bg > table > tbody > tr > td { background-color: #1a1622 !important; }
  .card { background-color: ${INK} !important; }
  .panel { background-color: #2f2549 !important; }
  .fg { color: ${ON_INK} !important; }
  .muted { color: #cbc3d6 !important; }
  .hair { border-color: #453a63 !important; }
  .btn { background-color: ${ON_INK} !important; color: ${INK} !important; }
  .link { color: #fbd3dc !important; }
}`;

/** @satisfies {Record<string, Style>} */
const S = {
  text: { margin: "0 0 16px", fontFamily: SANS, fontSize: "16px", lineHeight: "26px", color: INK },
  label: {
    fontFamily: MONO,
    fontSize: "12px",
    lineHeight: "18px",
    letterSpacing: ".06em",
    textTransform: "uppercase",
    color: MUTED,
  },
  cell: { fontFamily: SANS, fontSize: "16px", lineHeight: "24px", color: INK, verticalAlign: "top" },
  line: { borderTop: `1px solid ${HAIR}`, borderCollapse: "separate" },
  panel: { margin: "0 0 20px", borderRadius: "16px", borderCollapse: "separate" },
};

/** Text on one line, so nothing in it can start a line of its own. @param {string} s */
export const oneLine = (s) => s.replace(/\s+/g, " ").trim();

/** @param {string} label @param {string} href */
const link = (label, href) =>
  h(Link, { className: "link", href, style: { color: LINK, textDecoration: "underline" } }, label);

/** Cells side by side. React Email types a Row's children as a required prop. @param {Omit<import("react").ComponentProps<typeof Row>, "children">} props @param {import("react").ReactNode[]} cells */
const row = (props, ...cells) => h(Row, { ...props, children: h(Fragment, null, ...cells) });

/** @param {{ children?: string }} props */
const Label = ({ children }) =>
  children ? h(Text, { className: "muted", style: { ...S.label, margin: "24px 0 8px" } }, children) : null;

/** One line of an order: the cake drawn, what it is, and what it cost. @param {{ siteUrl: string, item: Item }} props */
const ItemRow = ({ siteUrl, item }) =>
  row(
    { className: "hair", style: S.line },
    item.art &&
      h(
        Column,
        { width: THUMB + 16, style: { width: `${THUMB + 16}px`, padding: "14px 0" } },
        h(Img, {
          src: artUrl(siteUrl, item.art, "-small"),
          width: THUMB,
          height: THUMB,
          alt: "",
          style: { borderRadius: "14px" },
        }),
      ),
    h(
      Column,
      { className: "fg", style: { ...S.cell, padding: "14px 12px 14px 0", verticalAlign: "middle" } },
      item.title,
      item.detail &&
        h(
          Text,
          { className: "muted", style: { ...S.text, margin: 0, fontSize: "14px", lineHeight: "20px", color: MUTED } },
          item.detail,
        ),
    ),
    item.amount &&
      h(
        Column,
        {
          className: "fg",
          align: "right",
          style: { ...S.cell, padding: "14px 0", verticalAlign: "middle", whiteSpace: "nowrap" },
        },
        item.amount,
      ),
  );

/** A cake in its half of the card: its photo, its name and a line about it. @param {{ siteUrl: string, cake: Cake, href: string }} props */
const CakeCell = ({ siteUrl, cake, href }) =>
  h(
    Fragment,
    null,
    h(
      Link,
      { href },
      h(Img, {
        src: cake.photo
          ? `${siteUrl}/assets/email/${cake.photo}.jpg`
          : artUrl(siteUrl, { room: "blush", cake: cake.art }),
        width: PHOTO,
        alt: cake.name,
        style: {
          width: "100%",
          maxWidth: `${PHOTO}px`,
          height: "auto",
          borderRadius: "18px",
          fontFamily: SANS,
          color: INK,
        },
      }),
    ),
    h(
      Text,
      {
        className: "fg",
        style: { ...S.text, margin: "10px 0 0", fontFamily: SERIF, fontSize: "21px", lineHeight: "25px" },
      },
      cake.name,
    ),
    h(
      Text,
      {
        className: "muted",
        style: { ...S.text, margin: "2px 0 0", fontSize: "14px", lineHeight: "20px", color: MUTED },
      },
      cake.detail,
    ),
  );

/** @template T @param {T[]} items @returns {T[][]} */
const inPairs = (items) => items.flatMap((_, i) => (i % 2 ? [] : [items.slice(i, i + 2)]));

/** @param {{ siteUrl: string, block: Block }} props */
function BlockView({ siteUrl, block }) {
  switch (block.kind) {
    case "text":
      return h(Text, { className: "fg", style: S.text }, block.text);
    case "section":
      return h(
        Heading,
        {
          as: "h2",
          className: "fg",
          style: { ...S.text, margin: "32px 0 10px", fontSize: "18px", fontWeight: "bold" },
        },
        block.text,
      );
    case "note":
      return h(
        Section,
        { className: "panel", style: { ...S.panel, padding: "16px 20px", backgroundColor: TINT } },
        h(Text, { className: "fg", style: { ...S.text, margin: 0, fontSize: "15px", lineHeight: "23px" } }, block.text),
      );
    case "code":
      // Unbroken digits, so a phone can offer to fill them in, and a tap or a double click takes all six.
      return h(
        Section,
        { className: "panel", style: { ...S.panel, padding: "20px", backgroundColor: PANEL } },
        h(
          Text,
          {
            className: "fg",
            style: {
              ...S.text,
              margin: 0,
              fontSize: "38px",
              fontWeight: "bold",
              lineHeight: "44px",
              letterSpacing: ".18em",
              textIndent: ".18em",
              textAlign: "center",
            },
          },
          block.code,
        ),
      );
    case "cakes":
      return h(
        Section,
        { style: { margin: "4px 0 12px" } },
        inPairs(block.cakes).map((pair, i) =>
          row(
            { key: i },
            ...[0, 1].map((side) =>
              h(
                Column,
                {
                  key: side,
                  width: "50%",
                  style: { width: "50%", padding: side ? "0 0 22px 8px" : "0 8px 22px 0", verticalAlign: "top" },
                },
                pair[side] && h(CakeCell, { siteUrl, cake: pair[side], href: block.href }),
              ),
            ),
          ),
        ),
      );
    case "list":
      return h(
        Fragment,
        null,
        h(Label, null, block.label),
        h(
          Section,
          { style: { margin: "0 0 16px" } },
          block.items.map((item, i) =>
            row(
              { key: i },
              h(Column, { width: 18, style: { ...S.cell, width: "18px", padding: "0 0 6px", color: ACCENT } }, "•"),
              h(Column, { className: "fg", style: { ...S.cell, padding: "0 0 6px" } }, item),
            ),
          ),
        ),
      );
    case "facts":
      return h(
        Fragment,
        null,
        h(Label, null, block.label),
        h(
          Section,
          { className: "panel", style: { ...S.panel, padding: "6px 20px", backgroundColor: PANEL } },
          block.rows.map((f, i) =>
            row(
              { key: i, className: "hair", style: i > 0 ? S.line : undefined },
              h(
                Column,
                {
                  className: "muted",
                  width: 96,
                  style: { ...S.label, width: "96px", padding: "15px 12px 13px 0", verticalAlign: "top" },
                },
                f.label,
              ),
              h(
                Column,
                { className: "fg", style: { ...S.cell, padding: "12px 0" } },
                f.href ? link(f.value, f.href) : f.value,
              ),
            ),
          ),
        ),
      );
    case "items": {
      const total = { ...S.cell, fontWeight: "bold" };
      return h(
        Section,
        { style: { margin: "4px 0 20px" } },
        block.items.map((item, i) => h(ItemRow, { key: i, siteUrl, item })),
        block.off &&
          row(
            { className: "hair", style: S.line },
            h(Column, { className: "fg", style: { ...S.cell, padding: "14px 12px 0 0" } }, block.off.label),
            h(Column, { className: "fg", align: "right", style: { ...S.cell, padding: "14px 0 0" } }, block.off.amount),
          ),
        block.total &&
          row(
            { className: "hair", style: S.line },
            h(Column, { className: "fg", style: { ...total, padding: "14px 12px 0 0" } }, "Total"),
            h(Column, { className: "fg", align: "right", style: { ...total, padding: "14px 0 0" } }, block.total),
          ),
      );
    }
    case "button":
      return h(
        Section,
        { style: { margin: "8px 0 24px", textAlign: "center" } },
        h(
          Button,
          {
            className: "btn",
            href: block.href,
            style: {
              padding: "16px 32px",
              borderRadius: "999px",
              backgroundColor: INK,
              color: ON_INK,
              fontFamily: SANS,
              fontSize: "16px",
              fontWeight: "bold",
              textAlign: "center",
            },
          },
          block.label,
        ),
      );
    case "link":
      return h(Text, { style: { ...S.text, textAlign: "center" } }, link(block.label, block.href));
  }
}

/** @param {List} list */
const businessLines = (list) => list.business.split("\n").map(oneLine).filter(Boolean);

/** The logo, the card and the footer. @param {Email} email */
const Card = ({ siteUrl, art, heading, lede, blocks, list }) =>
  h(
    Container,
    { style: { width: "100%", maxWidth: "560px" } },
    h(
      Section,
      { style: { padding: "0 0 24px" } },
      h(
        Link,
        { href: siteUrl },
        h(Img, {
          src: `${siteUrl}${LOGO.path}`,
          width: LOGO.width,
          height: LOGO.height,
          alt: "Baked in Chelsea",
          style: { margin: "0 auto", fontFamily: SERIF, fontSize: "22px", color: INK },
        }),
      ),
    ),
    art &&
      h(Img, {
        src: artUrl(siteUrl, art),
        width: ART.width,
        height: ART.height,
        alt: "",
        style: { width: "100%", maxWidth: `${ART.width}px`, height: "auto", borderRadius: "24px 24px 0 0" },
      }),
    h(
      Section,
      {
        className: "card",
        tdClassName: "px",
        style: {
          padding: "40px 40px 24px",
          backgroundColor: CARD,
          borderRadius: art ? "0 0 24px 24px" : "24px",
          borderCollapse: "separate",
        },
      },
      h(
        Heading,
        {
          className: "fg h1",
          style: {
            margin: lede ? "0 0 14px" : "0 0 24px",
            fontFamily: SERIF,
            fontSize: "44px",
            fontWeight: "normal",
            lineHeight: "46px",
            letterSpacing: "-.01em",
            textAlign: "center",
            textWrap: "balance",
            color: INK,
          },
        },
        heading,
      ),
      lede &&
        h(
          Text,
          {
            className: "muted",
            style: {
              ...S.text,
              margin: "0 0 28px",
              fontSize: "18px",
              lineHeight: "28px",
              textAlign: "center",
              color: MUTED,
            },
          },
          lede,
        ),
      blocks.map((block, i) => h(BlockView, { key: i, siteUrl, block })),
    ),
    h(
      Section,
      { tdClassName: "px", style: { padding: "24px 40px 0" } },
      h(
        Text,
        {
          className: "muted",
          style: { ...S.text, margin: 0, fontSize: "13px", lineHeight: "21px", textAlign: "center", color: MUTED },
        },
        "Baked in Chelsea · Kuala Lumpur · ",
        link("@bakedinchelsea", INSTAGRAM),
        h("br"),
        "Questions? Reply to this email.",
        list && [
          h("br", { key: "gap" }),
          h("br", { key: "why" }),
          `${list.why} `,
          h(Fragment, { key: "stop" }, link("Stop these emails", list.stopUrl)),
          businessLines(list).map((line, i) => h(Fragment, { key: i }, h("br"), line)),
        ],
      ),
    ),
  );

/** @param {string} name @param {string} content */
const meta = (name, content) => h("meta", { name, content });

// Outlook for Windows ignores max-width, so it gets a fixed table round the card, and is told not to scale the pictures.
// React can't write comments, so these go in as they are.
const MSO_HEAD =
  "<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->";
const MSO_OPEN =
  '<!--[if mso]><table role="presentation" width="560" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->';
const MSO_CLOSE = "<!--[if mso]></td></tr></table><![endif]-->";

/** React adds a preload link for each picture, which means nothing in an email. @param {import("react").ReactElement} node */
const markup = (node) => renderToStaticMarkup(node).replace(/<link rel="preload"[^>]*>/g, "");

/** @param {Email} email @returns {Rendered} */
export function renderEmail(email) {
  const subject = oneLine(email.subject);
  const page = markup(
    h(
      Html,
      null,
      h(
        Head,
        null,
        meta("viewport", "width=device-width, initial-scale=1"),
        meta("format-detection", "telephone=no, date=no, address=no, email=no"),
        meta("color-scheme", "light dark"),
        meta("supported-color-schemes", "light dark"),
        h("title", null, subject),
        FONTS.map((f) =>
          h(Font, {
            key: f.family,
            fontFamily: f.family,
            fallbackFontFamily: f.fallback,
            fontWeight: f.weight,
            webFont: { url: `${email.siteUrl}${f.src}`, format: "woff2" },
          }),
        ),
        h("style", { dangerouslySetInnerHTML: { __html: STYLE } }),
      ),
      h(
        Body,
        { className: "bg", style: { margin: 0, padding: "40px 12px 48px", backgroundColor: GROUND } },
        h(Preview, { useTitleTag: false, children: oneLine(email.preheader) }),
        h("div", {
          dangerouslySetInnerHTML: { __html: `${MSO_OPEN}${markup(h(Card, email))}${MSO_CLOSE}` },
        }),
      ),
    ),
  );
  return {
    subject,
    html: `<!doctype html>${page.replace("</head>", () => `${MSO_HEAD}</head>`)}`,
    text: renderText(email),
    fromName: email.fromName,
  };
}

/** What Marina added in her own words, a paragraph for each line. @param {string} note @returns {Block[]} */
export const ownWords = (note) =>
  note
    .split("\n")
    .filter((line) => line.trim())
    .map((text) => ({ kind: "text", text: text.trim() }));

/**
 * A block in the plain-text email. Facts, items and headings keep to their line, so what a customer typed can't add
 * lines that look like the shop's own.
 * @param {Block} block @returns {string}
 */
function blockText(block) {
  switch (block.kind) {
    case "text":
      return block.text;
    case "section":
      return `${oneLine(block.text).toUpperCase()}\n${"-".repeat(Math.min(block.text.length, 60))}`;
    case "code":
      return block.code;
    case "note":
      return `> ${block.text}`;
    case "list":
      return [...(block.label ? [`${block.label}:`] : []), ...block.items.map((i) => `- ${oneLine(i)}`)].join("\n");
    case "cakes":
      return block.cakes.map((c) => `- ${oneLine(c.name)}: ${oneLine(c.detail)}`).join("\n");
    case "facts":
      return [
        ...(block.label ? [`${block.label}:`] : []),
        ...block.rows.map((f) => `${f.label}: ${oneLine(f.value)}${f.href ? ` (${f.href})` : ""}`),
      ].join("\n");
    case "items":
      return [
        ...block.items.map(
          (i) => `${oneLine(i.title)}${i.amount ? `  ${i.amount}` : ""}${i.detail ? `\n  ${oneLine(i.detail)}` : ""}`,
        ),
        ...(block.off ? [`${block.off.label}  ${block.off.amount}`] : []),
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
    oneLine(email.heading),
    ...(email.lede ? [email.lede] : []),
    ...email.blocks.map(blockText),
    `Baked in Chelsea · Kuala Lumpur · @bakedinchelsea\n${INSTAGRAM}\nQuestions? Reply to this email.`,
    ...(email.list
      ? [[email.list.why, `Stop these emails: ${email.list.stopUrl}`, ...businessLines(email.list)].join("\n")]
      : []),
  ].join("\n\n");
}
