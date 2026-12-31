// @ts-check
// The custom request form: start from the details of the last order on this device, if the fields are still empty, and
// send it without leaving the page, so what is wrong shows beside its field and nothing typed is lost.

import { browserStorage } from "./box.js";
import { loadDetails } from "./details.js";
import { onSend, sayAt } from "./post-form.js";

const details = loadDetails(browserStorage());
for (const id of /** @type {const} */ (["name", "email", "phone"])) {
  const input = document.getElementById(id);
  if (details && input instanceof HTMLInputElement && !input.value) input.value = details[id];
}

const form = /** @type {HTMLFormElement | null} */ (document.querySelector(".custom__form"));
if (form) {
  const summary = /** @type {HTMLElement} */ (document.getElementById("custom-error"));
  onSend(form, ({ error, errors }) => {
    for (const input of /** @type {NodeListOf<HTMLInputElement>} */ (form.querySelectorAll(".input")))
      sayAt(input, errors[input.name] ?? "");
    summary.textContent = error;
    summary.hidden = !summary.textContent;
    /** @type {HTMLElement | null} */ (form.querySelector('[aria-invalid="true"]'))?.focus();
  });
  // Editing a field takes its error away, and the count of errors with it. Flavours or a design will do, and what's
  // missing is said beside the flavours, so either one answers it.
  form.addEventListener("input", (event) => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    sayAt(input, "");
    if (input.name === "design") sayAt(/** @type {HTMLInputElement} */ (form.elements.namedItem("flavour")), "");
    summary.hidden = true;
  });
}
