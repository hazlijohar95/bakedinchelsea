// Progressive touches for the admin. Every form works without this file.

document.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const confirmer = target?.closest("[data-confirm]");
  if (confirmer && !window.confirm(confirmer.getAttribute("data-confirm") ?? "Are you sure?")) {
    event.preventDefault();
    return;
  }
  if (target?.closest("[data-print]")) window.print();
});

// A long form she has typed into and not saved carries data-dirty; a page that comes back saying "Not saved yet" has
// it from the server. Sending another form redraws the page, and following a link leaves it, so both ask first.
const LEAVE = "You have changes that aren't saved. Leave without saving them?";
const dirtyForm = () => document.querySelector("form[data-guard][data-dirty]");
document.addEventListener("input", (event) => {
  const form = event.target instanceof Element ? event.target.closest("form[data-guard]") : null;
  if (form instanceof HTMLFormElement) form.dataset.dirty = "1";
});
document.addEventListener("click", (event) => {
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement) || link.target || (link.hash && link.pathname === location.pathname)) return;
  const dirty = dirtyForm();
  if (!(dirty instanceof HTMLFormElement)) return;
  if (window.confirm(LEAVE)) delete dirty.dataset.dirty;
  else event.preventDefault();
});
window.addEventListener("beforeunload", (event) => {
  if (dirtyForm() && !document.querySelector("form[data-sending]")) event.preventDefault();
});

// A second tap while a POST is in flight would send it twice. Forms a script handles itself are left alone.
document.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || event.defaultPrevented) return;
  if (form.dataset.sending) {
    event.preventDefault();
    return;
  }
  const dirty = dirtyForm();
  if (dirty instanceof HTMLFormElement && dirty !== form) {
    if (!window.confirm(LEAVE)) {
      event.preventDefault();
      return;
    }
    delete dirty.dataset.dirty;
  }
  form.dataset.sending = "1";
  event.submitter?.setAttribute("aria-busy", "true");
  if (inPlace(form, event.submitter)) {
    event.preventDefault();
    void submitInPlace(form, event.submitter);
  }
});

/** @param {HTMLFormElement} form @param {HTMLElement | null} submitter */
const actionOf = (form, submitter) => new URL(attrOf(form, submitter, "action") ?? "", location.href).href;

/**
 * A form attribute as written, or the pressed button's override. Not `form.action` or `form.method`: a control named
 * "action" (the calendar's day buttons) shadows those properties.
 * @param {HTMLFormElement} form @param {HTMLElement | null} submitter @param {"action" | "method" | "target"} name
 */
const attrOf = (form, submitter, name) =>
  (submitter instanceof HTMLButtonElement && submitter.getAttribute(`form${name}`)) || form.getAttribute(name);

/**
 * Signed-in admin posts go by fetch, and the page they redirect to replaces this one, so a tap doesn't reload
 * everything, add a history entry, or lose her place. Sign-in and sign-out keep the browser's own submit.
 * @param {HTMLFormElement} form @param {HTMLElement | null} submitter
 */
function inPlace(form, submitter) {
  const action = new URL(actionOf(form, submitter));
  return (
    (attrOf(form, submitter, "method") ?? "get").toLowerCase() === "post" &&
    !attrOf(form, submitter, "target") &&
    action.origin === location.origin &&
    action.pathname.startsWith("/admin/") &&
    !/^\/admin\/(login|auth|logout)$/.test(action.pathname) &&
    document.body.matches(".admin:not(.signin)")
  );
}

/**
 * The shop's own scripts on a page. Cloudflare adds its analytics script to a page the browser opens but not to one
 * fetched here, so a script from elsewhere says nothing about whether the page can be swapped in.
 * @param {Document} doc
 */
const scriptsOf = (doc) =>
  [...doc.querySelectorAll("script[src]")]
    .map((s) => s.getAttribute("src") ?? "")
    .filter((src) => src.startsWith("/"))
    .join("\n");

/** @param {HTMLFormElement} form @param {HTMLElement | null} submitter */
async function submitInPlace(form, submitter) {
  let response;
  try {
    response = await fetch(actionOf(form, submitter), {
      method: "POST",
      body: new FormData(form, submitter),
      credentials: "same-origin",
    });
  } catch {
    failed(form, submitter, "Couldn't reach the shop. Check your connection and try again.");
    return;
  }
  // A fetched response's URL never carries the redirect's #fragment. The card or section to return to is in the
  // form's own `back` field or action, so take it from there when the redirect landed on that page.
  const url = new URL(response.url);
  const back = form.querySelector('input[name="back"]');
  const intended = new URL(
    back instanceof HTMLInputElement && back.value ? back.value : actionOf(form, submitter),
    url,
  );
  if (!url.hash && intended.hash && intended.pathname === url.pathname) url.hash = intended.hash;
  const doc = (response.headers.get("content-type") ?? "").includes("text/html")
    ? new DOMParser().parseFromString(await response.text(), "text/html")
    : null;
  if (!doc?.body.matches(".admin:not(.signin)") || scriptsOf(doc) !== scriptsOf(document)) {
    // The post was handled and sent her somewhere else, such as sign-in or door mode: go there for real.
    if (response.ok && response.redirected) location.assign(url);
    else failed(form, submitter, "Something went wrong. Refresh the page to see whether it saved.");
    return;
  }
  const swap = () => {
    document.title = doc.title;
    document.body.replaceWith(document.adoptNode(doc.body));
    // A page answered straight from the post (a form with errors) keeps the form's address, so a refresh works.
    if (response.redirected) history.replaceState(null, "", url);
    settle(true, url.hash);
  };
  // A transition the browser skips (another navigation started) rejects its promises; the swap still happens.
  if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches)
    document.startViewTransition(swap).ready.catch(() => {});
  else swap();
}

/** The error each form last showed, which can sit outside the form. @type {WeakMap<HTMLFormElement, HTMLElement>} */
const notes = new WeakMap();

/**
 * The post didn't come back as a page to show. Say so where she's looking, with the form left as it was so she can
 * try again.
 * @param {HTMLFormElement} form @param {HTMLElement | null} submitter @param {string} message
 */
function failed(form, submitter, message) {
  delete form.dataset.sending;
  submitter?.removeAttribute("aria-busy");
  notes.get(form)?.remove();
  const note = document.createElement("p");
  note.className = "field-error offline-note";
  note.setAttribute("role", "alert");
  note.textContent = message;
  // Where she is looking: a long form's save bar pinned to the screen, the row under a small form in a list, or below
  // the buttons she pressed. Never at the end of a long form, off-screen.
  const bar = form.querySelector(".save-bar");
  const item = form.closest("li");
  const pressed =
    submitter && form.contains(submitter) && !submitter.matches(".sr-only")
      ? submitter
      : form.querySelector("button:not(.sr-only)");
  if (bar) bar.append(note);
  else if (item) item.append(note);
  else if (pressed) (pressed.closest(".row") ?? pressed).after(note);
  else form.append(note);
  notes.set(form, note);
  note.scrollIntoView({ block: "nearest" });
}

// Orders come in while her phone is in her pocket. Lists fetch again when she comes back after a minute, unless she
// has started typing into a form on the page.
const AWAY_MS = 60_000;
let hiddenAt = 0;
let typed = false;
document.addEventListener("input", () => {
  typed = true;
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") hiddenAt = Date.now();
  else if (
    document.body.hasAttribute("data-live") &&
    hiddenAt &&
    Date.now() - hiddenAt > AWAY_MS &&
    !typed &&
    !document.querySelector("form[data-sending]")
  )
    location.reload();
});

/**
 * What a page needs once it shows, on load and after an in-place swap: print buttons, the flash read aloud and
 * dropped from the address so a refresh doesn't repeat it, and after a swap, her place on the page.
 * @param {boolean} swapped @param {string} [hash]  Where a swapped-in page should land.
 */
function settle(swapped, hash = "") {
  for (const button of document.querySelectorAll("[data-print]")) button.removeAttribute("hidden");
  const flash = document.querySelector(".main .flash:not(.error)");
  const announce = document.getElementById("announce");
  if (flash && announce) {
    const message = /** @type {Element} */ (flash.cloneNode(true));
    for (const control of message.querySelectorAll("form, button")) control.remove();
    // A live region only speaks about changes made after it is in the page, hence the wait.
    setTimeout(() => {
      announce.textContent = (message.textContent ?? "").replace(/\s+/g, " ").trim();
    }, 500);
  }
  const here = new URL(location.href);
  if (["m", "o", "s"].some((key) => here.searchParams.has(key))) {
    for (const key of ["m", "o", "s"]) here.searchParams.delete(key);
    history.replaceState(history.state, "", here);
  }
  if (!swapped) return;
  typed = false;
  const target = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
  const focus =
    document.querySelector("[autofocus]") ??
    target ??
    document.querySelector(".main .flash") ??
    document.querySelector('.main [role="alert"]') ??
    document.querySelector(".main h1");
  if (target) target.scrollIntoView({ block: "start" });
  else if (focus instanceof HTMLElement && focus.matches("[autofocus]")) focus.scrollIntoView({ block: "center" });
  else window.scrollTo(0, 0);
  if (!(focus instanceof HTMLElement)) return;
  if (!focus.matches("a, button, input, select, textarea, [tabindex]")) focus.setAttribute("tabindex", "-1");
  focus.focus({ preventScroll: true });
}
settle(false);

// Back-forward cache restores the page as it was before the last tap, with stale statuses and buttons. Fetch it again.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
