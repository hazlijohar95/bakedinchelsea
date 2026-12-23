// @ts-check
// The waitlist page: the form as four short steps with a progress line, each checked before the next, answers kept
// for this tab so checking WhatsApp mid-way loses nothing, and a send without a reload. Also the copy and share
// buttons and the countdowns, which the confirmation page uses too. Without this script the form posts as it is.

import { browserStorage } from "./box.js";
import { detailsError, loadDetails, suggestEmail } from "./details.js";

const $ = (/** @type {string} */ id) => document.getElementById(id);
const KEEP = "bic.waitlist";
const JOINED = "bic.waitlist.joined";
const local = browserStorage();

/** Keep someone's thank-you on this device, to show when they come back. @param {string} id @param {string} html */
const remember = (id, html) => {
  try {
    local?.setItem(JOINED, JSON.stringify({ id, html }));
  } catch {}
};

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
      tag.textContent = `${left(ms)} to go`;
      return;
    }
    clearInterval(timer);
    tag.remove();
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

// Their confirmation link opened here: from now on the waitlist page says they're confirmed, not to go and confirm.
const confirmed = /** @type {HTMLElement | null} */ (document.querySelector("[data-confirmed]"));
if (confirmed) remember(confirmed.dataset.confirmed ?? "", confirmed.innerHTML);

// ---- The form ----

const form = /** @type {HTMLFormElement | null} */ ($("wl-form"));

if (form) {
  const steps = /** @type {HTMLFieldSetElement[]} */ (Array.from(form.querySelectorAll(".wl-step")));
  const back = /** @type {HTMLButtonElement} */ ($("wl-back"));
  const nav = /** @type {HTMLElement} */ ($("wl-nav"));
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
  /** How the form was last touched: a pointer's type, or "" for the keyboard. */
  let pointer = "";
  /** An address kept after we asked whether it was a typo, so we ask once. */
  let keptEmail = "";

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

  /** The buttons that make sense now. A tap answers the first question, so it needs none until it has an answer. */
  const buttons = () => {
    const last = current === steps.length - 1;
    const optional = Number(steps[current].dataset.step) === 3;
    back.hidden = current === 0;
    next.hidden = last || (current === 0 && !chosen("been").length);
    next.textContent = optional && !why.value.trim() && !chosen("source").length ? "Skip" : "Continue";
    submit.hidden = !last;
    nav.hidden = back.hidden && next.hidden && submit.hidden;
  };

  /** @param {number} i @param {boolean} [focus] */
  const show = (i, focus = true) => {
    current = Math.max(0, Math.min(i, steps.length - 1));
    steps.forEach((s, k) => {
      s.hidden = k !== current;
    });
    buttons();
    progressText.textContent = `Step ${current + 1} of ${steps.length}`;
    // A little progress shows from the start: people finish what they've already begun.
    bar.style.width = `${Math.round(((current + 1) / (steps.length + 0.5)) * 100)}%`;
    if (focus) {
      const legend = /** @type {HTMLElement | null} */ (steps[current].querySelector("legend"));
      steps[current].scrollIntoView({ block: "nearest", behavior: "smooth" });
      const first = /** @type {HTMLElement | null} */ (
        steps[current].querySelector("input:checked, input:not([type=hidden]):not([tabindex='-1']), textarea")
      );
      // On a phone, focusing a text box opens the keyboard over the question, so the question takes focus instead.
      (pointer === "touch" ? legend : (first ?? legend))?.focus({ preventScroll: true });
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
    const last = loadDetails(local);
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
  /** @returns {string | null} */
  const remembered = () => {
    try {
      const kept = JSON.parse(local?.getItem(JOINED) ?? "null");
      return kept?.id === form.dataset.waitlist && typeof kept.html === "string" ? kept.html : null;
    } catch {
      return null;
    }
  };
  /**
   * The thank-you in place of the questions, with a way back to them: to fix the address just typed, or, coming back
   * later, for a second person on the same phone.
   * @param {string} markup @param {boolean} returning
   */
  const showJoined = (markup, returning) => {
    const questions = [...panel.childNodes];
    panel.innerHTML = markup;
    const other = document.createElement("p");
    other.className = "wl-fine";
    other.append(returning ? "Not you? " : "Wrong address? ");
    const again = Object.assign(document.createElement("button"), {
      type: "button",
      className: "link-btn",
      textContent: returning ? "Join with other details" : "Change it",
    });
    again.addEventListener("click", () => {
      try {
        local?.removeItem(JOINED);
      } catch {}
      panel.replaceChildren(...questions);
      show(returning ? 0 : steps.length - 1, returning);
      if (!returning) $("email")?.focus();
    });
    other.append(again);
    if (returning) panel.append(other);
    else panel.querySelector(".wl-fine")?.before(other);
    wireSharing(panel);
  };
  const before = refused < 0 ? remembered() : null;
  if (before) showJoined(before, true);

  next.addEventListener("click", forward);
  back.addEventListener("click", () => show(current - 1));

  // One tap on the first question moves on, which makes starting feel effortless. Keyboards stay put: arrow keys
  // change a radio group's choice as they move through it.
  form.addEventListener("pointerdown", (event) => {
    pointer = event.pointerType || "mouse";
  });
  form.addEventListener("keydown", (event) => {
    pointer = "";
    const target = /** @type {HTMLElement} */ (event.target);
    // Enter in a text box moves on rather than sending the form early.
    if (event.key === "Enter" && target instanceof HTMLInputElement && current < steps.length - 1) {
      event.preventDefault();
      forward();
    } else if (event.key === "Enter" && target instanceof HTMLInputElement && target.enterKeyHint === "next") {
      event.preventDefault();
      $(target.id === "name" ? "email" : "phone")?.focus();
    }
  });

  form.addEventListener("change", (event) => {
    const target = /** @type {HTMLInputElement} */ (event.target);
    flag(target.name, "");
    error.hidden = true;
    if (target.name === "flavours") limitFlavours();
    buttons();
    keep();
    if (pointer && target.name === "been") setTimeout(() => show(current + 1), 180);
  });
  form.addEventListener("input", (event) => {
    const target = /** @type {HTMLInputElement} */ (event.target);
    if (target.id === "why") {
      countWhy();
      buttons();
    }
    if (target.id === "name" || target.id === "email" || target.id === "phone") flag(target.id, "");
    keep();
  });

  // Leaving the email box suggests a fix for a common typo, such as gmial.com.
  const suggest = /** @type {HTMLElement} */ ($("email-suggest"));
  let offered = "";
  /** Show or clear the suggestion for the address as it stands. Returns the likely address, or null. */
  const offerEmail = () => {
    const typed = text("email");
    const hint = suggestEmail(typed);
    const markup = hint
      ? `Did you mean <button class="link-btn" type="button" data-email="${esc(hint)}">${esc(hint)}</button>?${typed === keptEmail ? " If yours is right, tap Join again." : ""}`
      : "";
    if (markup !== offered) {
      suggest.hidden = !hint;
      suggest.innerHTML = markup;
      offered = markup;
    }
    return hint;
  };
  // The line pushes the buttons down or lets them up. Leaving the box by pressing a button, it waits for the press to
  // finish, or the button would move from under the finger and the tap would be lost.
  let pressed = false;
  document.addEventListener(
    "pointerdown",
    () => {
      pressed = true;
    },
    true,
  );
  for (const end of ["pointerup", "pointercancel"])
    document.addEventListener(
      end,
      () => {
        pressed = false;
      },
      true,
    );
  $("email")?.addEventListener("blur", () => {
    const later = () => setTimeout(offerEmail);
    if (pressed) document.addEventListener("pointerup", later, { once: true });
    else later();
  });
  suggest.addEventListener("click", (event) => {
    const b = /** @type {HTMLElement} */ (event.target).closest("[data-email]");
    if (!(b instanceof HTMLElement)) return;
    /** @type {HTMLInputElement} */ ($("email")).value = b.dataset.email ?? "";
    offerEmail();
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
    // The invitation goes to this address, so a likely typo is worth one question. Joining again keeps it as typed.
    if (text("email") !== keptEmail && suggestEmail(text("email"))) {
      keptEmail = text("email");
      offerEmail();
      suggest.scrollIntoView({ block: "center", behavior: "smooth" });
      suggest.querySelector("button")?.focus({ preventScroll: true });
      return;
    }
    sending = true;
    submit.disabled = true;
    submit.textContent = "Joining…";
    error.hidden = true;
    const ready = () => {
      sending = false;
      submit.disabled = false;
      submit.textContent = "Join the waitlist";
    };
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
        remember(form.dataset.waitlist ?? "", data.html);
        ready();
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
    ready();
  });
}
