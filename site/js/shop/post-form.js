// @ts-check
// Sends a form without leaving the page: it waits for the bot check, keeps what was typed when something is wrong, and
// goes on to the address the server answers with. Without this script the form posts as it is.

import { botCheck, newBotCheck } from "./bot-check.js";

/** @typedef {{ error: string, errors: Record<string, string> }} Problem  What to say, and what to say beside each field. */

/** Say what is wrong with a field, in the `<name>-error` beside it, or clear it. @param {HTMLInputElement} input @param {string} message */
export function sayAt(input, message) {
  const error = document.getElementById(`${input.id}-error`);
  if (!error) return;
  error.textContent = message;
  error.hidden = !message;
  if (message) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

/** @param {HTMLFormElement} form @returns {Promise<{ url: string } | Problem>} */
async function post(form) {
  await botCheck(form);
  try {
    const response = await fetch(form.action, {
      method: "POST",
      headers: { accept: "application/json" },
      body: new FormData(form),
    });
    const data = /** @type {{ url?: string, error?: string, errors?: Record<string, string> }} */ (
      await response.json().catch(() => ({}))
    );
    if (response.ok && data.url) return { url: data.url };
    return { error: data.error ?? "Something went wrong. Please try again.", errors: data.errors ?? {} };
  } catch {
    return { error: "We couldn’t reach the site. Check your connection and try again.", errors: {} };
  }
}

/**
 * Send a form this way whenever it is submitted. `show` is given nothing to say as it goes, then what went wrong.
 * @param {HTMLFormElement} form @param {(problem: Problem) => void} show
 */
export function onSend(form, show) {
  const button = /** @type {HTMLButtonElement} */ (form.querySelector('button[type="submit"]'));
  const words = button.textContent;
  const ready = () => {
    button.disabled = false;
    button.textContent = words;
    newBotCheck();
  };
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = "Sending…";
    show({ error: "", errors: {} });
    const answer = await post(form);
    if ("url" in answer) {
      // Come back to with the Back button, the form can be sent again.
      addEventListener("pageshow", ready, { once: true });
      location.assign(answer.url);
      return;
    }
    ready();
    show(answer);
  });
}
