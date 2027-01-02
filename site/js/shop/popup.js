// @ts-check
// The pop-up page: choose slices within the per-person limit, pick a collection time, then pay through
// POST /api/popup-orders. The counts refresh from /api/popups/:id while the page is open, and the page reloads when
// the phase changes, so what the buyer has chosen and typed is kept for this tab and put back. Before a visitor can
// choose slices there is no form, and the page only waits for the waitlist or the pop-up to move on.

import { openSheet } from "../app/ui.js";
import { botCheck, newBotCheck } from "./bot-check.js";
import { browserStorage } from "./box.js";
import { detailsError, loadPaying, loadPreorder, savePaying, savePreorder, sessionStore } from "./details.js";
import { detailsForm, goTo, pointerIntent } from "./details-form.js";
import { countsFor, forList } from "./popup-counts.js";

const $ = (/** @type {string} */ id) => document.getElementById(id);
const form = /** @type {HTMLFormElement | null} */ ($("pop-form"));

/** @typedef {import("./popup-counts.js").Live} Live */

const REFRESH_MS = 20_000;
/** The page and its counts are shared copies up to this old (KEPT in worker/popups/public.js), so wait for a new one. */
const KEPT_MS = 3_000;
const reload = () => setTimeout(() => location.reload(), KEPT_MS);
/** @param {string} popupId @returns {Promise<Live | null>} */
const loadLive = async (popupId) => {
  try {
    const response = await fetch(`/api/popups/${popupId}`, { headers: { accept: "application/json" } });
    if (!response.ok) return null;
    const live = await response.json();
    return document.querySelector(".pop[data-for-list]") ? forList(live) : live;
  } catch {
    return null;
  }
};
/** Run it now and then while the page is in view, and as it comes back into view. @param {() => void} refresh */
const whileShown = (refresh) => {
  setInterval(() => !document.hidden && refresh(), REFRESH_MS);
  document.addEventListener("visibilitychange", () => !document.hidden && refresh());
};

// The date and the place open a sheet, the calendars to add it to or the map, and so does each slice, with what's in it.
// A sheet's map and photos load only then.
for (const link of /** @type {NodeListOf<HTMLAnchorElement>} */ (document.querySelectorAll("a[data-sheet]"))) {
  link.setAttribute("aria-haspopup", "dialog");
  link.addEventListener("click", (event) => {
    const template = $(link.dataset.sheet ?? "");
    // A click that asks for a new tab or window keeps the link's own address.
    if (!(template instanceof HTMLTemplateElement) || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    openSheet({ title: template.dataset.title ?? "", body: template.innerHTML });
  });
}

/**
 * Who is signed in on this browser: their details, and the current waitlist when they are on it. The page is one shared
 * copy for everyone, so it asks once it is open.
 * @returns {Promise<{ name: string, email: string, phone: string, waitlist: string | null } | null>}
 */
const askMember = async () => {
  try {
    const response = await fetch("/account/me", { headers: { accept: "application/json" } });
    return response.ok ? (await response.json()).member : null;
  } catch {
    return null;
  }
};
/** @type {ReturnType<typeof askMember> | undefined} */
let asked;
/** Asked once a page. */
const loadMember = () => {
  asked ??= askMember();
  return asked;
};

/** The waitlist joined on this device, as site/js/shop/waitlist.js keeps it, or "". */
const joinedHere = () => {
  try {
    return String(JSON.parse(browserStorage()?.getItem("bic.waitlist.joined") ?? "null")?.id ?? "");
  } catch {
    return "";
  }
};

// Someone on the waitlist already isn't asked to join it: the bar takes them to their place instead.
const bar = /** @type {HTMLElement | null} */ (document.querySelector("[data-waitlist-id]"));
if (bar) {
  const id = bar.dataset.waitlistId;
  const onList = () => {
    const link = /** @type {HTMLAnchorElement} */ (bar.querySelector("a"));
    link.href = "/account";
    link.textContent = "My account";
    const words = /** @type {HTMLElement} */ (bar.querySelector(".bar__amount"));
    words.replaceChildren(
      Object.assign(document.createElement("strong"), { textContent: "You’re on the list" }),
      Object.assign(document.createElement("span"), { textContent: "invitations are sent by email" }),
    );
    bar.classList.add("join-bar--joined");
  };
  if (joinedHere() === id) onList();
  else loadMember().then((member) => member?.waitlist === id && onList());
}

const article = /** @type {HTMLElement | null} */ (document.querySelector(".pop"));
if (article && !form && article.querySelector(".pop-soon"))
  whileShown(async () => {
    const live = await loadLive(article.dataset.popup ?? "");
    if (live && (live.phase !== article.dataset.phase || (live.waitlist?.phase ?? "") !== article.dataset.waitlist))
      reload();
  });

if (form) {
  const popupId = form.dataset.popup ?? "";
  const price = Number(form.dataset.price);
  const max = Number(form.dataset.max);
  const pay = /** @type {HTMLButtonElement} */ ($("pop-pay"));
  const error = /** @type {HTMLElement} */ ($("pop-error"));
  const rows = /** @type {HTMLElement[]} */ (Array.from(form.querySelectorAll(".pop-flavour")));
  /** @type {Map<string, number>} */
  const qty = new Map(rows.map((r) => [r.dataset.slug ?? "", 0]));
  /** @type {Map<string, number>} */
  const left = new Map(
    rows.map((r) => [
      r.dataset.slug ?? "",
      Number.parseInt(r.querySelector("[data-left]")?.textContent ?? "", 10) || 0,
    ]),
  );
  let selling = !(/** @type {HTMLElement} */ (pay.closest(".pay-bar")).hidden);
  let submitting = false;
  /** Which slices are this buyer's to choose from. */
  let share = /** @type {import("./popup-counts.js").Share} */ (form.dataset.share ?? "left");
  /** Flavours with slices left, but none of theirs. @type {Set<string>} */
  const kept = new Set(rows.filter((r) => r.querySelector("[data-kept]")).map((r) => r.dataset.slug ?? ""));
  let saidKept = false;
  const rm = (/** @type {number} */ sen) => `RM${(sen / 100).toFixed(sen % 100 ? 2 : 0)}`;
  const total = () => [...qty.values()].reduce((a, b) => a + b, 0);
  const windowsGroup = $("pop-windows");
  const timesFull = $("pop-full");
  const chosenWindow = () =>
    /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="windowId"]:checked'))?.value ?? "";

  const LABELS = { name: "Enter a name for the pass", email: "Enter your email", phone: "Enter your phone number" };

  /**
   * What still stands between the customer and paying, in page order.
   * @returns {(import("./details-form.js").Next & { label: string }) | null}
   */
  const missing = () => {
    if (timesFull && !timesFull.hidden)
      return { label: "Collection times are full", error: timesFull.textContent ?? "", focus: () => null };
    if (total() === 0)
      return {
        label: "Select a slice",
        error: "Select a slice.",
        focus: () =>
          form.querySelector('.pop-flavour [data-step="1"]:not([aria-disabled="true"]), .pop-flavour input:enabled'),
      };
    if (windowsGroup && !chosenWindow())
      return {
        label: "Select a collection time",
        error: "Select a collection time.",
        focus: () => windowsGroup.querySelector("input:not(:disabled)"),
      };
    const problem = details.firstProblem();
    if (problem) return { ...problem, label: LABELS[problem.input] };
    if (early.state === "checking")
      return { label: "Checking early access…", error: "Checking early access…", focus: () => null };
    if (early.state === "no")
      return {
        label: "No early access",
        error: early.message,
        input: "email",
        focus: () => details.field("email"),
      };
    return null;
  };

  /**
   * The waitlist invitation or priority-list link this page was opened from: its details fill the form until this tab
   * has typed its own, and its link's values, sent at checkout, are what use the invitation or the place.
   */
  const invitee = (() => {
    try {
      const v = JSON.parse(form.dataset.invitee ?? "null");
      return v && typeof v === "object"
        ? {
            name: String(v.name ?? ""),
            email: String(v.email ?? ""),
            phone: String(v.phone ?? ""),
            link: v.link ?? null,
          }
        : null;
    } catch {
      return null;
    }
  })();
  /** What shows the shop who is buying: their invitation, and their own earlier checkout for this pop-up. */
  const proof = () => ({ invite: invitee?.link ?? null, replaces: loadPaying(local, popupId) });

  /**
   * In the early window, whether the email and phone typed have early access, asked as soon as both look right, so
   * someone without it learns before Pay. `key` is the email and phone it was asked for.
   * @type {{ key: string, state: "" | "checking" | "yes" | "no", message: string }}
   */
  const early = { key: "", state: "", message: "" };
  const isEarly = article?.dataset.phase === "early";
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let earlyTimer;
  const checkEarly = () => {
    if (!isEarly) return;
    const { email, phone } = details.values();
    const key = detailsError("email", email) || detailsError("phone", phone) ? "" : `${email.toLowerCase()} ${phone}`;
    if (key === early.key) return;
    if (early.state === "no") details.flag("email", "");
    Object.assign(early, { key, state: key ? "checking" : "", message: "" });
    clearTimeout(earlyTimer);
    if (!key) return;
    earlyTimer = setTimeout(async () => {
      try {
        const response = await fetch("/api/popup-early", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ popupId, email, phone, ...proof() }),
        });
        const data = /** @type {{ early?: boolean, share?: typeof share, message?: string }} */ (await response.json());
        if (early.key !== key) return;
        // An answer that isn't a clear no lets checkout decide, as it always has.
        Object.assign(
          early,
          response.ok && data.early === false
            ? { state: "no", message: data.message ?? "" }
            : { state: "yes", message: "" },
        );
        // Which slices are open to them depends on how they got in, so the counts may change.
        if (response.ok && data.early && data.share && share !== data.share) {
          share = data.share;
          refresh();
        }
      } catch {
        if (early.key === key) early.state = "yes";
      }
      // The error under Email is this check's own, so it goes when the answer changes.
      details.flag("email", early.state === "no" ? early.message : "");
      render();
    }, 500);
  };

  const render = () => {
    const n = total();
    for (const row of rows) {
      const slug = row.dataset.slug ?? "";
      const q = qty.get(slug) ?? 0;
      const l = left.get(slug) ?? 0;
      /** @type {HTMLElement} */ (row.querySelector("[data-left]")).textContent =
        l > 0 ? `${l} left` : kept.has(slug) ? (share === "forAll" ? "All gone" : "Currently unavailable") : "Sold out";
      row.classList.toggle("is-chosen", q > 0);
      row.classList.toggle("is-out", l === 0);
      const pick = /** @type {HTMLInputElement | null} */ (row.querySelector('input[name="slice"]'));
      if (pick) {
        pick.checked = q > 0;
        pick.disabled = !selling || l === 0;
        continue;
      }
      const [minus, plus] = /** @type {HTMLButtonElement[]} */ (Array.from(row.querySelectorAll("[data-step]")));
      // Once pre-orders have closed, a row has nothing to press.
      if (!minus) continue;
      /** @type {HTMLElement} */ (row.querySelector("[data-qty]")).textContent = String(q);
      // aria-disabled, not disabled: a press to the limit, or a refresh that sells out, must not throw away the focus.
      minus.setAttribute("aria-disabled", String(!selling || q === 0));
      plus.setAttribute("aria-disabled", String(!selling || q >= l || n >= max));
    }
    const limit = $("pop-limit");
    limit?.classList.toggle("is-reached", n >= max);
    const next = missing();
    pay.disabled = submitting;
    pay.textContent = submitting ? "Redirecting to payment…" : (next?.label ?? `Pay ${rm(n * price)}`);
    /** @type {HTMLElement} */ ($("pop-amount")).hidden = n === 0;
    /** @type {HTMLElement} */ ($("pop-count")).textContent = `${n} slice${n === 1 ? "" : "s"}`;
    /** @type {HTMLElement} */ ($("pop-total")).textContent = rm(n * price);
  };

  // A change made without typing, such as taking the suggested email, is kept and checked for early access too.
  const details = detailsForm(form, {
    missing,
    onChange: () => {
      keep();
      checkEarly();
      render();
    },
  });
  const session = sessionStore();
  const local = browserStorage();

  /** Keep the choice for this tab, so a reload for a new phase doesn't lose it. */
  const keep = () =>
    savePreorder(session, {
      popupId,
      lines: [...qty].filter(([, q]) => q > 0).map(([slug, q]) => ({ slug, qty: q })),
      windowId: chosenWindow(),
      ...details.values(),
    });

  /** Put back the slices and time chosen in this tab, within what's left now and the limit. */
  const restoreChoice = () => {
    const draft = loadPreorder(session, popupId);
    if (!draft) return;
    for (const slug of qty.keys()) qty.set(slug, 0);
    for (const line of draft.lines) {
      if (!qty.has(line.slug)) continue;
      qty.set(line.slug, Math.max(0, Math.min(line.qty, left.get(line.slug) ?? 0, max - total())));
    }
    const slot = /** @type {HTMLInputElement | null} */ (
      form.querySelector(`input[name="windowId"][value="${CSS.escape(draft.windowId)}"]`)
    );
    if (slot && !slot.disabled) slot.checked = true;
  };

  /** Put back what was chosen and typed in this tab. Returns whether it had their details. */
  const restore = () => {
    const draft = loadPreorder(session, popupId);
    const typed = draft && (draft.name || draft.email || draft.phone);
    details.restore(typed ? draft : (invitee ?? draft ?? undefined));
    restoreChoice();
    return Boolean(typed);
  };

  /**
   * This browser's own checkout for this pop-up, while it waits to be paid: they pressed Back on the payment page, or
   * closed it and came back.
   * @typedef {import("./popup-counts.js").Held & { stage: string, until: string, link: string }} Mine
   * @type {Mine | null}
   */
  let mine = null;
  /** Ask where it stands now. One that no longer waits is forgotten, with its choice of slices once it's paid for. @returns {Promise<Mine | null>} */
  const loadMine = async () => {
    const paying = loadPaying(local, popupId);
    if (!paying) return null;
    const link = `/pass/${paying.id}?k=${encodeURIComponent(paying.key)}`;
    try {
      const response = await fetch(link, { headers: { accept: "application/json" } });
      if (!response.ok && response.status !== 404) return mine;
      const found = response.ok ? /** @type {Omit<Mine, "link">} */ (await response.json()) : null;
      if (found?.stage === "pay") return { ...found, link };
      savePaying(local, popupId, null);
      if (found && ["ready", "collected"].includes(found.stage)) {
        savePreorder(session, null);
        for (const slug of qty.keys()) qty.set(slug, 0);
      }
      return null;
    } catch {
      return mine;
    }
  };
  /** Say it's waiting, with the way back to paying for it. */
  const showMine = () => {
    const box = $("pop-paying");
    const words = box?.querySelector("p");
    if (!box || !words) return;
    if (mine) {
      const one = mine.lines.reduce((n, l) => n + l.qty, 0) === 1;
      const text = `Your ${one ? "slice is" : "slices are"} held until ${mine.until}. ${selling ? "Complete payment, or change your selection below." : "Complete payment to receive your pass."}`;
      // Screen readers read this out when it changes, so not at every refresh.
      if (words.textContent !== text) words.textContent = text;
      /** @type {HTMLAnchorElement} */ (box.querySelector("a")).href = mine.link;
    }
    box.hidden = !mine;
  };

  /** Signed in, their account's details go in, except over anything typed meanwhile. */
  const fillFromAccount = async () => {
    const before = details.values();
    const member = await loadMember();
    if (!member || JSON.stringify(details.values()) !== JSON.stringify(before)) return;
    details.restore(undefined, {
      name: member.name || before.name,
      email: member.email,
      phone: member.phone || before.phone,
    });
    const change = Object.assign(document.createElement("a"), {
      className: "link-btn",
      href: "/account/details",
      textContent: "Edit details",
    });
    $("saved")?.replaceChildren("Using your account details. ", change);
    checkEarly();
    render();
  };
  if (selling && !restore() && !invitee) fillFromAccount();
  else if (selling) loadMember();
  checkEarly();

  form.addEventListener("click", (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest("[data-step]");
    if (!(button instanceof HTMLButtonElement) || button.getAttribute("aria-disabled") === "true") return;
    const slug = /** @type {HTMLElement} */ (button.closest(".pop-flavour")).dataset.slug ?? "";
    const next = (qty.get(slug) ?? 0) + Number(button.dataset.step);
    qty.set(slug, Math.max(0, Math.min(next, left.get(slug) ?? 0, max - total() + (qty.get(slug) ?? 0))));
    error.hidden = true;
    keep();
    render();
    // The count and total sit in the pay bar, away from the stepper, so a screen reader hears them here.
    const n = total();
    /** @type {HTMLElement} */ ($("pop-status")).textContent =
      `${n} slice${n === 1 ? "" : "s"}, ${rm(n * price)}${n >= max ? `. Limit of ${max} reached.` : ""}`;
  });
  form.addEventListener("input", (event) => {
    const target = /** @type {HTMLInputElement} */ (event.target);
    if (target.name === "slice") for (const slug of qty.keys()) qty.set(slug, slug === target.value ? 1 : 0);
    error.hidden = true;
    keep();
    checkEarly();
    render();
  });
  const byPointer = pointerIntent(form);
  form.addEventListener("change", (event) => {
    // Choosing a time with a tap leads straight on to the details, if they still need filling in.
    const target = /** @type {HTMLInputElement} */ (event.target);
    keep();
    render();
    const next = missing();
    if (target.name === "windowId" && byPointer() && next?.input && !details.field(next.input).value)
      goTo(next.focus());
  });

  /** @param {Live} live @param {Mine | null} checkout  Their own, as loadMine found it. */
  const apply = (live, checkout) => {
    const back = checkout !== null && mine === null;
    selling = live.selling;
    mine = checkout;
    showMine();
    const counts = countsFor(live, { share, mine });
    kept.clear();
    for (const f of counts.flavours) {
      if (f.kept) kept.add(f.slug);
      left.set(f.slug, f.left);
      if ((qty.get(f.slug) ?? 0) > f.left) qty.set(f.slug, f.left);
    }
    if (kept.size && [...left.values()].every((n) => n === 0) && live.phase === "early" && !saidKept) {
      saidKept = true;
      fail(
        // By invitation only, they never open to everyone.
        share === "forAll"
          ? "Every slice we opened to the waitlist has been taken. If someone doesn’t finish paying, their slice comes back."
          : `Remaining slices are reserved for the priority list.${form.dataset.opens ? ` Unsold slices open to everyone ${form.dataset.opens}.` : ""}`,
      );
    }
    for (const w of counts.windows) {
      const input = /** @type {HTMLInputElement | null} */ (
        form.querySelector(`input[name="windowId"][value="${w.id}"]`)
      );
      const label = form.querySelector(`[data-window="${w.id}"]`);
      if (input) {
        input.disabled = w.left === 0 && !input.checked;
      }
      if (label) label.textContent = w.left === 0 ? "Full" : `${w.left} left`;
    }
    if (timesFull) timesFull.hidden = !counts.timesFull;
    // The page was drawn with their own slices and time gone, so what they had chosen didn't all go back.
    if (back && selling) restoreChoice();
    const table = $("pop-table");
    const count = table?.querySelector("[data-at-table]");
    if (table && count) {
      count.textContent = String(live.atTable);
      table.hidden = live.atTable === 0;
    }
    if (article && article.dataset.phase !== live.phase) {
      // The page's notice and form are drawn for one phase; a new phase (sold out, closed) needs the server's version.
      if (!submitting) reload();
      return;
    }
    render();
  };

  const refresh = async () => {
    if (submitting) return;
    const [live, checkout] = await Promise.all([loadLive(popupId), loadMine()]);
    if (live && !submitting) apply(live, checkout);
  };
  whileShown(refresh);
  if (loadPaying(local, popupId)) refresh();

  /** The error sits beside Pay, which on a phone is pinned in view. @param {string} message */
  const fail = (message) => {
    error.textContent = message;
    error.hidden = false;
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    const next = missing();
    if (next) {
      if (next.input) return details.lead(next.input, next.error);
      fail(next.error);
      return goTo(next.focus());
    }
    submitting = true;
    error.hidden = true;
    render();
    try {
      const response = await fetch("/api/popup-orders", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          popupId,
          lines: [...qty].filter(([, q]) => q > 0).map(([slug, q]) => ({ slug, qty: q })),
          windowId: chosenWindow() || "any",
          ...details.values(),
          ...proof(),
          ...(await botCheck(form)),
        }),
      });
      const data = /** @type {{ url?: string, orderId?: string, orderKey?: string, error?: string }} */ (
        await response.json().catch(() => ({}))
      );
      if (response.ok && data.url) {
        // Signed in, their account fills the form in, so nothing of theirs stays on what may be a shared phone.
        if (!(await loadMember())) details.remember();
        // Their choice stays in this tab until it's paid for: Back from the payment page returns here.
        if (data.orderId && data.orderKey) savePaying(local, popupId, { id: data.orderId, key: data.orderKey });
        location.href = data.url;
        return;
      }
      submitting = false;
      newBotCheck();
      fail(data.error ?? "Something went wrong. Try again.");
      if (response.status === 409) setTimeout(refresh, KEPT_MS);
    } catch {
      submitting = false;
      newBotCheck();
      fail("Connection failed. Check your connection and try again.");
    }
    render();
    // The button was disabled while the order was sent, which drops focus; give it back beside the error.
    pay.focus();
  });

  // Back from the payment page, a page restored from the back/forward cache must not stay on "Taking you to payment".
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    submitting = false;
    newBotCheck();
    render();
    refresh();
  });

  render();
}
