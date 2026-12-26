// @ts-check
// Cloudflare Turnstile on the forms a script sends. It shows nothing unless Cloudflare wants a box ticked, so a form can
// be sent before the check has finished: wait for it rather than have the server refuse a real person.

const WAIT_MS = 8000;
const LOOK_EVERY_MS = 150;
const NAME = "cf-turnstile-response";

/**
 * The check's answer, under the name the server reads it by. Empty when the page has no check. A box that needs ticking
 * is brought into view, since the pay button can be far from it. After WAIT_MS it gives up and sends no answer, and the
 * server says what to do.
 * @param {{ querySelector: (selector: string) => unknown }} form @returns {Promise<Record<string, string>>}
 */
export async function botCheck(form) {
  const box = /** @type {HTMLElement | null} */ (form.querySelector(".cf-turnstile"));
  if (!box) return {};
  let shown = false;
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const token = /** @type {HTMLInputElement | null} */ (form.querySelector(`[name="${NAME}"]`))?.value ?? "";
    if (token || Date.now() >= until) return { [NAME]: token };
    if (!shown && box.offsetHeight) {
      shown = true;
      box.scrollIntoView({ block: "center" });
    }
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
  }
}

/** An answer works once, so a form that will be sent again needs a new one. */
export function newBotCheck() {
  /** @type {unknown} */
  const widget = Reflect.get(globalThis, "turnstile");
  if (widget && typeof widget === "object" && "reset" in widget && typeof widget.reset === "function") widget.reset();
}
