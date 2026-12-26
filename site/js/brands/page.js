// @ts-check
// /brands: copying colours and words, packing downloads into a zip, and putting a partner's logo beside ours.
// Every file is a plain link in the HTML, so the page still gives them all without this script.

import { startPartner } from "./partner.js";
import { save } from "./save.js";
import { zip } from "./zip.js";

const AT_ONCE = 6;
const KIT = "/assets/brand-kit/";

/** Copy buttons say "Copied" for a moment. The words live in [data-copied]. */
for (const button of document.querySelectorAll("[data-copy]")) {
  if (!(button instanceof HTMLButtonElement)) continue;
  const label = button.querySelector("[data-copied]");
  const before = label?.textContent ?? "";
  let timer = 0;
  button.hidden = false;
  button.addEventListener("click", async () => {
    let said = "Copied";
    try {
      await navigator.clipboard.writeText(button.dataset.copy ?? "");
    } catch {
      said = "Couldn’t copy";
    }
    if (!label) return;
    label.textContent = said;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      label.textContent = before;
    }, 1600);
  });
}

/** Where a file goes inside the zip: its folder in the kit. The site's own icons sit outside it. @param {string} path */
const nameInZip = (path) => (path.startsWith(KIT) ? path.slice(KIT.length) : `icon/${path.split("/").pop()}`);

/** @param {string[]} paths @param {(done: number) => void} progress */
async function fetchAll(paths, progress) {
  /** @type {{ name: string, bytes: Uint8Array<ArrayBuffer> }[]} */
  const files = new Array(paths.length);
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (next < paths.length) {
        const i = next++;
        const response = await fetch(paths[i]);
        if (!response.ok) throw new Error(`${paths[i]} answered ${response.status}`);
        files[i] = { name: nameInZip(paths[i]), bytes: new Uint8Array(await response.arrayBuffer()) };
        progress(++done);
      }
    }),
  );
  return files;
}

const status = document.getElementById("zip-status");
const summary = status?.textContent ?? "";

for (const button of document.querySelectorAll("[data-zip]")) {
  if (!(button instanceof HTMLButtonElement)) continue;
  const id = button.dataset.zip ?? "";
  const label = button.textContent ?? "";
  const scope = document.getElementById(id || "main");
  button.hidden = false;
  button.addEventListener("click", async () => {
    if (!scope || button.getAttribute("aria-disabled") === "true") return;
    const links = [...scope.querySelectorAll("a[download]")].map(
      (a) => new URL(/** @type {HTMLAnchorElement} */ (a).href).pathname,
    );
    const paths = [...new Set(links)];
    // Not `disabled`, which would drop the keyboard focus the visitor just used.
    button.setAttribute("aria-disabled", "true");
    try {
      const files = await fetchAll(paths, (done) => {
        button.textContent = `Packing ${done} of ${paths.length}`;
      });
      save(new Blob(zip(files), { type: "application/zip" }), `baked-in-chelsea-${id || "brand-kit"}.zip`);
      if (status) status.textContent = id ? summary : "Downloaded";
      button.textContent = label;
    } catch (error) {
      console.error(error);
      button.textContent = "Didn’t work. Try again";
    }
    button.removeAttribute("aria-disabled");
  });
}

startPartner();
