// @ts-check
// The partner picture: our artwork with another kitchen's logo in its blank card. Everything happens on a canvas in
// the visitor's browser, and nothing is uploaded.

import { save } from "./save.js";

const MAX_BYTES = 20 * 1024 * 1024;
const PADDING = { x: 0.06, y: 0.16 };

/** The largest size that fits the box, centred. @param {number} w @param {number} h @param {number[]} box */
export function fit(w, h, [x, y, boxW, boxH]) {
  const scale = Math.min(boxW / w, boxH / h);
  const [width, height] = [w * scale, h * scale];
  return { x: x + (boxW - width) / 2, y: y + (boxH - height) / 2, width, height };
}

/** @param {string} src @returns {Promise<HTMLImageElement>} */
async function load(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

/** A data: address, because the site's content policy allows no blob: pictures. @param {File} file @returns {Promise<string>} */
const dataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** An SVG may carry no size of its own; browsers then report 0 or a square. Its viewBox is right. @param {File} file @param {HTMLImageElement} image */
async function shape(file, image) {
  if (file.type === "image/svg+xml") {
    const root = new DOMParser().parseFromString(await file.text(), "image/svg+xml").documentElement;
    const [, , w, h] = (root.getAttribute("viewBox") ?? "")
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (w > 0 && h > 0) return { w, h };
  }
  return { w: image.naturalWidth || 300, h: image.naturalHeight || 150 };
}

export function startPartner() {
  const form = document.getElementById("partner");
  const input = document.getElementById("partner-logo");
  const drop = document.getElementById("partner-drop");
  const canvas = document.getElementById("partner-canvas");
  const still = document.getElementById("partner-still");
  const status = document.getElementById("partner-status");
  const name = document.getElementById("partner-name");
  const button = form?.querySelector("button");
  if (!(form instanceof HTMLFormElement && input instanceof HTMLInputElement && canvas instanceof HTMLCanvasElement))
    return;
  if (!(drop && still && status && name && button)) return;
  const context = canvas.getContext("2d");
  if (!context) return;

  /** @type {{ image: HTMLImageElement, w: number, h: number } | null} */
  let logo = null;
  let drawing = 0;

  const choice = () => /** @type {HTMLInputElement} */ (form.querySelector("input[name=picture]:checked"));

  const draw = async () => {
    const turn = ++drawing;
    const { src = "", slot = "", size = "" } = choice().dataset;
    const art = await load(src);
    if (turn !== drawing) return; // a later choice is already on its way
    const [width, height] = size.split(" ").map(Number);
    const [x, y, w, h] = slot.split(" ").map(Number);
    canvas.width = width;
    canvas.height = height;
    context.drawImage(art, 0, 0, width, height);
    if (logo) {
      const box = [x + w * PADDING.x, y + h * PADDING.y, w * (1 - 2 * PADDING.x), h * (1 - 2 * PADDING.y)];
      const place = fit(logo.w, logo.h, box);
      context.imageSmoothingQuality = "high";
      context.drawImage(logo.image, place.x, place.y, place.width, place.height);
    }
    canvas.hidden = false;
    still.hidden = true;
    canvas.setAttribute("role", "img");
    canvas.setAttribute(
      "aria-label",
      logo ? "The picture with your logo beside ours" : "The picture with an empty space for your logo",
    );
  };

  /** Whether the chosen picture is now on the canvas. */
  const redraw = async () => {
    try {
      await draw();
      return true;
    } catch (error) {
      console.error(error);
      status.textContent = "The picture didn’t load. Check your connection and choose it again.";
      return false;
    }
  };

  /** @param {File | null | undefined} file */
  const take = async (file) => {
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > MAX_BYTES) {
      status.textContent = "Choose a PNG, SVG, JPG or WebP under 20 MB.";
      return;
    }
    try {
      const image = await load(await dataUrl(file));
      logo = { image, ...(await shape(file, image)) };
    } catch {
      status.textContent = "That file didn’t open. Try a PNG.";
      return;
    }
    name.textContent = file.name;
    status.textContent = "";
    button.disabled = false;
    await redraw();
  };

  input.addEventListener("change", () => take(input.files?.[0]));
  form.addEventListener("change", (event) => {
    if (event.target !== input) redraw();
  });
  for (const type of ["dragenter", "dragover"])
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.classList.add("is-over");
    });
  for (const type of ["dragleave", "drop"]) drop.addEventListener(type, () => drop.classList.remove("is-over"));
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    take(event.dataTransfer?.files[0]);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    // Drawn again first, in case the visitor changed the picture and it's still loading.
    if (!logo || !(await redraw())) return;
    canvas.toBlob((blob) => {
      if (blob) {
        save(blob, `${choice().value.replace("partner", "baked-in-chelsea-and-you")}.png`);
        status.textContent = "Downloaded.";
      } else status.textContent = "Your browser couldn’t save the picture. Try another browser.";
    }, "image/png");
  });

  form.hidden = false;
}
