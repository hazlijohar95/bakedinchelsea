// @ts-check
// The pop-up page: choose slices within the per-person limit, pick a collection time, then pay through
// POST /api/popup-orders. The counts refresh from /api/popups/:id while the page is open.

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
  let selling = !pay.hidden;
  let submitting = false;
  const rm = (/** @type {number} */ sen) => `RM${(sen / 100).toFixed(sen % 100 ? 2 : 0)}`;
  const total = () => [...qty.values()].reduce((a, b) => a + b, 0);
  const windowsGroup = $("pop-windows");
  const chosenWindow = () =>
    /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="windowId"]:checked'))?.value ?? "";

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
      minus.disabled = !selling || q === 0;
      plus.disabled = !selling || q >= l || n >= max;
    }
    const limit = $("pop-limit");
    limit?.classList.toggle("is-reached", n >= max);
    if (submitting) {
      pay.disabled = true;
      pay.textContent = "Taking you to payment…";
    } else if (n === 0) {
      pay.disabled = true;
      pay.textContent = "Choose a slice";
    } else if (windowsGroup && !chosenWindow()) {
      pay.disabled = false;
      pay.textContent = "Choose a time to collect";
    } else {
      pay.disabled = false;
      pay.textContent = `Pay ${rm(n * price)} for ${n} slice${n === 1 ? "" : "s"}`;
    }
  };

  form.addEventListener("click", (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest("[data-step]");
    if (!(button instanceof HTMLButtonElement) || button.disabled) return;
    const slug = /** @type {HTMLElement} */ (button.closest(".pop-flavour")).dataset.slug ?? "";
    const next = (qty.get(slug) ?? 0) + Number(button.dataset.step);
    qty.set(slug, Math.max(0, Math.min(next, left.get(slug) ?? 0, max - total() + (qty.get(slug) ?? 0))));
    error.hidden = true;
    render();
  });
  form.addEventListener("change", render);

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

  const field = (/** @type {string} */ name) => /** @type {HTMLInputElement} */ (form.elements.namedItem(name));
  const token = () =>
    /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="cf-turnstile-response"]'))?.value ?? "";
  const resetTurnstile = () => {
    /** @type {unknown} */
    const widget = Reflect.get(window, "turnstile");
    if (widget && typeof widget === "object" && "reset" in widget && typeof widget.reset === "function") widget.reset();
  };

  /** @param {string} message @param {HTMLElement} [focus] */
  const fail = (message, focus) => {
    error.textContent = message;
    error.hidden = false;
    (focus ?? error).focus?.();
    if (!focus) error.scrollIntoView({ block: "center" });
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting || total() === 0) return;
    if (windowsGroup && !chosenWindow()) {
      /** @type {HTMLInputElement | null} */ (windowsGroup.querySelector("input:not(:disabled)"))?.focus();
      return fail("Choose a time to collect.");
    }
    for (const name of ["name", "email", "phone"]) {
      const input = field(name);
      input.setAttribute("aria-invalid", String(!input.value.trim() || !input.checkValidity()));
      if (!input.value.trim() || !input.checkValidity()) {
        return fail(
          name === "name"
            ? "Add the name for the pass."
            : name === "email"
              ? "Check your email address."
              : "Add your phone number.",
          input,
        );
      }
      input.removeAttribute("aria-invalid");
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
          name: field("name").value.trim(),
          email: field("email").value.trim(),
          phone: field("phone").value.trim(),
          "cf-turnstile-response": token(),
        }),
      });
      const data = /** @type {{ url?: string, error?: string }} */ (await response.json().catch(() => ({})));
      if (response.ok && data.url) {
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
