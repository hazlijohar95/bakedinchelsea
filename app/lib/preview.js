// @ts-check
// What an editor's form will look like on the website, drawn in the browser by the same functions that draw the public
// pages, so the preview can't drift from them and follows every keystroke without asking the server. A half-filled
// form still draws: what is missing or can't be read yet gets a stand-in, and is named so the editor can say so.

import { defaultCutoff } from "../../site/js/popup-rules.js";
import { productFromDraft, SIZE_IDS } from "../../worker/admin/shared/menu.js";
import { sizesOf } from "../../worker/domain/catalog.js";
import { addDays, todayInMalaysia } from "../../worker/domain/dates.js";
import { publicView } from "../../worker/domain/live.js";
import { inventory, keptForList, parsePopupForm, phaseOf } from "../../worker/domain/popup.js";
import { popupPage } from "../../worker/popups/pages.js";
import { cakePage } from "../../worker/shop/cake.js";
import { stillShell } from "../../worker/shop/layout.js";

/** @typedef {import("./popup-form.js").PopupDraft} PopupDraft */
/** @typedef {import("../../worker/domain/popup.js").Usage} Usage */
/** @typedef {import("../../worker/domain/popup.js").Popup} Popup */

/** The page around a preview, drawn once; the body changes inside it. @param {string} [stylesheet] */
export const previewShell = (stylesheet) => `<!doctype html>${stillShell(stylesheet)}`;

/** Stand-ins for a pop-up's required fields, by the name of the complaint each clears, and what to call it. */
const POPUP_STAND_INS = /** @type {Record<string, { values: Partial<PopupDraft>, name: string }>} */ ({
  title: { values: { title: "Pop-up title" }, name: "title" },
  venue: { values: { venue: "Venue" }, name: "venue" },
  area: { values: { area: "Area" }, name: "area" },
  price: { values: { price: "30" }, name: "price" },
  perPersonMax: { values: { perPersonMax: "2" }, name: "limit per person" },
  walkinReserve: { values: { walkinReserve: "0" }, name: "walk-in reserve" },
  listReserve: { values: { listReserve: "0" }, name: "priority list reserve" },
  earlyHours: { values: { earlyHours: "0" }, name: "early access" },
  windowCapacity: { values: { windowMinutes: "0" }, name: "passes per window" },
  opens: { values: { opensDate: "", opensTime: "" }, name: "pre-order opening time" },
  cutoff: { values: { cutoffDate: "", cutoffTime: "" }, name: "pre-order closing time" },
  cover: { values: { cover: "" }, name: "cover" },
  partners: { values: { partners: [] }, name: "partner link" },
});

/** @param {PopupDraft} d */
const parse = (d) =>
  parsePopupForm(
    (key) => {
      const v = /** @type {Record<string, unknown>} */ (d)[key];
      return typeof v === "string" ? v.trim() : "";
    },
    (key) => {
      switch (key) {
        case "flavourName":
          return d.flavours.map((f) => f.name);
        case "flavourSlug":
          return d.flavours.map((f) => f.slug);
        case "flavourStock":
          return d.flavours.map((f) => f.stock);
        case "noteIcon":
          return d.notes.map((n) => n.icon);
        case "noteText":
          return d.notes.map((n) => n.text);
        case "partnerIcon":
          return d.partners.map((p) => p.icon);
        case "partnerLabel":
          return d.partners.map((p) => p.label);
        case "partnerHandle":
          return d.partners.map((p) => p.handle);
        case "partnerUrl":
          return d.partners.map((p) => p.url);
        default:
          return [];
      }
    },
  );

/**
 * The pop-up's page as it will be once published, or saved when it already is.
 * @param {PopupDraft} typed
 * @param {{ usage: Usage | null, publishedAt: string | null, now: Date, waitlist?: import("../../worker/domain/waitlist.js").PopupWaitlist | null, menu?: import("../../worker/domain/waitlist.js").Listing[] }} state
 * @returns {{ body: string, missing: string[] }}
 */
export function popupPreview(typed, { usage, publishedAt, now, waitlist = null, menu = [] }) {
  let d = typed;
  /** @type {Set<string>} */
  const missing = new Set();
  let parsed = parse(d);
  // Clearing one complaint can uncover another (a reserve with no slices, say), so this goes round until none is left.
  for (let round = 0; !parsed.ok && round < 5; round++) {
    for (const key of Object.keys(parsed.errors)) {
      if (key === "start" || key === "end") {
        missing.add("date and time");
        d = { ...d, date: d.date || addDays(todayInMalaysia(now), 7), start: "15:00", end: "18:00" };
      } else if (key.startsWith("flavour-")) {
        const row = Number(key.slice("flavour-".length));
        missing.add(`${d.flavours[row]?.name.trim() || "a flavour"} stock`);
        d = { ...d, flavours: d.flavours.filter((_, i) => i !== row) };
        break; // The rows after it have moved up.
      } else {
        const standIn = POPUP_STAND_INS[key];
        if (!standIn) continue;
        missing.add(standIn.name);
        d = { ...d, ...standIn.values };
      }
    }
    parsed = parse(d);
  }
  if (!parsed.ok) return { body: "", missing: [...missing] };
  const at = publishedAt ?? now.toISOString();
  const fields = parsed.value;
  /** @type {Popup} */
  const popup = {
    ...fields,
    cutoffAt: fields.cutoffAt ?? (publishedAt ? null : defaultCutoff(fields, now)),
    id: "preview",
    status: "published",
    publishedAt: at,
    cancelledAt: null,
    changedAt: null,
    revision: 0,
    createdAt: at,
    updatedAt: at,
    listOpen: false,
    invitesOpen: false,
    rounds: null,
  };
  const held = usage ?? { flavours: new Map(), held: 0, listHeld: 0, passes: 0, windows: new Map() };
  const inv = inventory(popup, held);
  const phase = phaseOf(popup, inv, now);
  const view = publicView(
    { popup, usage: held, inv, kept: keptForList(popup, inv, held, now), phase, listPhase: phase },
    waitlist,
  );
  return { body: popupPage(view, { turnstileSiteKey: "", cancelled: false, menu }).value, missing: [...missing] };
}

/**
 * A cake's page as it will be once it's on the menu.
 * @param {import("../../worker/admin/shared/menu.js").ProductDraft} typed @param {import("../../worker/domain/settings.js").Settings} settings
 * @returns {{ body: string, missing: string[] }}
 */
export function cakePreview(typed, settings) {
  const d = { ...typed, prices: { ...typed.prices } };
  /** @type {string[]} */
  const missing = [];
  if (!d.name) missing.push("name");
  if (!d.collection) missing.push("collection");
  if (!d.images.length) missing.push("photo");
  const read = () =>
    productFromDraft(
      { ...d, name: d.name || "Cake name", collection: d.collection || "caramel", active: false },
      "preview",
      0,
    );
  let parsed = read();
  for (let round = 0; !parsed.ok && round <= SIZE_IDS.length; round++) {
    const size = SIZE_IDS.find((id) => !parsed.ok && parsed.field === `price_${id}`);
    if (size) d.prices[size] = "";
    else d.images = [];
    parsed = read();
  }
  if (!parsed.ok) return { body: "", missing };
  if (!sizesOf(parsed.product).length) missing.push("price");
  for (const [name, value] of /** @type {const} */ ([
    ["tagline", d.tagline],
    ["description", d.description],
    ["ingredients", d.inside],
    ["allergens", d.allergens],
  ]))
    if (!value) missing.push(name);
  return { body: cakePage({ product: parsed.product, related: [], settings }).value, missing };
}
