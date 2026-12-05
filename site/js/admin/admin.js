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

// A second tap while a POST is in flight would send it twice.
document.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.dataset.sending) {
    event.preventDefault();
    return;
  }
  form.dataset.sending = "1";
});

for (const button of document.querySelectorAll("[data-print]")) button.removeAttribute("hidden");

// Back-forward cache restores the page as it was before the last tap, with stale statuses and buttons. Fetch it again.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
