// @ts-check
// Door mode's screen as plain functions: the guest list with this phone's unsynced taps applied, how a search finds a
// pass, when hand-overs are open, and the markup for each part. No DOM and no storage, so it can be tested.

/**
 * @typedef {{ id: string, name: string, phone: string, lines: { slug: string, name: string, qty: number }[],
 *   slices: number, window: string | null, status: string, collectedAt: string | null, handovers: number,
 *   swappedIn?: string[] }} Guest  `swappedIn` is missing from a snapshot saved before it existed.
 * @typedef {{ slug: string, name: string, stock: number, held: number, walkins: number, replacements: number,
 *   left: number }} Stock
 * @typedef {{ id: string, title: string, startsAt: string, endsAt: string, phase: string, doorOpensAt: string,
 *   doorClosesAt: string, flavours: { slug: string, name: string }[] }} DoorPopup
 * @typedef {{ serverTime: string, popup: DoorPopup, inventory: Stock[], guests: Guest[] }} Snapshot
 * @typedef {{ uid: string, type: "redeem", orderId: string, at: string, replace: { from: string, to: string }[] }
 *   | { uid: string, type: "undo_redeem", orderId: string, at: string }
 *   | { uid: string, type: "walkin", slug: string, at: string }
 *   | { uid: string, type: "undo_walkin", target: string, slug: string, at: string }} Item
 * @typedef {{ guests: Guest[], stock: Stock[] }} View
 * @typedef {{ kind: "guest", id: string } | { kind: "missing", code: string }} Selection
 */

const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});
const day = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "Asia/Kuala_Lumpur",
});

/** "8:30pm". @param {string} iso */
export const timeOf = (iso) => clock.format(new Date(iso)).replace(" ", "");

/** @param {string} s */
export const esc = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** @param {number} n */
const slices = (n) => `${n} slice${n === 1 ? "" : "s"}`;

/** The guest list with this device's unsynced taps applied, so the screen matches what happened at the table. @param {Snapshot} snap @param {Item[]} queue @returns {View} */
export function view(snap, queue) {
  /** @type {Map<string, Guest>} */
  const guests = new Map(snap.guests.map((g) => [g.id, { ...g, swappedIn: g.swappedIn ?? [] }]));
  /** @type {Map<string, Stock>} */
  const stock = new Map(snap.inventory.map((s) => [s.slug, { ...s }]));
  for (const item of queue) {
    if (item.type === "redeem") {
      const g = guests.get(item.orderId);
      if (g && g.status === "paid") {
        g.status = "collected";
        g.collectedAt = item.at;
        g.swappedIn = [...(g.swappedIn ?? []), ...item.replace.map((swap) => swap.to)];
        for (const swap of item.replace) {
          const s = stock.get(swap.to);
          if (s) {
            s.left -= 1;
            s.replacements += 1;
          }
        }
      }
    } else if (item.type === "undo_redeem") {
      const g = guests.get(item.orderId);
      if (g && g.status === "collected") {
        g.status = "paid";
        g.collectedAt = null;
        g.swappedIn = [];
      }
    } else if (item.type === "walkin") {
      const s = stock.get(item.slug);
      if (s) {
        s.left -= 1;
        s.walkins += 1;
      }
    } else {
      const s = stock.get(item.slug);
      if (s) {
        s.left += 1;
        s.walkins -= 1;
      }
    }
  }
  return { guests: [...guests.values()], stock: [...stock.values()] };
}

// ---- Finding a pass ----

/** Pass codes use this alphabet (worker/domain/order.js): no 0, 1, I, L or O. */
const CODE = /^(?:BIC-?)?([2-9A-HJKMNP-Z]{6})$/;

/** The pass code typed or scanned, or null when the text isn't one. @param {string} text */
export function codeOf(text) {
  const match = text.trim().toUpperCase().replace(/\s+/g, "").match(CODE);
  return match ? `BIC-${match[1]}` : null;
}

/** A pass code inside a scanned QR link. @param {string} raw */
export function codeInLink(raw) {
  const match = raw.match(/BIC-[A-Z0-9]{6}(?![A-Z0-9])/i);
  return match ? match[0].toUpperCase() : null;
}

/** Passes matching a code prefix, a name or the end of a phone number. @param {string} query @param {Guest[]} guests */
export function findGuests(query, guests) {
  const q = query.trim();
  if (q.length < 2) return [];
  const upper = q.toUpperCase().replace(/\s+/g, "");
  // "BIC", "BIC-P" and "P0" are all the start of a code: the prefix is optional, with or without its dash.
  const code = `BIC-${upper.replace(/^BIC-?/, "")}`;
  const digits = q.replace(/\D/g, "");
  const lower = q.toLowerCase();
  return guests.filter(
    (g) =>
      g.id.startsWith(code) ||
      g.name.toLowerCase().includes(lower) ||
      (digits.length >= 4 && g.phone.replace(/\D/g, "").endsWith(digits)),
  );
}

/**
 * What door mode says after asking CHIP about a pass. @param {string} outcome  From POST …/door/check.
 */
export function checkText(outcome) {
  if (outcome === "paid") return "CHIP says it's paid. It's on the guest list now.";
  if (outcome === "not_paid")
    return "CHIP has no payment for it yet. Ask them to finish paying, or check again in a minute.";
  if (outcome === "refunding")
    return "It was paid, but the pass is cancelled, so the money is being refunded. Don't hand over.";
  if (outcome === "cancelled")
    return "This checkout was cancelled before it was paid. Don't hand over. If they changed their order, search their name for the newer pass.";
  if (outcome === "unreachable") return "CHIP didn't answer. Try again in a minute.";
  if (outcome === "offline") return "No signal. Checking a payment needs the internet.";
  return "That code isn't a pass for this pop-up.";
}

/**
 * What Enter in the search box opens: the one pass that matches, or a code to look up when the text is one. A name
 * with several matches opens nothing; the list below the box shows them.
 * @param {string} query @param {Guest[]} guests @returns {Selection | null}
 */
export function onEnter(query, guests) {
  const code = codeOf(query);
  if (code && guests.some((g) => g.id === code)) return { kind: "guest", id: code };
  const hits = findGuests(query, guests);
  if (hits.length === 1) return { kind: "guest", id: hits[0].id };
  if (hits.length === 0 && code) return { kind: "missing", code };
  return null;
}

// ---- Hand-over hours ----

/**
 * Whether passes can be handed over and walk-ins counted at `now`, with the words for when they can't. The server
 * refuses the same taps, so a tap outside the hours never looks recorded.
 * @param {DoorPopup} p @param {number} now @returns {{ open: boolean, message: string }}
 */
export function doorHours(p, now) {
  const opens = Date.parse(p.doorOpensAt);
  const closes = Date.parse(p.doorClosesAt);
  if (now < opens) {
    const sameDay = day.format(new Date(now)) === day.format(new Date(opens));
    return {
      open: false,
      message: `Hand-overs open ${sameDay ? "" : `${day.format(new Date(opens))} `}at ${timeOf(p.doorOpensAt)}.`,
    };
  }
  if (now > closes) return { open: false, message: `Hand-overs closed at ${timeOf(p.doorClosesAt)}.` };
  return { open: true, message: "" };
}

/** Whether a guest list's hand-overs are over, so nothing needs it saved. @param {Snapshot} snap @param {number} now */
export const doorIsDone = (snap, now) => now > Date.parse(snap.popup.doorClosesAt);

// ---- Markup ----

/**
 * A pass's slices as they go over the table: each swap takes one slice of a damaged flavour off and puts one of
 * another on.
 * @param {Guest["lines"]} lines @param {{ from: string, to: string }[]} swaps @param {DoorPopup["flavours"]} flavours
 */
export function linesList(lines, swaps, flavours) {
  const mix = lines.map((l) => ({ ...l, swapped: false }));
  for (const swap of swaps) {
    const from = mix.find((l) => l.slug === swap.from && l.qty > 0);
    if (!from) continue;
    from.qty -= 1;
    const to = mix.find((l) => l.slug === swap.to);
    if (to) to.qty += 1;
    else
      mix.push({
        slug: swap.to,
        name: flavours.find((f) => f.slug === swap.to)?.name ?? swap.to,
        qty: 1,
        swapped: true,
      });
  }
  return mix
    .filter((l) => l.qty > 0)
    .map((l) => `<li><b>${l.qty}</b> ${esc(l.name)}${l.swapped ? ' <span class="muted">(swap)</span>' : ""}</li>`)
    .join("");
}

/** What went over the table in place of damaged slices, by flavour. @param {string[]} slugs @param {DoorPopup["flavours"]} flavours */
const swappedText = (slugs, flavours) =>
  flavours
    .map((f) => ({ name: f.name, qty: slugs.filter((s) => s === f.slug).length }))
    .filter((f) => f.qty)
    .map((f) => `${f.qty} ${esc(f.name)}`)
    .join(", ");

/** @param {Guest} g @param {boolean} handedHere */
function statusLine(g, handedHere) {
  if (g.status === "collected" && handedHere && g.handovers <= 1)
    return `<p class="door-state door-state--go"><strong>Handed over${g.collectedAt ? ` at ${timeOf(g.collectedAt)}` : ""}.</strong></p>`;
  if (g.status === "collected")
    return `<p class="door-state door-state--done"><strong>Already collected${g.collectedAt ? ` at ${timeOf(g.collectedAt)}` : ""}.</strong>${g.handovers > 1 ? " Handed over twice. Check the second hand-over." : ""}</p>`;
  if (g.status === "unpaid")
    return `<p class="door-state door-state--stop"><strong>Not paid.</strong> This checkout is still open. Don't hand over.</p>`;
  if (g.status === "cancelled")
    return `<p class="door-state door-state--stop"><strong>Cancelled.</strong> Don't hand over.</p>`;
  return `<p class="door-state door-state--go"><strong>Paid.</strong> Hand over ${slices(g.slices)}.</p>`;
}

/**
 * The opened pass. "Undo hand-over" sits at the foot of the panel, well away from where "Hand over" was, so a
 * double tap on one can't land on the other. A pass that isn't paid here, or a code not on the list, offers to ask
 * CHIP, because a payment can land before its confirmation does; `checking` is what that check has said so far.
 * @param {{ selection: Selection, view: View, popup: DoorPopup, now: number, handedHere: boolean, checking?: string }} s
 * @returns {{ status: string, html: string } | null}
 */
export function guestPanel({ selection, view: v, popup, now, handedHere, checking = "" }) {
  const id = selection.kind === "missing" ? selection.code : selection.id;
  const check = `${checking ? `<p class="door-check" role="status">${esc(checking)}</p>` : ""}
  <button class="btn" type="button" data-check="${esc(id)}">Check payment with CHIP</button>`;
  if (selection.kind === "missing")
    return {
      status: "missing",
      html: `<div class="door-guest__head"><div><p class="door-code-text">${esc(selection.code)}</p><h2 tabindex="-1">Not on the guest list</h2></div>
    <button class="btn small" type="button" data-close>Close pass</button></div>
  <p>It may be for another pop-up, or bought in the last few minutes. It opens here by itself once it arrives.</p>
  <button class="btn primary" type="button" data-sync>Sync now</button>
  ${check}`,
    };
  const g = v.guests.find((x) => x.id === selection.id);
  if (!g) return null;
  const hours = doorHours(popup, now);
  const swaps = g.lines
    .map(
      (l) => `<label class="field"><span>Swap one ${esc(l.name)} for</span>
      <select data-swap="${esc(l.slug)}"><option value="">No swap</option>${popup.flavours
        .filter((f) => f.slug !== l.slug)
        .map((f) => {
          const left = v.stock.find((s) => s.slug === f.slug)?.left ?? 0;
          return `<option value="${esc(f.slug)}" ${left > 0 ? "" : "disabled"}>${esc(f.name)} (${left} free)</option>`;
        })
        .join("")}</select></label>`,
    )
    .join("");
  const handover =
    g.status !== "paid"
      ? ""
      : `${hours.open ? "" : `<p class="door-hours">${esc(hours.message)}</p>`}
  <button class="btn primary big" type="button" data-redeem ${hours.open ? "" : "disabled"}>Hand over ${slices(g.slices)}</button>
  ${popup.flavours.length > 1 ? `<details class="door-swap"><summary>A slice is damaged? Swap it</summary>${swaps}</details>` : ""}`;
  return {
    // Handed over just now on this phone is good news, so it isn't drawn in the warning colour of "already collected".
    status: g.status === "collected" && handedHere && g.handovers <= 1 ? "handed" : g.status,
    html: `<div class="door-guest__head"><div><p class="door-code-text">${esc(g.id)}</p><h2 tabindex="-1">${esc(g.name)}</h2>
    <p class="muted spaced"><span>${esc(g.phone)}</span>${g.window ? `<span>${esc(g.window)}</span>` : ""}</p></div>
    <button class="btn small" type="button" data-close>Close pass</button></div>
  ${statusLine(g, handedHere)}
  <ul class="door-lines">${linesList(g.lines, [], popup.flavours)}</ul>
  ${g.status === "collected" && g.swappedIn?.length ? `<p class="door-swapped">Swapped in for damaged slices: ${swappedText(g.swappedIn, popup.flavours)}.</p>` : ""}
  ${handover}
  ${g.status === "unpaid" ? check : ""}
  <p class="muted small">Whoever shows the pass collects it. A friend collecting is fine.</p>
  ${g.status === "collected" ? `<div class="door-guest__foot"><button class="btn small quiet" type="button" data-undo>Undo hand-over</button></div>` : ""}`,
  };
}

/** How a pass stands, in a word, with the pill's colour. @type {Record<string, [string, string]>} */
const STANDING = {
  paid: ["Paid", "ready"],
  collected: ["Collected", "go"],
  unpaid: ["Not paid", "stop"],
  cancelled: ["Cancelled", "stop"],
};

/** @param {string} status */
function standingPill(status) {
  const [word, tone] = STANDING[status] ?? [status, ""];
  return `<span class="pill ${tone}">${esc(word)}</span>`;
}

/** Passes the search shows at once: what fits above the keyboard. */
const RESULTS = 8;

/** The search results under the box. @param {string} query @param {View} v */
export function resultsList(query, v) {
  const typed = query.trim().length;
  if (!typed) return "";
  if (typed === 1) return `<li class="muted">Type one more letter or number.</li>`;
  const hits = findGuests(query, v.guests);
  const more = hits.length - RESULTS;
  return hits.length
    ? hits
        .slice(0, RESULTS)
        .map(
          (g) =>
            `<li><button type="button" data-guest="${esc(g.id)}"><b>${esc(g.name)}</b> <span class="muted spaced"><span>${esc(g.id)}</span> <span>${slices(g.slices)}</span></span> ${standingPill(g.status)}</button></li>`,
        )
        .join("") + (more > 0 ? `<li class="muted">${more} more. Type more of the name or code.</li>` : "")
    : `<li class="muted">No pass matches. Check the spelling, or try the last four digits of their phone.</li>`;
}

/** How long the bar offers to take back a walk-in, right where it was tapped. The tally can undo it later. */
const JUST_SOLD_MS = 2 * 60_000;

/**
 * The walk-in buttons, one per flavour, in a bar that stays on screen, with this phone's last walk-in just above them
 * for a moment.
 * @param {View} v @param {DoorPopup} popup @param {number} now @param {{ slug: string, at?: string }[]} [myWalkins]
 */
export function walkinBar(v, popup, now, myWalkins = []) {
  const hours = doorHours(popup, now);
  if (!v.stock.length) return "";
  const last = myWalkins.at(-1);
  const sold = last?.at && now - Date.parse(last.at) < JUST_SOLD_MS && popup.flavours.find((f) => f.slug === last.slug);
  return `${hours.open ? "" : `<p class="door-hours">${esc(hours.message)}</p>`}${
    sold
      ? `<p class="door-sold"><span>${esc(sold.name)} sold.</span> <button class="btn small quiet" type="button" data-unwalkin="${esc(sold.slug)}">Undo<span class="sr-only"> the last ${esc(sold.name)} walk-in</span></button></p>`
      : ""
  }<div class="door-walkins__row">${v.stock
    .map(
      (s) =>
        `<button class="btn" type="button" data-walkin="${esc(s.slug)}" ${s.left > 0 && hours.open ? "" : "disabled"}><span>+1 ${esc(s.name)}<span class="sr-only"> walk-in slice, </span></span><small>${s.left === 0 ? "None free" : `${s.left} free`}</small></button>`,
    )
    .join("")}</div>`;
}

/**
 * Collected so far, and per flavour what is on passes, sold and free, with an undo for this phone's last walk-in.
 * @param {View} v @param {{ slug: string }[]} myWalkins
 */
export function tally(v, myWalkins) {
  const preorders = v.guests.filter((g) => g.status === "paid" || g.status === "collected");
  const collected = preorders.filter((g) => g.status === "collected");
  const out = collected.reduce((n, g) => n + g.slices, 0);
  const all = preorders.reduce((n, g) => n + g.slices, 0);
  /** Slices of a flavour on passes paid for; the rest of what is held is in checkouts still being paid. @param {Stock} s */
  const onPasses = (s) => {
    const paid = preorders.reduce((n, g) => n + g.lines.reduce((m, l) => m + (l.slug === s.slug ? l.qty : 0), 0), 0);
    const held = Math.max(0, s.held - paid);
    return `${paid} paid${held ? `, ${held} held` : ""}`;
  };
  return `<p class="door-progress"><b>${collected.length}</b> of ${preorders.length} passes collected (${out} of ${all} slices).</p>
  <ul class="door-stock">${v.stock
    .map(
      (s) => `<li>
      <div><strong>${esc(s.name)}</strong><span class="muted small">${onPasses(s)}, ${s.walkins} walk-in${s.replacements ? `, ${s.replacements} swapped` : ""}</span></div>
      <span class="door-left ${s.left === 0 ? "is-out" : ""}">${s.left === 0 ? "None free" : `${s.left} free`}</span>
      <button class="btn small" type="button" data-unwalkin="${esc(s.slug)}" ${myWalkins.some((w) => w.slug === s.slug) ? "" : "disabled"}>Undo last walk-in<span class="sr-only"> of ${esc(s.name)}</span></button>
    </li>`,
    )
    .join("")}</ul>`;
}

/** @param {string[]} issues */
export const issuesList = (issues) =>
  `<h2>Check these</h2><ul>${issues.map((i) => `<li>${esc(i)}</li>`).join("")}</ul><button class="btn small" type="button" data-clear-issues>Clear warnings</button>`;
