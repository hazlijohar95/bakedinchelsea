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
});

for (const button of document.querySelectorAll("[data-print]")) button.removeAttribute("hidden");

// The flash came from the redirect's ?m=. Say it aloud, then drop it from the address so a refresh or Back doesn't
// show it again. A live region only speaks about changes made after the page has loaded, hence the wait.
const flash = document.querySelector(".main .flash:not(.error)");
const announce = document.getElementById("announce");
if (flash && announce) {
  const message = /** @type {Element} */ (flash.cloneNode(true));
  for (const control of message.querySelectorAll("form, button")) control.remove();
  setTimeout(() => {
    announce.textContent = (message.textContent ?? "").replace(/\s+/g, " ").trim();
  }, 500);
}
const here = new URL(location.href);
if (["m", "o", "s"].some((key) => here.searchParams.has(key))) {
  for (const key of ["m", "o", "s"]) here.searchParams.delete(key);
  history.replaceState(history.state, "", here);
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

// Back-forward cache restores the page as it was before the last tap, with stale statuses and buttons. Fetch it again.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
