// @ts-check
// Checkout: pick a collection day and slot, add details, then pay through POST /api/orders. The days arrive inlined
// in the page; /api/days is asked again only to retry, recheck or refresh after a conflict.

import { orderLink, saveOrder, summarise } from "../app/orders.js";
import { icon } from "../icons.js";
import { botCheck, newBotCheck } from "./bot-check.js";
import { boxTotals, browserStorage, markPlaced, placedOrder, rm, toCartLines } from "./box.js";
import { addMonths, daysFor, longDate, monthGrid, monthLabel, monthsOf } from "./calendar.js";
import { loadDraft, loadHold, loadPaying, saveDraft, savePaying, sessionStore } from "./details.js";
import { detailsForm, goTo, pointerIntent } from "./details-form.js";
import { pointsFor, pointsText, usablePoints, worthSen } from "./points.js";
import { currentBox, openBox, repriceBox } from "./shell.js";

/** @typedef {import("./calendar.js").Day} Day */
/** @typedef {import("./details-form.js").Next} Next */
/**
 * @typedef {object} Availability  GET /api/days
 * @property {boolean} ordersOpen
 * @property {number} leadDays
 * @property {{ id: string, label: string }[]} slots
 * @property {Day[]} days
 * @property {string} pickupArea
 * @property {number} plaquePriceSen
 */

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const form = /** @type {HTMLFormElement} */ ($("checkout-form"));
const pay = /** @type {HTMLButtonElement} */ ($("pay"));
const slotsGroup = /** @type {HTMLFieldSetElement} */ ($("slots-group"));
const noteFold = /** @type {HTMLDetailsElement} */ ($("note-fold"));
const note = /** @type {HTMLTextAreaElement} */ ($("note"));
const storage = browserStorage();
const session = sessionStore();
const smooth = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

/**
 * offline: the browser lost its connection, or the days came from the service worker's saved copy. Either way they
 * can't be paid against until a fresh copy arrives.
 * placed: the order this checkout last became, "" before Pay.
 * @type {{ api: Availability | null, month: string, date: string, slot: string, placed: string, submitting: boolean, offline: boolean }}
 */
const state = { api: null, month: "", date: "", slot: "", placed: "", submitting: false, offline: false };

/** @param {string} s */
const esc = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

const shortFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** "16 Jan" @param {string} date */
const shortDate = (date) => shortFormat.format(new Date(`${date}T00:00:00Z`));

/** @param {"loading" | "empty" | "paused" | "error" | "ready"} phase */
function show(phase) {
  for (const el of document.querySelectorAll("[data-show]")) {
    /** @type {HTMLElement} */ (el).hidden = /** @type {HTMLElement} */ (el).dataset.show !== phase;
  }
}

const cakes = () => boxTotals(currentBox()).cakes;
const dayMap = () => new Map((state.api?.days ?? []).map((d) => [d.date, d]));

/** @param {string} date */
function selectable(date) {
  const day = dayMap().get(date);
  return day?.status === "open" && day.remaining >= cakes();
}

const STATUS_TEXT = { open: "available", full: "full", closed: "closed", short: "not enough room for your box" };

/**
 * Replace a container's markup without losing the focus inside it, as a background recheck can redraw the calendar
 * mid-choice. Focus goes back to the same control, else the chosen one, else the first that can take it.
 * @param {HTMLElement} el @param {string} markup
 */
function redraw(el, markup) {
  const focused = el.contains(document.activeElement) ? document.activeElement : null;
  el.innerHTML = markup;
  if (!(focused instanceof HTMLElement)) return;
  const same =
    focused instanceof HTMLInputElement
      ? `input[name="${focused.name}"][value="${CSS.escape(focused.value)}"]`
      : focused.dataset.month && `[data-month="${focused.dataset.month}"]`;
  const again =
    (same && el.querySelector(`${same}:not(:disabled)`)) ??
    el.querySelector("input:checked:not(:disabled)") ??
    el.querySelector("input:not(:disabled)") ??
    el.querySelector("button:not(:disabled)");
  if (again instanceof HTMLElement) again.focus({ preventScroll: true });
}

function renderCalendar() {
  const api = /** @type {Availability} */ (state.api);
  const months = monthsOf(api.days);
  const index = months.indexOf(state.month);
  const weeks = monthGrid(state.month, dayMap(), cakes());
  const head = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<th scope="col">${d}</th>`);
  const rows = weeks.map(
    (week) =>
      `<tr>${week
        .map((cell) => {
          if (!cell) return "<td></td>";
          // One radio group for the month: a single Tab stop, and arrow keys that step over the days that can't be chosen.
          const attrs = `${cell.date === state.date ? " checked" : ""}${cell.status === "open" ? "" : " disabled"}`;
          return `<td><label class="day day--${cell.status}"><input type="radio" name="date" value="${cell.date}" aria-label="${longDate(cell.date)}, ${STATUS_TEXT[cell.status]}"${attrs}><span aria-hidden="true">${cell.day}</span></label></td>`;
        })
        .join("")}</tr>`,
  );
  redraw(
    $("cal"),
    `
  <div class="cal__head">
    <button class="icon-btn" type="button" data-month="-1" aria-label="Previous month" ${index <= 0 ? "disabled" : ""}>${icon("back")}</button>
    <h3 class="cal__month">${monthLabel(state.month)}</h3>
    <button class="icon-btn" type="button" data-month="1" aria-label="Next month" ${index >= months.length - 1 ? "disabled" : ""}>${icon("arrow")}</button>
  </div>
  <table class="cal__grid"><caption class="visually-hidden">Collection days in ${monthLabel(state.month)}</caption>
    <thead><tr>${head.join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`,
  );
}

function renderSlots() {
  const api = /** @type {Availability} */ (state.api);
  slotsGroup.disabled = !state.date;
  redraw(
    $("slots"),
    api.slots
      .map(
        (s) =>
          `<label class="pick"><input type="radio" name="slot" value="${esc(s.id)}" ${s.id === state.slot ? "checked" : ""}><span>${esc(s.label)}</span></label>`,
      )
      .join(""),
  );
}

/** The points rules and this person's balance, or null while points are off. @type {{ rules: import("./points.js").PointsRules, balance: number, birthday: import("./points.js").Birthday | null } | null} */
const points = JSON.parse(document.getElementById("points-data")?.textContent ?? "null");
/** Only there for someone signed in with points to use. */
const usePoints = /** @type {HTMLInputElement | null} */ (document.getElementById("use-points"));

/** What the box comes to, with the points they've ticked. */
function toPay() {
  const { subtotalSen } = boxTotals(currentBox());
  const usable = points && usePoints ? usablePoints({ balance: points.balance, subtotalSen }, points.rules) : 0;
  const spent = usePoints?.checked ? usable : 0;
  return { usable, spent, totalSen: subtotalSen - worthSen(spent) };
}

function renderPoints() {
  if (!points) return;
  const { usable, spent, totalSen } = toPay();
  if (usePoints) {
    usePoints.disabled = usable === 0;
    $("use-points-label").textContent = usable
      ? `Use ${pointsText(usable)} for ${rm(worthSen(usable))} off`
      : "Use my points";
    $("use-points-note").textContent =
      !usable && points.rules.minOrderSen > 0
        ? `Points can be used on orders from ${rm(points.rules.minOrderSen)}.`
        : `You have ${pointsText(points.balance)}, worth ${rm(worthSen(points.balance))}.`;
    $("points-off").hidden = spent === 0;
    $("points-off-amount").textContent = `−${rm(worthSen(spent))}`;
  }
  const order = { lines: currentBox(), paidSen: totalSen, date: state.date, birthday: points.birthday };
  const earn = pointsFor(order, points.rules);
  const plain = pointsFor(order, { ...points.rules, doubleDays: [], doubleCakes: [], doubleBirthday: false });
  $("points-earn").textContent = earn
    ? `You’ll earn ${pointsText(earn)}${earn > plain ? ", with double points," : ""} worth ${rm(worthSen(earn))} off a later cake.`
    : "";
}

/** The box at the top of a phone screen: a glance at what's being bought, and the way to change it. */
function renderStrip() {
  const lines = currentBox();
  const { cakes: count, subtotalSen } = boxTotals(lines);
  const what = lines.length === 1 ? `${lines[0].name}, ${lines[0].sizeLabel}` : `${count} cakes`;
  $("strip-thumbs").innerHTML = lines
    .slice(0, 3)
    .map((l) =>
      l.image ? `<img src="/assets/img/${esc(l.image)}_s.webp" width="64" height="64" alt="">` : "<span></span>",
    )
    .join("");
  $("strip-text").innerHTML =
    `<strong>${esc(what)}${lines.length === 1 && count > 1 ? ` × ${count}` : ""}</strong><span>${rm(subtotalSen)}</span>`;
  $("order-strip").setAttribute("aria-label", `Your order: ${what}, ${rm(subtotalSen)}. Edit your box`);
}

function renderSummary() {
  const lines = currentBox();
  const api = state.api;
  const total = rm(toPay().totalSen);
  renderPoints();
  $("summary-lines").innerHTML = lines
    .map(
      (l) => `<li>
    <span>${l.qty} × ${esc(l.name)} <span class="muted">${esc(l.sizeLabel)}</span>${l.message ? `<span class="summary__plaque">Plaque: “${esc(l.message)}”</span>` : ""}</span>
    <span>${rm(l.unitPriceSen * l.qty)}</span>
  </li>`,
    )
    .join("");
  const slot = api?.slots.find((s) => s.id === state.slot)?.label;
  $("summary-when").textContent = state.date ? `${longDate(state.date)}${slot ? `, ${slot}` : ""}` : "Choose a day";
  $("summary-where").textContent = api ? `${api.pickupArea}. We send the exact address once you’ve paid.` : "";
  $("summary-total").textContent = total;
  $("bar-total").textContent = total;
  $("bar-when").textContent = state.date ? `${shortDate(state.date)}${slot ? `, ${slot}` : ""}` : "Total";
  const next = missing();
  pay.textContent = state.submitting
    ? "Taking you to payment…"
    : state.offline
      ? navigator.onLine
        ? "Can’t reach the shop"
        : "You’re offline"
      : (next?.label ?? `Pay ${total}`);
  pay.disabled = state.submitting || state.offline;
  $("pay-offline").hidden = !state.offline;
}

const LABELS = { name: "Add your name", email: "Add your email", phone: "Add your phone number" };

/**
 * The next thing the customer has to do, in page order. `label` goes on the pay button; `error` is shown beside the
 * step or field once they press it anyway, or for an empty field, once they press it twice.
 * @returns {(Next & { label: string }) | null}
 */
function missing() {
  if (!state.date)
    return {
      label: "Choose a collection day",
      error: "Choose a collection day.",
      focus: () => $("cal").querySelector('input[name="date"]:not(:disabled)'),
    };
  if (!state.slot)
    return {
      label: "Choose a collection time",
      error: "Choose a collection time.",
      focus: () => $("slots").querySelector("input"),
    };
  const problem = details.firstProblem();
  return problem && { ...problem, label: LABELS[problem.input] };
}

const details = detailsForm(form, {
  missing,
  onChange: () => {
    keepDraft();
    renderSummary();
  },
});

function render() {
  if (!currentBox().length) return show("empty");
  if (!state.api) return;
  if (!state.api.ordersOpen) return show("paused");
  show("ready");
  if (state.date && !selectable(state.date)) state.date = "";
  if (state.slot && !state.api.slots.some((s) => s.id === state.slot)) state.slot = "";
  renderHint();
  renderCalendar();
  renderSlots();
  renderStrip();
  renderSummary();
}

/** @param {Availability} given @param {boolean} offline */
function setDays(given, offline) {
  const api = { ...given, days: daysFor(given.days, loadHold(storage, "cakes", new Date())) };
  state.api = api;
  state.offline = offline;
  const months = monthsOf(api.days);
  const wanted = state.date.slice(0, 7);
  const firstOpen = api.days.find((d) => d.status === "open" && d.remaining >= cakes())?.date.slice(0, 7);
  if (months.includes(wanted)) state.month = wanted;
  else if (!months.includes(state.month)) state.month = firstOpen ?? months[0] ?? new Date().toISOString().slice(0, 7);
}

/** @param {boolean} [wait]  Ask the service worker to wait for the network rather than time out to its copy. */
async function loadDays(wait = false) {
  const headers = { accept: "application/json", ...(wait ? { "x-bic-wait": "1" } : {}) };
  const response = await fetch("/api/days", { headers });
  if (!response.ok) throw new Error(`days ${response.status}`);
  setDays(/** @type {Availability} */ (await response.json()), response.headers.get("x-bic-stale") === "1");
}

/** The days the server put in the page, if they're there and readable. @returns {Availability | null} */
function inlineDays() {
  try {
    const api = JSON.parse($("days-data")?.textContent ?? "null");
    return api && Array.isArray(api.days) && Array.isArray(api.slots) ? api : null;
  } catch {
    return null;
  }
}

/** Whoever is signed in, from their account. @returns {import("./details.js").Details | null} */
function member() {
  const text = document.getElementById("member-data")?.textContent;
  return text ? JSON.parse(text) : null;
}

/** Say why every day is struck through when the box is bigger than any open day can take. */
function renderHint() {
  const api = /** @type {Availability} */ (state.api);
  const fits = api.days.some((d) => d.status === "open" && d.remaining >= cakes());
  const anyOpen = api.days.some((d) => d.status === "open");
  $("day-hint").innerHTML =
    fits || !anyOpen
      ? api.leadDays
        ? `Orders need ${api.leadDays} ${api.leadDays === 1 ? "day’s" : "days’"} notice.`
        : ""
      : `<strong>Your box has ${cakes()} cakes, more than we can bake for any open day.</strong> <button class="link-btn" type="button" data-edit-box>Edit your box</button> or <a href="/custom">send a custom request</a>.`;
}

/** Ask for the days again without leaving the form, so nothing being typed loses focus. */
async function recheck() {
  const button = /** @type {HTMLButtonElement} */ ($("recheck"));
  const focused = document.activeElement === button;
  button.disabled = true;
  await loadDays(true).catch(() => {});
  button.disabled = false;
  render();
  // The button was disabled while checking, which drops focus. Give it back, or move on to Pay once it's on again.
  if (focused) (state.offline ? button : pay).focus();
}

/* ---------- what the customer has typed, kept for this tab and remembered after an order ---------- */

function keepDraft() {
  saveDraft(session, {
    date: state.date,
    slot: state.slot,
    ...details.values(),
    note: note.value,
    placed: state.placed,
  });
}

/**
 * What was typed is kept through payment, for whoever comes back to change something. Once the order is paid (its page
 * empties the box), the next checkout starts afresh.
 */
function forgetIfPaid() {
  if (!loadDraft(session).placed || placedOrder(storage)) return;
  saveDraft(session, null);
  if (loadPaying(storage, "cakes")) savePaying(storage, "cakes", null);
  state.placed = "";
}

/** Put back the checkout as it was left in this tab, else the details from their account or the last order here. */
function restore() {
  forgetIfPaid();
  const draft = loadDraft(session);
  state.placed = draft.placed;
  state.date = draft.date;
  state.slot = draft.slot;
  details.restore(draft, member());
  note.value = draft.note;
  noteFold.open = Boolean(draft.note);
}

async function start() {
  if (!currentBox().length) return show("empty");
  const api = inlineDays();
  if (api) setDays(api, false);
  else {
    show("loading");
    try {
      await loadDays();
    } catch {
      return show("error");
    }
  }
  render();
}

/* ---------- moving through the steps ---------- */

$("cal").addEventListener("click", (event) => {
  const button = /** @type {HTMLElement} */ (event.target).closest("button[data-month]");
  if (!(button instanceof HTMLButtonElement) || button.disabled) return;
  state.month = addMonths(state.month, Number(button.dataset.month));
  renderCalendar();
  $("cal-status").textContent = monthLabel(state.month);
  // At the last month this button is now disabled, so focus goes to the other one rather than the page.
  /** @type {HTMLElement | null} */ (
    $("cal").querySelector(`[data-month="${button.dataset.month}"]:not(:disabled)`) ??
      $("cal").querySelector("[data-month]:not(:disabled)")
  )?.focus();
});

// Enter on a day chooses it, as Space does, instead of submitting the form and leaving for payment.
$("cal").addEventListener("keydown", (event) => {
  const day = event.target;
  if (event.key !== "Enter" || !(day instanceof HTMLInputElement) || day.name !== "date") return;
  event.preventDefault();
  if (!day.checked) day.click();
});

const byPointer = pointerIntent(form);
form.addEventListener("change", (event) => {
  const target = /** @type {HTMLInputElement} */ (event.target);
  if (target.name === "date") {
    state.date = target.value;
    $("day-error").textContent = "";
    renderSlots();
    // The times sit under the calendar, often below a phone's fold; show them without taking focus off the day.
    if (!state.slot) slotsGroup.scrollIntoView({ block: "nearest", behavior: smooth() });
  }
  if (target.name === "slot") {
    const first = !state.slot;
    state.slot = target.value;
    $("day-error").textContent = "";
    // Choosing a time for the first time leads straight on to the details, if they still need filling in.
    const next = missing();
    if (first && byPointer() && next?.input && !details.field(next.input).value) goTo(next.focus());
  }
  keepDraft();
  renderSummary();
});

form.addEventListener("input", () => {
  $("pay-error").textContent = "";
  keepDraft();
  renderSummary();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.submitting || state.offline) return;
  const next = missing();
  if (next) {
    if (next.input) return details.lead(next.input, next.error);
    $("day-error").textContent = next.error;
    return goTo(next.focus());
  }
  state.submitting = true;
  $("pay-error").textContent = "";
  renderSummary();
  try {
    const response = await fetch("/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        lines: toCartLines(currentBox()),
        subtotalSen: boxTotals(currentBox()).subtotalSen,
        pickupDate: state.date,
        pickupSlot: state.slot,
        ...details.values(),
        note: note.value.trim(),
        points: toPay().spent,
        replaces: loadPaying(storage, "cakes"),
        ...(await botCheck(form)),
      }),
    });
    const data =
      /** @type {{ url?: string, orderId?: string, orderUrl?: string, holdUntil?: string, error?: string, soon?: boolean, prices?: Parameters<typeof repriceBox>[0] }} */ (
        await response.json().catch(() => ({}))
      );
    if (response.ok && data.url) {
      if (!member()) details.remember();
      if (data.orderId) markPlaced(storage, data.orderId);
      state.placed = data.orderId ?? "";
      keepDraft();
      const key = data.orderUrl ? new URL(data.orderUrl, location.origin).searchParams.get("k") : null;
      const url = data.orderId && key ? orderLink(data.orderId, key) : null;
      const hold = data.holdUntil ? { date: state.date, cakes: cakes(), until: data.holdUntil } : undefined;
      if (data.orderId && key) savePaying(storage, "cakes", { id: data.orderId, key, hold });
      if (data.orderId && url)
        saveOrder(storage, {
          id: data.orderId,
          url,
          date: state.date,
          summary: summarise(currentBox()),
          status: "pending_payment",
        });
      location.href = data.url;
      return;
    }
    newBotCheck();
    if (data.soon) {
      // Not open for payment yet. What they typed is kept as after an order, so opening day is one tap from here.
      if (!member()) details.remember();
      state.submitting = false;
      renderSummary();
      /** @type {HTMLDialogElement} */ ($("soon")).showModal();
      $("soon-title").focus();
      return;
    }
    const message = data.error ?? "Something went wrong. Please try again.";
    $("pay-error").textContent = message;
    if (data.prices) repriceBox(data.prices);
    else if (response.status === 409) {
      await loadDays().catch(() => {});
      state.submitting = false;
      render();
      // The day or time they chose has gone. When it hasn't, the message is about something else and stays by Pay.
      const next = missing();
      if (next) {
        $("pay-error").textContent = "";
        $("day-error").textContent = message;
        $("step-day").scrollIntoView({ block: "start", behavior: smooth() });
        next.focus()?.focus({ preventScroll: true });
        return;
      }
    }
  } catch {
    newBotCheck();
    $("pay-error").textContent = "We couldn’t reach the shop. Check your connection and try again.";
  }
  state.submitting = false;
  renderSummary();
  // The button was disabled while the order was sent, which drops focus; give it back beside the error.
  pay.focus();
});

$("soon").addEventListener("close", () => pay.focus());
$("retry").addEventListener("click", start);
$("recheck").addEventListener("click", recheck);
window.addEventListener("offline", () => {
  state.offline = true;
  renderSummary();
});
window.addEventListener("online", () => state.offline && recheck());
// The service worker answered from its copy because the network was slow, and the real answer has now arrived.
navigator.serviceWorker?.addEventListener("message", (event) => {
  if (event.data?.type === "days-fresh" && state.offline) recheck();
});
$("edit-box").addEventListener("click", openBox);
$("order-strip").addEventListener("click", openBox);
// Editing the box can re-render whatever opened it, so give focus a place to land.
$("box").addEventListener("close", () => {
  if (document.activeElement === document.body) $("edit-box").focus();
});
$("day-hint").addEventListener("click", (event) => {
  if (/** @type {HTMLElement} */ (event.target).closest("[data-edit-box]")) openBox();
});
document.addEventListener("box:change", render);
// A page restored from the back/forward cache, say after the payment page, must not stay stuck on "Taking you to
// payment", and its days may have changed while it was away.
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  state.submitting = false;
  forgetIfPaid();
  render();
  loadDays()
    .then(render)
    .catch(() => {});
});

restore();
start();
