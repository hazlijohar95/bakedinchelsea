// @ts-check
// The box for an emailed code (worker/shop/member.js), wherever it is on the page: it sends itself once it has six
// digits, and a wrong code is said beside it. Without this script the form posts as it is.

const LENGTH = 6;

/** @param {HTMLFormElement} form */
async function send(form) {
  const input = /** @type {HTMLInputElement} */ (form.elements.namedItem("code"));
  const button = /** @type {HTMLButtonElement} */ (form.querySelector("button"));
  const error = /** @type {HTMLElement} */ (form.querySelector(".field__error"));
  /** @param {string} message */
  const say = (message) => {
    error.textContent = message;
    error.hidden = !message;
    input.toggleAttribute("aria-invalid", Boolean(message));
    if (message) input.setAttribute("aria-invalid", "true");
  };
  if (button.disabled) return;
  if (input.value.replace(/\D/g, "").length !== LENGTH) {
    say("Enter the 6 digits from the email.");
    input.focus();
    return;
  }
  button.disabled = true;
  say("");
  try {
    const response = await fetch(form.action, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ code: input.value }),
    });
    const data = /** @type {{ url?: string, error?: string }} */ (await response.json().catch(() => ({})));
    if (response.ok && data.url) {
      // Not back to a code that has been used.
      location.replace(data.url);
      return;
    }
    say(data.error ?? "Something went wrong. Please try again.");
  } catch {
    say("We couldn’t reach the site. Check your connection and try again.");
  }
  button.disabled = false;
  input.select();
}

document.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.matches(".code-form")) return;
  event.preventDefault();
  send(form);
});
document.addEventListener("input", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.form?.matches(".code-form")) return;
  // Pasted or filled in from the email, or the last digit typed.
  if (input.value.replace(/\D/g, "").length === LENGTH) send(input.form);
});
