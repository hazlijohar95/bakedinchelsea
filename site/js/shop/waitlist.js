// @ts-check
// The waitlist page: the form as four short steps with a progress line, each checked before the next, answers kept
// for this tab so checking WhatsApp mid-way loses nothing, and a send without a reload. Also the copy and share
// buttons and the countdowns, which the confirmation page uses too. Without this script the form posts as it is.

import { browserStorage } from "./box.js";
import { detailsError, loadDetails, suggestEmail } from "./details.js";

const $ = (/** @type {string} */ id) => document.getElementById(id);
const KEEP = "bic.waitlist";

/** @param {string} s */
const esc = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

// ---- Countdowns: "5 days, 3 hours left" beside a date ----

/** @param {number} ms */
function left(ms) {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  const unit = (/** @type {number} */ n, /** @type {string} */ w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (days) return `${unit(days, "day")}, ${unit(hours, "hour")}`;
  if (hours) return `${unit(hours, "hour")}, ${unit(mins, "minute")}`;
  return unit(Math.max(1, mins), "minute");
}

for (const el of /** @type {HTMLElement[]} */ (Array.from(document.querySelectorAll("[data-countdown]")))) {
  const target = Date.parse(el.dataset.countdown ?? "");
  if (Number.isNaN(target)) continue;
  const tag = document.createElement("span");
  tag.className = "wl-left";
  el.after(tag);
  // Opening or closing changes the whole page, so the server draws the new one: once, when the countdown runs out
  // while the page is open, and a few seconds late so a phone whose clock runs fast doesn't beat the server. A page
  // that loads already past its moment (a fast clock again) just drops the countdown, so it can never reload in a loop.
  let ahead = false;
  /** @type {ReturnType<typeof setInterval>} */
  let timer;
  const tick = () => {
    const ms = target - Date.now();
    if (ms > 0) {
      ahead = true;
      tag.textContent = ` · ${left(ms)} to go`;
      return;
    }
    clearInterval(timer);
    tag.textContent = "";
    if (ahead) setTimeout(() => location.reload(), 5_000);
  };
  timer = setInterval(tick, 30_000);
  tick();
}

// ---- Copy and share ----

/** @param {HTMLElement} root */
function wireSharing(root) {
  for (const button of /** @type {HTMLButtonElement[]} */ (Array.from(root.querySelectorAll("[data-share]")))) {
    if (typeof navigator.share === "function") button.hidden = false;
  }
}

document.addEventListener("click", async (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  const copy = target.closest("[data-copy]");
  if (copy instanceof HTMLButtonElement) {
    const text = copy.dataset.copy ?? "";
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = "Copied";
    } catch {
      const input = /** @type {HTMLInputElement | null} */ (copy.parentElement?.querySelector("input"));
      input?.select();
      copy.textContent = "Select and copy";
    }
    setTimeout(() => {
      copy.textContent = "Copy";
    }, 2500);
    return;
  }
  const share = target.closest("[data-share]");
  if (share instanceof HTMLButtonElement && typeof navigator.share === "function") {
    try {
      await navigator.share({
        title: "Baked in Chelsea",
        text: share.dataset.shareText ?? "",
        url: share.dataset.share ?? "",
      });
    } catch {}
  }
});
wireSharing(document.body);

// ---- The form ----

const form = /** @type {HTMLFormElement | null} */ ($("wl-form"));

if (form) {
  const steps = /** @type {HTMLFieldSetElement[]} */ (Array.from(form.querySelectorAll(".wl-step")));
  const back = /** @type {HTMLButtonElement} */ ($("wl-back"));
  const next = /** @type {HTMLButtonElement} */ ($("wl-next"));
  const submit = /** @type {HTMLButtonElement} */ ($("wl-submit"));
  const error = /** @type {HTMLElement} */ ($("wl-error"));
  const progress = /** @type {HTMLElement} */ ($("wl-progress"));
  const progressText = /** @type {HTMLElement} */ ($("wl-progress-text"));
  const bar = /** @type {HTMLElement} */ ($("wl-progress-bar"));
  const why = /** @type {HTMLTextAreaElement} */ ($("why"));
  const whyCount = /** @type {HTMLElement} */ ($("why-count"));
  const chips = /** @type {HTMLElement} */ (form.querySelector(".wl-chips[data-max]"));
  const maxFlavours = Number(chips?.dataset.max ?? 3);
  const store = (() => {
    try {
      return window.sessionStorage;
    } catch {
      return undefined;
    }
  })();
  let current = 0;
  let sending = false;

  const input = (/** @type {string} */ name) =>
    /** @type {HTMLInputElement[]} */ (Array.from(form.querySelectorAll(`[name="${name}"]`)));
  const chosen = (/** @type {string} */ name) => input(name).filter((i) => i.checked);
  const text = (/** @type {string} */ id) => /** @type {HTMLInputElement} */ ($(id)).value.trim();

  /** Show or clear the message under a field or group. @param {string} name @param {string} message */
  const flag = (name, message) => {
    const el = $(`${name}-error`);
    if (el) {
      el.textContent = message;
      el.hidden = !message;
    }
    const field = $(name);
    if (field instanceof HTMLInputElement) field.setAttribute("aria-invalid", String(Boolean(message)));
  };

  /**
   * What's wrong with a step, as the field to point at and what to say, or null.
   * @param {number} i @returns {{ name: string, message: string, focus: HTMLElement | null } | null}
   */
  const problem = (i) => {
    const n = Number(steps[i]?.dataset.step);
    if (n === 1 && !chosen("been").length)
      return { name: "been", message: "Choose one.", focus: input("been")[0] ?? null };
    if (n === 2) {
      if (!chosen("flavours").length)
        return { name: "flavours", message: "Choose at least one.", focus: input("flavours")[0] ?? null };
      if (!chosen("slices").length)
        return { name: "slices", message: "Choose how many.", focus: input("slices")[0] ?? null };
    }
    if (n === 4) {
      if (!text("name")) return { name: "name", message: "Add your name.", focus: $("name") };
      const email = detailsError("email", text("email"));
      if (email) return { name: "email", message: email, focus: $("email") };
      const phone = detailsError("phone", text("phone"));
      if (phone) return { name: "phone", message: phone, focus: $("phone") };
    }
    return null;
  };

  /** @param {number} i @param {boolean} [focus] */
  const show = (i, focus = true) => {
    current = Math.max(0, Math.min(i, steps.length - 1));
    steps.forEach((s, k) => {
      s.hidden = k !== current;
    });
    const last = current === steps.length - 1;
    back.hidden = current === 0;
    next.hidden = last;
    submit.hidden = !last;
    progressText.textContent = `Step ${current + 1} of ${steps.length}`;
    // A little progress shows from the start: people finish what they've already begun.
    bar.style.width = `${Math.round(((current + 1) / (steps.length + 0.5)) * 100)}%`;
    if (focus) {
      const legend = /** @type {HTMLElement | null} */ (steps[current].querySelector("legend"));
      steps[current].scrollIntoView({ block: "nearest", behavior: "smooth" });
      const first = /** @type {HTMLElement | null} */ (
        steps[current].querySelector("input:checked, input:not([type=hidden]):not([tabindex='-1']), textarea")
      );
      (first ?? legend)?.focus({ preventScroll: true });
    }
  };

  const forward = () => {
    const p = problem(current);
    if (p) {
      flag(p.name, p.message);
      p.focus?.focus();
      return;
    }
    show(current + 1);
  };

  const countWhy = () => {
    const n = why.maxLength - why.value.length;
    whyCount.textContent = `${n} character${n === 1 ? "" : "s"} left`;
  };

  /** At the flavour limit, the rest wait until one is taken off, so the votes stay meaningful. */
  const limitFlavours = () => {
    const full = chosen("flavours").length >= maxFlavours;
    for (const box of input("flavours")) {
      box.disabled = full && !box.checked;
      box.closest(".wl-chip")?.classList.toggle("is-off", box.disabled);
    }
  };

  const fields = () => {
    const data = new FormData(form);
    /** @type {Record<string, string | string[]>} */
    const out = {};
    for (const key of new Set(data.keys())) {
      if (key === "website" || key === "cf-turnstile-response") continue;
      const all = data.getAll(key).map(String);
      out[key] = key === "flavours" ? all : (all[0] ?? "");
    }
    return out;
  };

  const keep = () => {
    try {
      store?.setItem(KEEP, JSON.stringify({ id: form.dataset.waitlist, step: current, fields: fields() }));
    } catch {}
  };

  /** Put back this tab's answers, or else the details from the last order on this device. */
  const restore = () => {
    /** @type {{ id?: string, step?: number, fields?: Record<string, unknown> } | null} */
    let kept = null;
    try {
      kept = JSON.parse(store?.getItem(KEEP) ?? "null");
    } catch {}
    const typed = kept && kept.id === form.dataset.waitlist ? (kept.fields ?? {}) : null;
    if (typed) {
      for (const [key, value] of Object.entries(typed)) {
        const values = Array.isArray(value) ? value.map(String) : [String(value)];
        for (const el of input(key)) {
          if (el.type === "radio" || el.type === "checkbox") el.checked = values.includes(el.value);
          else if (el.type !== "hidden") el.value = values[0] ?? "";
        }
      }
      return Math.min(Number(kept?.step) || 0, steps.length - 1);
    }
    const last = loadDetails(browserStorage());
    for (const id of /** @type {const} */ (["name", "email", "phone"])) {
      const el = /** @type {HTMLInputElement} */ ($(id));
      if (!el.value && last?.[id]) el.value = last[id];
    }
    return 0;
  };

  // A refused post without JavaScript comes back with an error on one field: open the step that holds it.
  const refused = steps.findIndex((s) => s.querySelector(".field__error:not([hidden])"));
  const start = restore();
  progress.hidden = false;
  show(refused >= 0 ? refused : start, refused >= 0);
  limitFlavours();
  countWhy();

  // Someone who joined on this device sees their thank-you and share link when they come back, not the questions
  // again, with a way out for a second person on the same phone.
  const panel = /** @type {HTMLElement} */ ($("wl-panel"));
  const local = browserStorage();
  const JOINED = "bic.waitlist.joined";
  /** @returns {string | null} */
  const remembered = () => {
    try {
      const kept = JSON.parse(local?.getItem(JOINED) ?? "null");
      return kept?.id === form.dataset.waitlist && typeof kept.html === "string" ? kept.html : null;
    } catch {
      return null;
    }
  };
  /** @param {string} markup @param {boolean} returning */
  const showJoined = (markup, returning) => {
    const questions = [...panel.childNodes];
    panel.innerHTML = markup;
    if (returning) {
      const other = document.createElement("p");
      other.className = "wl-fine";
      other.append("Not you? ");
      const again = Object.assign(document.createElement("button"), {
        type: "button",
        className: "link-btn",
        textContent: "Join with other details",
      });
      again.addEventListener("click", () => {
        try {
          local?.removeItem(JOINED);
        } catch {}
        panel.replaceChildren(...questions);
        show(0);
      });
      other.append(again);
      panel.append(other);
    }
    wireSharing(panel);
  };
  const before = refused < 0 ? remembered() : null;
  if (before) showJoined(before, true);

  next.addEventListener("click", forward);
  back.addEventListener("click", () => show(current - 1));

  // One tap on the first question moves on, which makes starting feel effortless. Keyboards stay put: arrow keys
  // change a radio group's choice as they move through it.
  let pointer = false;
  form.addEventListener("pointerdown", () => {
    pointer = true;
  });
  form.addEventListener("keydown", (event) => {
    pointer = false;
    const target = /** @type {HTMLElement} */ (event.target);
    // Enter in a text box moves on rather than sending the form early.
    if (event.key === "Enter" && target instanceof HTMLInputElement && current < steps.length - 1) {
      event.preventDefault();
      forward();
    }
  });

  form.addEventListener("change", (event) => {
    const target = /** @type {HTMLInputElement} */ (event.target);
    flag(target.name, "");
    error.hidden = true;
    if (target.name === "flavours") limitFlavours();
    keep();
    if (pointer && target.name === "been") setTimeout(() => show(current + 1), 180);
  });
  form.addEventListener("input", (event) => {
    const target = /** @type {HTMLInputElement} */ (event.target);
    if (target.id === "why") countWhy();
    if (target.id === "name" || target.id === "email" || target.id === "phone") flag(target.id, "");
    keep();
  });

  // Leaving the email box suggests a fix for a common typo, such as gmial.com.
  const suggest = /** @type {HTMLElement} */ ($("email-suggest"));
  $("email")?.addEventListener("blur", () => {
    const hint = suggestEmail(text("email"));
    suggest.hidden = !hint;
    suggest.innerHTML = hint
      ? `Did you mean <button class="link-btn" type="button" data-email="${esc(hint)}">${esc(hint)}</button>?`
      : "";
  });
  suggest.addEventListener("click", (event) => {
    const b = /** @type {HTMLElement} */ (event.target).closest("[data-email]");
    if (!(b instanceof HTMLElement)) return;
    /** @type {HTMLInputElement} */ ($("email")).value = b.dataset.email ?? "";
    suggest.hidden = true;
    keep();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending) return;
    // Every step is checked again, in order, in case one was skipped by a restored tab.
    for (let i = 0; i < steps.length; i++) {
      const p = problem(i);
      if (p) {
        show(i, false);
        flag(p.name, p.message);
        p.focus?.focus();
        return;
      }
    }
    sending = true;
    submit.disabled = true;
    submit.textContent = "Joining…";
    error.hidden = true;
    const body = { ...fields(), website: /** @type {HTMLInputElement} */ ($("website")).value };
    const token = /** @type {HTMLInputElement | null} */ (form.querySelector('[name="cf-turnstile-response"]'));
    if (token) Object.assign(body, { "cf-turnstile-response": token.value });
    try {
      const response = await fetch("/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
      });
      const data = /** @type {{ ok?: boolean, html?: string, error?: string, field?: string }} */ (
        await response.json().catch(() => ({}))
      );
      if (response.ok && data.ok && data.html) {
        try {
          store?.removeItem(KEEP);
        } catch {}
        try {
          local?.setItem(JOINED, JSON.stringify({ id: form.dataset.waitlist, html: data.html }));
        } catch {}
        showJoined(data.html, false);
        const done = /** @type {HTMLElement | null} */ ($("wl-done"));
        done?.scrollIntoView({ block: "start", behavior: "smooth" });
        done?.focus({ preventScroll: true });
        return;
      }
      const at = steps.findIndex((s) => data.field && s.querySelector(`[name="${data.field}"]`));
      if (at >= 0 && data.field) {
        show(at, false);
        flag(data.field, data.error ?? "Please check this.");
        /** @type {HTMLElement | null} */ (steps[at].querySelector(`[name="${data.field}"]`))?.focus();
      } else {
        error.textContent = data.error ?? "Something went wrong. Please try again.";
        error.hidden = false;
        error.focus?.();
      }
    } catch {
      error.textContent = "We couldn't reach the site. Check your connection and try again.";
      error.hidden = false;
    }
    // A Turnstile token works once, so a refused send needs a fresh one.
    /** @type {unknown} */
    const widget = Reflect.get(window, "turnstile");
    if (widget && typeof widget === "object" && "reset" in widget && typeof widget.reset === "function") widget.reset();
    sending = false;
    submit.disabled = false;
    submit.textContent = "Join the waitlist";
  });
}
