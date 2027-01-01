// @ts-check
// Asks a yes-or-no question before something happens, in the app's own dialog. The browser's `confirm` can't be relied
// on: a phone can stop showing it, and it then answers no by itself, so the button that asked seems to do nothing.

/** An answer sooner than this is the second half of a double tap on the button that asked. */
const TOO_SOON_MS = 300;

/** The question itself, and what it goes on to explain. @param {string} text */
export function partsOf(text) {
  const end = text.search(/\?\s/) + 1;
  return end ? { question: text.slice(0, end), more: text.slice(end).trim() } : { question: text.trim(), more: "" };
}

/** @param {string} label @param {string} className @param {(event: MouseEvent) => void} onClick */
function button(label, className, onClick) {
  const made = document.createElement("button");
  // Not a form's own button: the pop-up editor watches every form on the page being sent.
  made.type = "button";
  made.className = className;
  made.textContent = label;
  made.addEventListener("click", onClick);
  return made;
}

/**
 * Whether she says yes. Cancel, Escape and going back are all a no.
 * @param {string} text  The question, then anything she should know first.
 * @returns {Promise<boolean>}
 */
export function ask(text) {
  const { question, more } = partsOf(text);
  const dialog = document.createElement("dialog");
  dialog.className = "ask";
  dialog.setAttribute("role", "alertdialog");
  dialog.setAttribute("aria-labelledby", "ask-question");

  const heading = document.createElement("h2");
  heading.id = "ask-question";
  heading.textContent = question;
  dialog.appendChild(heading);
  if (more) {
    const rest = document.createElement("p");
    rest.id = "ask-more";
    rest.textContent = more;
    dialog.setAttribute("aria-describedby", rest.id);
    dialog.appendChild(rest);
  }

  const opened = performance.now();
  const yes = button("OK", "btn primary", (event) => {
    if (event.timeStamp - opened >= TOO_SOON_MS) dialog.close("yes");
  });
  yes.autofocus = true;
  const answers = document.createElement("div");
  answers.className = "ask__answers";
  answers.appendChild(button("Cancel", "btn", () => dialog.close()));
  answers.appendChild(yes);
  dialog.appendChild(answers);

  return new Promise((resolve) => {
    const leave = () => dialog.close();
    window.addEventListener("popstate", leave);
    dialog.addEventListener("close", () => {
      window.removeEventListener("popstate", leave);
      dialog.remove();
      resolve(dialog.returnValue === "yes");
    });
    document.body.appendChild(dialog);
    dialog.showModal();
  });
}
