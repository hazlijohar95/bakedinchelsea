// The room a cake stands in: a wall, the light a window throws on it, a table and a linen cloth with the label on it.
// The Scene component of the design system in Paper, without the cake, which the page lays on top as its own file so
// one room serves ten cakes. The shapes and colours are in worker/domain/rooms.js, which the waitlist page draws from
// too. site/tokens.css and .scene in site/styles.css hold the matching colours and positions.

import { coloursOf, INK, LABEL, linen, WINDOWS } from "../../worker/domain/rooms.js";

/** The camera: view x, y, width, height, then where the light falls: x, y, scale. */
export const CAMERAS = {
  post: [-75, -95, 460, 575, -66, 42, 1.36],
  // Wider than any phone, because the page zooms out on a short screen (.scene--tall in site/waitlist.css).
  tall: [-645, -170, 1600, 651, -56, -2, 1.55],
  share: [-590, -22, 956, 502, -190, 22, 1.5],
  hero: [-765, -14, 1157, 494, -230, 22, 1.5],
  email: [-285, 40, 880, 440, -205, 62, 1.35],
};

/**
 * @param {{ room: keyof typeof import("../../worker/domain/rooms.js").ROOMS, window: keyof typeof WINDOWS, format: keyof typeof CAMERAS, logo: string, time?: import("../../worker/domain/rooms.js").Time }} p
 *   `logo` is the label's SVG file, set level on the front of the linen.
 */
export function drawRoom({ room, window, format, logo, time }) {
  const colours = coloursOf(room, time);
  const { wall, light, shade, top, lit, front } = colours;
  const [vx, vy, vw, vh, wx, wy, ws] = CAMERAS[format];
  const [panes, bars] = WINDOWS[window];
  const x0 = vx - 10;
  const x1 = vx + vw + 10;
  const wide = format === "share" || format === "hero" || format === "email";
  const inner = logo.replace(/^<svg[^>]*viewBox="([^"]*)"[^>]*>/, (_, box) => {
    return `<svg x="${LABEL.x}" y="${LABEL.y}" width="${LABEL.width}" height="${LABEL.height}" viewBox="${box}">`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}">
<path d="M${x0} ${vy - 10}H${x1}V${vy + vh + 10}H${x0}Z" fill="${wall}"/>
<g transform="matrix(${ws} 0 ${Math.round(ws * 34) / 100} ${ws} ${wx} ${wy})"><path d="${panes}" fill="${light}"/>${bars ? `<path d="${bars}" fill="none" stroke="${wall}" stroke-width="5"/>` : ""}</g>
<path d="M178 270V180Q182 130 228 126Q282 128 293 190Q297 232 293 270Z" fill="${shade}"/>
<path d="M${x0} 268H${x1}V402H${x0}Z" fill="${top}"/>
<path d="M${x0} 402V${wide ? 368 : format === "tall" ? 362 : 298}L${wide ? -160 : 52} ${wide ? 336 : 286}L120 330L40 364L-40 402Z" fill="${lit}"/>
<path d="M${x0} 402H${x1}V${vy + vh + 10}H${x0}Z" fill="${front}"/>
<path d="M${x0} 268H${x1}M${x0} 402H${x1}" fill="none" stroke="${INK}" stroke-width="2.4"/>
${linen((part) => `fill="${colours[part]}"`)}
${inner.trim()}
</svg>
`;
}
