// @ts-check
// The room behind the waitlist's questions: it moves to fit the screen, and the cake on its stand grows a piece at a
// time. worker/shop/scene.js draws the room, and tools/art/build.mjs the cake in its pieces. Timings are the motion
// tokens in site/tokens.css. Everything moves by transform and opacity alone, so a phone never has to lay out a frame.

/** @typedef {{ k: number, x: number, y: number }} Camera  Size of the cake (1 is 310px wide), its middle, and where the wall meets the table. */
/** @typedef {{ x: number, y: number, size: number }} Light  Where the window's light falls: its top left and width, in px. */
/** @typedef {{ duration: number, easing: string }} Motion */
/** @typedef {{ settle: () => void }} Move */

export const STATE = { duration: 200, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" };
export const ENTER = { duration: 240, easing: "cubic-bezier(0.23, 1, 0.32, 1)" };
export const COVER = { duration: 360, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
export const REVEAL = { duration: 700, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Everything on the move, so a tap in a hurry can finish it. @type {Set<Move>} */
const moves = new Set();

/**
 * Animate an element, then do `after`. The caller leaves the element as it should end up; with reduced motion, or in a
 * browser that can't animate, that is all that happens.
 * @param {Element} el @param {Keyframe[]} frames @param {Motion & { delay?: number }} motion @param {() => void} [after]
 * @returns {Move}
 */
export function play(el, frames, { duration, easing, delay = 0 }, after) {
  if (reduced.matches || typeof el.animate !== "function") {
    after?.();
    return { settle: () => {} };
  }
  const animation = el.animate(frames, { duration, easing, delay, fill: "both" });
  const move = {
    settle: () => {
      if (!moves.delete(move)) return;
      after?.();
      animation.cancel();
    },
  };
  moves.add(move);
  animation.onfinish = move.settle;
  return move;
}

/** Finish every move at once. */
export const hurry = () => {
  for (const move of [...moves]) move.settle();
};

/** How far down the cake's shadow starts. Matches shadeAt in worker/shop/scene.js. @param {number} top */
const shadeAt = (top) => top + (48 * (268 - top)) / 190;

/** The camera that shows a cake where an element already does: any drawing of one fills the same box. @param {Element} cake @returns {Camera} */
export function cameraOn(cake) {
  const box = cake.getBoundingClientRect();
  const k = box.width / 310;
  return { k, x: box.left + box.width / 2, y: box.top + 204 * k };
}

/** @param {SVGSVGElement} svg  The room. @param {number[]} tops  The cake's top edge after 0 to 7 pieces. */
export function createRoom(svg, tops) {
  const part = (/** @type {string} */ name) => /** @type {SVGGElement} */ (svg.querySelector(`.room__${name}`));
  const light = part("light");
  const shade = part("shade");
  const holder = part("cake");
  let pieces = 0;
  /** @type {Move[]} */
  let moving = [];

  const groups = () => /** @type {SVGGElement[]} */ (Array.from(holder.querySelectorAll("[data-k]")));
  /** Whether a group is there once `n` pieces have landed. @param {SVGGElement} g @param {number} n */
  const shows = ({ dataset: d }, n) =>
    Number(d.k) <= n && (!d.until || n < Number(d.until)) && (!d.from || n >= Number(d.from));
  const topAt = (/** @type {number} */ n) => tops[Math.max(0, Math.min(7, n))];
  const shadeTo = (/** @type {number} */ n) => `translateY(${shadeAt(topAt(n))}px)`;

  const draw = () => {
    for (const g of groups()) g.style.display = shows(g, pieces) ? "" : "none";
    shade.style.transform = shadeTo(pieces);
  };

  /**
   * Go from the pieces there now to `n`. "land" brings them down and lifts them off; "fade" only fades them.
   * @param {number} n @param {Motion & { delay?: number }} motion @param {"land" | "fade"} [how]
   */
  const build = (n, motion, how = "land") => {
    const from = pieces;
    pieces = n;
    const up = n > from;
    const before = shade.style.transform;
    shade.style.transform = shadeTo(n);
    play(shade, [{ transform: before }, { transform: shadeTo(n) }], motion);
    for (const g of groups()) {
      const was = shows(g, from);
      const will = shows(g, n);
      if (was === will) continue;
      // A part of the cake that stays, and only looks different under the new piece, changes once that has landed.
      const stays = Number(g.dataset.k) <= Math.min(from, n);
      if (stays && how === "land") {
        g.style.display = (up ? was : will) ? "" : "none";
        continue;
      }
      g.style.display = "";
      const away =
        how === "fade" || "still" in g.dataset
          ? { opacity: 0, transform: "none" }
          : { opacity: 0, transform: "translateY(-48px)" };
      const half = { opacity: 1, transform: away.transform === "none" ? "none" : "translateY(-24px)", offset: 0.5 };
      const there = { opacity: 1, transform: "none" };
      play(g, will ? [away, half, there] : [there, half, away], motion);
    }
    // A move of its own, so the pieces are put right when it ends or is hurried.
    play(holder, [{ opacity: 1 }, { opacity: 1 }], motion, draw);
  };

  /** @param {Camera} c */
  const place = ({ k, x, y }) => `matrix(${k}, 0, 0, ${k}, ${x - 155 * k}, ${y - 204 * k})`;
  /** The light is part of the room, so its place on the screen is worked back through the camera. @param {Light} l @param {Camera} c */
  const cast = (l, { k, x, y }) => {
    const s = l.size / 100 / k;
    return `matrix(${s}, 0, ${s * 0.34}, ${s}, ${155 + (l.x - x) / k}, ${268 + (l.y - y) / k})`;
  };

  return {
    /** Put the cake's drawing in the room. @param {string} markup */
    fill(markup) {
      const drawing = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
      if (drawing.localName !== "svg") return;
      holder.replaceChildren(...[...drawing.childNodes].map((node) => document.importNode(node, true)));
      draw();
    },
    /** @param {number} n */
    set(n) {
      pieces = n;
      draw();
    },
    build,
    topAt,
    /** Move to a camera, from wherever the room is now. Without `motion` it is simply there. @param {Camera} camera @param {Light} glow @param {Motion & { delay?: number }} [motion] */
    move(camera, glow, motion) {
      const from = [getComputedStyle(svg).transform, getComputedStyle(light).transform];
      for (const move of moving) move.settle();
      const to = [place(camera), cast(glow, camera)];
      svg.style.transform = to[0];
      light.style.transform = to[1];
      moving = motion
        ? [svg, light].map((el, i) => play(el, [{ transform: from[i] }, { transform: to[i] }], motion))
        : [];
    },
  };
}
