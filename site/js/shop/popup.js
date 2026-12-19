// @ts-check
// The pop-up page: choose slices within the per-person limit, pick a collection time, then pay through
// POST /api/popup-orders. The counts refresh from /api/popups/:id while the page is open, and the page reloads when
// the phase changes, so what the buyer has chosen and typed is kept for this tab and put back.

import { detailsError, loadPreorder, savePreorder, sessionStore } from "./details.js";
import { detailsForm, goTo, pointerIntent } from "./details-form.js";

const $ = (/** @type {string} */ id) => document.getElementById(id);
const form = /** @type {HTMLFormElement | null} */ ($("pop-form"));

/**
 * @typedef {object} Live  GET /api/popups/:id, the parts this page reads.
 * @property {string} phase
 * @property {boolean} selling
 * @property {{ slug: string, left: number, atTable: number }[]} flavours
 * @property {{ id: string, left: number }[]} windows
 * @property {number} atTable
 */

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
  const rm = (/** @type {number} */ sen) => `RM${(sen / 100).toFixed(sen % 100 ? 2 : 0)}`;
  const total = () => [...qty.values()].reduce((a, b) => a + b, 0);
  const windowsGroup = $("pop-windows");
  const chosenWindow = () =>
    /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="windowId"]:checked'))?.value ?? "";

  const LABELS = { name: "Add the name for the pass", email: "Add your email", phone: "Add your phone number" };

  /**
   * What still stands between the customer and paying, in page order.
   * @returns {(import("./details-form.js").Next & { label: string }) | null}
   */
  const missing = () => {
    if (total() === 0)
      return {
        label: "Choose a slice",
        error: "Choose a slice.",
        focus: () => form.querySelector('.pop-flavour [data-step="1"]:not([aria-disabled="true"])'),
      };
    if (windowsGroup && !chosenWindow())
      return {
        label: "Choose a time to collect",
        error: "Choose a time to collect.",
        focus: () => windowsGroup.querySelector("input:not(:disabled)"),
      };
    const problem = details.firstProblem();
    if (problem) return { ...problem, label: LABELS[problem.input] };
    if (early.state === "checking")
      return { label: "Checking early access…", error: "Checking your early access. One moment.", focus: () => null };
    if (early.state === "no")
      return {
        label: "No early access yet",
        error: early.message,
        input: "email",
        focus: () => details.field("email"),
      };
    return null;
  };

  /**
   * In the early window, whether the email and phone typed have early access, asked as soon as both look right, so
   * someone without it learns before Pay. `key` is the email and phone it was asked for.
   * @type {{ key: string, state: "" | "checking" | "yes" | "no", message: string }}
   */
  const early = { key: "", state: "", message: "" };
  const isEarly = form.closest(".pop")?.getAttribute("data-phase") === "early";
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
          body: JSON.stringify({ popupId, email, phone }),
        });
        const data = /** @type {{ early?: boolean, message?: string }} */ (await response.json());
        if (early.key !== key) return;
        // An answer that isn't a clear no lets checkout decide, as it always has.
        Object.assign(
          early,
          response.ok && data.early === false
            ? { state: "no", message: data.message ?? "" }
            : { state: "yes", message: "" },
        );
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
      const [minus, plus] = /** @type {HTMLButtonElement[]} */ (Array.from(row.querySelectorAll("[data-step]")));
      /** @type {HTMLElement} */ (row.querySelector("[data-qty]")).textContent = String(q);
      /** @type {HTMLElement} */ (row.querySelector("[data-left]")).textContent = l === 0 ? "Sold out" : `${l} left`;
      row.classList.toggle("is-chosen", q > 0);
      row.classList.toggle("is-out", l === 0);
      // aria-disabled, not disabled: a press to the limit, or a refresh that sells out, must not throw away the focus.
      minus.setAttribute("aria-disabled", String(!selling || q === 0));
      plus.setAttribute("aria-disabled", String(!selling || q >= l || n >= max));
    }
    const limit = $("pop-limit");
    limit?.classList.toggle("is-reached", n >= max);
    const next = missing();
    pay.disabled = submitting;
    pay.textContent = submitting ? "Taking you to payment…" : (next?.label ?? `Pay ${rm(n * price)}`);
    pay.classList.toggle("is-waiting", Boolean(next));
    /** @type {HTMLElement} */ ($("pop-count")).textContent = `${n} slice${n === 1 ? "" : "s"}`;
    /** @type {HTMLElement} */ ($("pop-total")).textContent = rm(n * price);
  };

  // A change made without typing, such as taking the suggested email, is checked for early access too.
  const details = detailsForm(form, {
    missing,
    onChange: () => {
      checkEarly();
      render();
    },
  });
  const session = sessionStore();

  /** Keep the choice for this tab, so a reload for a new phase doesn't lose it. */
  const keep = () =>
    savePreorder(session, {
      popupId,
      lines: [...qty].filter(([, q]) => q > 0).map(([slug, q]) => ({ slug, qty: q })),
      windowId: chosenWindow(),
      ...details.values(),
    });

  /** The details from a waitlist invitation's link, which fill the form until this tab has typed its own. */
  const invitee = (() => {
    try {
      const v = JSON.parse(form.dataset.invitee ?? "null");
      return v && typeof v === "object"
        ? { name: String(v.name ?? ""), email: String(v.email ?? ""), phone: String(v.phone ?? "") }
        : null;
    } catch {
      return null;
    }
  })();

  /** Put back what was chosen in this tab, within what's left now and the limit. */
  const restore = () => {
    const draft = loadPreorder(session, popupId);
    const typed = draft && (draft.name || draft.email || draft.phone);
    details.restore(typed ? draft : (invitee ?? draft ?? undefined));
    if (!draft) return;
    for (const line of draft.lines) {
      if (!qty.has(line.slug)) continue;
      qty.set(line.slug, Math.max(0, Math.min(line.qty, left.get(line.slug) ?? 0, max - total())));
    }
    const slot = /** @type {HTMLInputElement | null} */ (
      form.querySelector(`input[name="windowId"][value="${CSS.escape(draft.windowId)}"]`)
    );
    if (slot && !slot.disabled) slot.checked = true;
  };
  if (selling) restore();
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
      `${n} slice${n === 1 ? "" : "s"}, ${rm(n * price)}${n >= max ? `. That's the limit of ${max}.` : ""}`;
  });
  form.addEventListener("input", () => {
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

  /** @param {Live} live */
  const apply = (live) => {
    selling = live.selling;
    for (const f of live.flavours) {
      left.set(f.slug, f.left);
      if ((qty.get(f.slug) ?? 0) > f.left) qty.set(f.slug, f.left);
    }
    for (const w of live.windows) {
      const input = /** @type {HTMLInputElement | null} */ (
        form.querySelector(`input[name="windowId"][value="${w.id}"]`)
      );
      const label = form.querySelector(`[data-window="${w.id}"]`);
      if (input) {
        input.disabled = w.left === 0 && !input.checked;
      }
      if (label) label.textContent = w.left === 0 ? "Full" : `${w.left} left`;
    }
    const table = $("pop-table");
    const count = table?.querySelector("[data-at-table]");
    if (table && count) {
      count.textContent = String(live.atTable);
      table.hidden = live.atTable === 0;
    }
    const article = form.closest(".pop");
    if (article instanceof HTMLElement && article.dataset.phase !== live.phase) {
      // The page's notice and form are drawn for one phase; a new phase (sold out, closed) needs the server's version.
      if (!submitting) location.reload();
      return;
    }
    render();
  };

  const refresh = async () => {
    if (document.hidden || submitting) return;
    try {
      const response = await fetch(`/api/popups/${popupId}`, { headers: { accept: "application/json" } });
      if (response.ok) apply(/** @type {Live} */ (await response.json()));
    } catch {}
  };
  setInterval(refresh, 20_000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });

  const token = () =>
    /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="cf-turnstile-response"]'))?.value ?? "";
  const resetTurnstile = () => {
    /** @type {unknown} */
    const widget = Reflect.get(window, "turnstile");
    if (widget && typeof widget === "object" && "reset" in widget && typeof widget.reset === "function") widget.reset();
  };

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
      if (next.input) details.flag(next.input, next.error);
      else fail(next.error);
      goTo(next.focus());
      return;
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
          "cf-turnstile-response": token(),
        }),
      });
      const data = /** @type {{ url?: string, error?: string }} */ (await response.json().catch(() => ({})));
      if (response.ok && data.url) {
        details.remember();
        savePreorder(session, null);
        location.href = data.url;
        return;
      }
      submitting = false;
      resetTurnstile();
      fail(data.error ?? "Something went wrong. Please try again.");
      if (response.status === 409) refresh();
    } catch {
      submitting = false;
      resetTurnstile();
      fail("We couldn't reach the shop. Check your connection and try again.");
    }
    render();
  });

  // Back from the payment page, a page restored from the back/forward cache must not stay on "Taking you to payment".
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    submitting = false;
    render();
    refresh();
  });

  render();
}
