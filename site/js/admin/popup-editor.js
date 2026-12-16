// @ts-check
// The pop-up editor while Marina types: empty rows fold away behind an Add button, the summaries under each section
// follow what she types, the cover thumbnail follows her pick, "Passes per window" shows only with windows, and leaving
// with unsaved changes asks first. The form works without this file. Listeners sit on the document because a save
// replaces the page's body (admin.js), and this file runs once per page load.

import { summarise, valuesFrom } from "./popup-form.js";

/** @returns {HTMLFormElement | null} */
const editorForm = () => document.querySelector("form.popup-editor");

/** Unsaved typing in the editor on the page now. */
let dirty = false;

/** @param {Element} row */
const isEmpty = (row) => [...row.querySelectorAll("input")].every((input) => input.value.trim() === "");

/** Add while a row waits behind it; once Add has shown the last one, a note that there's no more room. @param {Element} group */
function syncAdd(group) {
  const add = group.querySelector(":scope > [data-add]");
  const full = group.querySelector(":scope > [data-full]");
  const more = Boolean(group.querySelector(":scope > [data-row][hidden]"));
  if (!(add instanceof HTMLElement)) return;
  if (full instanceof HTMLElement) full.hidden = more || add.hidden;
  add.hidden = !more;
}

/** Shows the filled rows and one empty one to type in. The rest wait behind Add. @param {Element} group */
function fold(group) {
  let offered = false;
  for (const row of group.querySelectorAll(":scope > [data-row]")) {
    if (!(row instanceof HTMLElement) || !isEmpty(row)) continue;
    row.hidden = offered;
    offered = true;
  }
  syncAdd(group);
}

/** @param {HTMLFormElement} form @param {string} key @param {string | null} text */
function out(form, key, text) {
  const el = form.querySelector(`[data-out="${key}"]`);
  if (!(el instanceof HTMLElement)) return;
  el.textContent = text ?? "";
  el.hidden = !text;
}

/** @param {HTMLFormElement} form */
function render(form) {
  const data = new FormData(form);
  const sum = summarise(
    valuesFrom(
      (key) => String(data.get(key) ?? "").trim(),
      (key) => data.getAll(key).map(String),
      {
        isNew: form.hasAttribute("data-new"),
        published: form.hasAttribute("data-published"),
        saved: form.dataset.savedStart
          ? { startsAt: form.dataset.savedStart, cutoffAt: form.dataset.savedCutoff || null }
          : null,
      },
    ),
    new Date(),
  );
  out(form, "address", sum.address);
  out(form, "when", sum.when);
  out(form, "overnight", sum.overnight);
  out(form, "passed", sum.passed);
  out(form, "order", sum.order);
  out(form, "slices", sum.slices.text);
  form.querySelector('[data-out="slices"]')?.classList.toggle("popup-live--warn", sum.slices.warn);
  out(form, "early", sum.early);
  out(form, "windows", sum.windows);
  const timeline = form.querySelector('[data-out="timeline"]');
  if (timeline instanceof HTMLElement) {
    timeline.replaceChildren(
      ...sum.timeline.map(({ label, text }) => {
        const step = document.createElement("div");
        const dt = document.createElement("dt");
        const dd = document.createElement("dd");
        dt.textContent = label;
        dd.textContent = text;
        step.append(dt, dd);
        return step;
      }),
    );
    timeline.hidden = !sum.timeline.length;
  }
  // Without windows the capacity isn't used: hidden, and disabled so its "required" can't block a save.
  const capacity = form.querySelector("[data-needs-windows]");
  if (capacity instanceof HTMLElement) {
    const none = String(data.get("windowMinutes") ?? "0") === "0";
    capacity.hidden = none;
    for (const input of capacity.querySelectorAll("input")) input.disabled = none;
  }
}

// A new pop-up's typing is kept in this tab until it's created, so a refresh or a lost connection doesn't cost her the
// whole form. `SENT` marks a create on its way: a page without the new form after it means the pop-up was made.
const KEPT = "popup-editor:new";
const SENT = "popup-editor:new:sent";

/** @param {HTMLFormElement} form */
function keep(form) {
  if (!form.hasAttribute("data-new")) return;
  const values = [...new FormData(form)].flatMap(([name, value]) => (typeof value === "string" ? [[name, value]] : []));
  sessionStorage.setItem(KEPT, JSON.stringify(values));
}

/** @returns {[string, string][]} */
function kept() {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(KEPT) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((pair) => Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string")
      : [];
  } catch {
    return [];
  }
}

function forget() {
  sessionStorage.removeItem(KEPT);
  sessionStorage.removeItem(SENT);
}

/** Puts back what she typed, each repeated field (flavour rows) in its order on the page. @param {HTMLFormElement} form */
function restore(form) {
  const values = kept();
  if (!values.length) return false;
  /** @type {Map<string, string[]>} */
  const byName = new Map();
  for (const [name, value] of values) byName.set(name, [...(byName.get(name) ?? []), value]);
  for (const el of form.elements) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement))
      continue;
    const queue = byName.get(el.name);
    if (!queue || el.disabled) continue;
    if (el instanceof HTMLInputElement && el.type === "radio") el.checked = queue.includes(el.value);
    else if (queue.length) el.value = queue.shift() ?? "";
  }
  const note = document.createElement("p");
  note.className = "notice";
  note.setAttribute("role", "status");
  note.append("This is what you typed before, kept on this device. ");
  note.classList.add("popup-kept");
  const again = document.createElement("button");
  again.type = "button";
  again.className = "btn quiet small";
  again.textContent = "Start again";
  again.addEventListener("click", () => {
    forget();
    dirty = false;
    location.reload();
  });
  note.append(again);
  form.prepend(note);
  const picked = form.querySelector('input[name="cover"]:checked');
  if (picked instanceof HTMLInputElement) showCover(form, picked, false);
  return true;
}

/** The body set up last, so a node added to <html> by anything else doesn't set it up again. */
let started = /** @type {HTMLElement | null} */ (null);

/** The page has a new body: on load, and after a save swapped it in. */
function start() {
  if (document.body === started) return;
  started = document.body;
  const form = editorForm();
  const creating = form?.hasAttribute("data-new") ?? false;
  if (!creating && sessionStorage.getItem(SENT)) forget();
  if (!form) return;
  // A refused save comes back with her typing in it, still unsaved.
  const refused = Boolean(form.querySelector('[aria-invalid="true"]'));
  sessionStorage.removeItem(SENT);
  const restored = creating && !refused && restore(form);
  for (const group of form.querySelectorAll("[data-rows]")) fold(group);
  render(form);
  dirty = refused || restored;
  if (refused) keep(form);
}

/** @param {HTMLFormElement} form @param {HTMLInputElement} picked @param {boolean} [byHand] */
function showCover(form, picked, byHand = true) {
  const pick = picked.closest(".cover-pick");
  const now = pick?.querySelector('[data-out="cover"]');
  const name = pick?.querySelector(".cover-pick__text .muted");
  const img = picked.parentElement?.querySelector("img");
  if (now) {
    if (img) {
      const thumb = /** @type {HTMLImageElement} */ (img.cloneNode());
      thumb.alt = "";
      thumb.width = 48;
      thumb.height = 60;
      thumb.loading = "eager";
      now.replaceChildren(thumb);
    } else {
      const none = document.createElement("span");
      none.textContent = "No photo";
      now.replaceChildren(none);
    }
  }
  if (name) name.textContent = img ? img.alt : "None: the page shows the date";
  // A tap picks and folds the photos away. Arrow keys step through them, so the keyboard keeps them open.
  if (byHand && pick instanceof HTMLDetailsElement && !picked.matches(":focus-visible")) {
    pick.open = false;
    pick.querySelector("summary")?.focus();
  }
  render(form);
}

document.addEventListener("input", (event) => {
  const form = editorForm();
  if (!form || !(event.target instanceof Element) || !form.contains(event.target)) return;
  dirty = true;
  render(form);
  keep(form);
});

document.addEventListener("submit", (event) => {
  if (event.target === editorForm() && editorForm()?.hasAttribute("data-new")) sessionStorage.setItem(SENT, "1");
});

document.addEventListener("change", (event) => {
  const form = editorForm();
  const target = event.target;
  if (!form || !(target instanceof HTMLInputElement) || !form.contains(target)) return;
  if (target.name === "cover") showCover(form, target);
});

document.addEventListener("click", (event) => {
  const add = event.target instanceof Element ? event.target.closest("[data-add]") : null;
  const group = add?.closest("[data-rows]");
  if (!group) return;
  const next = group.querySelector(":scope > [data-row][hidden]");
  if (!(next instanceof HTMLElement)) return;
  next.hidden = false;
  next.querySelector('input:not([type="hidden"])')?.focus();
  syncAdd(group);
});

// Another form on the page (Publish, a pass's Cancel) replaces the page in place, which fires no beforeunload. Capture
// runs before admin.js sends it, and a prevented submit is one admin.js leaves alone.
document.addEventListener(
  "submit",
  (event) => {
    const form = editorForm();
    if (!dirty || !form || event.target === form) return;
    if (window.confirm("Your changes to the details aren't saved. Go on without them?")) dirty = false;
    else event.preventDefault();
  },
  true,
);

// While a save is on its way the page is meant to go. A save that fails stays here, still unsaved, and admin.js clears
// data-sending.
window.addEventListener("beforeunload", (event) => {
  const form = editorForm();
  if (!dirty || !form || form.dataset.sending) return;
  event.preventDefault();
  event.returnValue = "";
});

new MutationObserver(start).observe(document.documentElement, { childList: true });
start();
