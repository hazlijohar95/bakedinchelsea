import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ask, partsOf } from "../app/lib/ask.js";

/** As much of an element as the dialog uses. Closing says so a moment later, as a browser does. */
class Element extends EventTarget {
  constructor(tag) {
    super();
    Object.assign(this, { tag, children: [], returnValue: "", open: false, attributes: {} });
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  appendChild(child) {
    this.children.push(child);
    child.parent = this;
  }
  remove() {
    this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  showModal() {
    this.open = true;
  }
  close(value) {
    if (!this.open) return;
    this.open = false;
    if (value !== undefined) this.returnValue = value;
    queueMicrotask(() => this.dispatchEvent(new Event("close")));
  }
}

/** Asks on a page of its own, and hands back what was drawn. @param {string} text */
function asked(text) {
  const body = new Element("body");
  globalThis.document = { body, createElement: (tag) => new Element(tag) };
  globalThis.window = new EventTarget();
  const answer = ask(text);
  const [dialog] = body.children;
  const [cancel, ok] = dialog.children.at(-1).children;
  /** @param {Element} button @param {number} after  Milliseconds since the question appeared. */
  const press = (button, after = 1000) => {
    const click = new Event("click");
    Object.defineProperty(click, "timeStamp", { value: performance.now() + after });
    button.dispatchEvent(click);
  };
  return { answer, body, dialog, cancel, ok, press };
}

afterEach(() => {
  delete globalThis.document;
  delete globalThis.window;
});

test("the question leads, and what follows it explains", () => {
  assert.deepEqual(partsOf("Send invitation? This person will be emailed a unique link now."), {
    question: "Send invitation?",
    more: "This person will be emailed a unique link now.",
  });
  assert.deepEqual(partsOf("You have unsaved changes. Leave without saving?"), {
    question: "You have unsaved changes. Leave without saving?",
    more: "",
  });
  assert.deepEqual(partsOf("Revoke the invitation? "), { question: "Revoke the invitation?", more: "" });
});

test("OK is a yes, and the dialog goes", async () => {
  const { answer, body, dialog, ok, press } = asked("Send invitation? It goes now.");
  assert.equal(dialog.open, true);
  assert.deepEqual(
    dialog.children.slice(0, 2).map((c) => c.textContent),
    ["Send invitation?", "It goes now."],
  );
  press(ok);
  assert.equal(await answer, true);
  assert.equal(body.children.length, 0);
});

test("Cancel, Escape and going back are a no", async () => {
  const byCancel = asked("Send invitation?");
  byCancel.press(byCancel.cancel);
  assert.equal(await byCancel.answer, false);

  const byEscape = asked("Send invitation?");
  byEscape.dialog.close();
  assert.equal(await byEscape.answer, false);

  const byBack = asked("Send invitation?");
  globalThis.window.dispatchEvent(new Event("popstate"));
  assert.equal(await byBack.answer, false);
});

test("the second half of a double tap doesn't answer", async () => {
  const { answer, dialog, ok, press } = asked("Send invitation?");
  press(ok, 50);
  assert.equal(dialog.open, true);
  press(ok);
  assert.equal(await answer, true);
});
