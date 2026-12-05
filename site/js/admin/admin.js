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

// A second tap while a POST is in flight would send it twice. Forms a script handles itself are left alone.
document.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || event.defaultPrevented) return;
  if (form.dataset.sending) {
    event.preventDefault();
    return;
  }
  form.dataset.sending = "1";
  event.submitter?.setAttribute("aria-busy", "true");
  if (inPlace(form, event.submitter)) {
    event.preventDefault();
    void submitInPlace(form, event.submitter);
  }
});

/** @param {HTMLFormElement} form @param {HTMLElement | null} submitter */
const actionOf = (form, submitter) =>
  submitter instanceof HTMLButtonElement && submitter.hasAttribute("formaction") ? submitter.formAction : form.action;

/**
 * Signed-in admin posts go by fetch, and the page they redirect to replaces this one, so a tap doesn't reload
 * everything, add a history entry, or lose her place. Sign-in and sign-out keep the browser's own submit.
 * @param {HTMLFormElement} form @param {HTMLElement | null} submitter
 */
function inPlace(form, submitter) {
  const method =
    submitter instanceof HTMLButtonElement && submitter.hasAttribute("formmethod") ? submitter.formMethod : form.method;
  const action = new URL(actionOf(form, submitter), location.href);
  return (
    method.toLowerCase() === "post" &&
    !form.target &&
    action.origin === location.origin &&
    action.pathname.startsWith("/admin/") &&
    !/^\/admin\/(login|auth|logout)$/.test(action.pathname) &&
    document.body.matches(".admin:not(.signin)")
  );
}

/** @param {Document} doc */
const scriptsOf = (doc) => [...doc.querySelectorAll("script")].map((s) => s.getAttribute("src") ?? s.text).join("\n");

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
    delete form.dataset.sending;
    submitter?.removeAttribute("aria-busy");
    offline(form);
    return;
  }
  const url = new URL(response.url);
  const doc = (response.headers.get("content-type") ?? "").includes("text/html")
    ? new DOMParser().parseFromString(await response.text(), "text/html")
    : null;
  // A page that isn't the signed-in admin, or runs other scripts (door mode), needs a real navigation.
  if (!doc || !doc.body.matches(".admin:not(.signin)") || scriptsOf(doc) !== scriptsOf(document)) {
    location.assign(url);
    return;
  }
  const swap = () => {
    document.title = doc.title;
    document.body.replaceWith(document.adoptNode(doc.body));
    history.replaceState(null, "", url);
    settle(true);
  };
  if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches)
    document.startViewTransition(swap);
  else swap();
}

/** The post never reached the shop. Say so under the form, left as it was so she can try again. @param {HTMLFormElement} form */
function offline(form) {
  form.querySelector(".offline-note")?.remove();
  const note = document.createElement("p");
  note.className = "field-error offline-note";
  note.setAttribute("role", "alert");
  note.textContent = "Couldn't reach the shop. Check your connection and try again.";
  form.append(note);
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
 * @param {boolean} swapped
 */
function settle(swapped) {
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
  const target = here.hash ? document.getElementById(decodeURIComponent(here.hash.slice(1))) : null;
  if (target) target.scrollIntoView({ block: "start" });
  else window.scrollTo(0, 0);
  const focus = document.querySelector("[autofocus]") ?? target ?? document.querySelector(".main .flash, .main h1");
  if (!(focus instanceof HTMLElement)) return;
  if (!focus.matches("a, button, input, select, textarea, [tabindex]")) focus.setAttribute("tabindex", "-1");
  focus.focus({ preventScroll: true });
}
settle(false);

// Back-forward cache restores the page as it was before the last tap, with stale statuses and buttons. Fetch it again.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
