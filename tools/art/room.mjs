// The room a cake stands in: a wall, the light a window throws on it, a table and a linen cloth with the label on it.
// The Scene component of the design system in Paper, without the cake, which the page lays on top as its own file so
// one room serves ten cakes. site/tokens.css and .scene in site/styles.css hold the matching colours and positions.

const INK = "#231B38";

/** [wall, light, shade, whether the wood goes darker with it] */
export const ROOMS = {
  butter: ["#FFDC75", "#FFEFB4", "#F2C552", false],
  blush: ["#FBD3DC", "#FDE9ED", "#F0B5C3", false],
  sky: ["#CFE0F5", "#E8F1FC", "#B1C9E8", false],
  sage: ["#CFE3C8", "#E5F1E0", "#B3CFAA", false],
  mandarin: ["#C93E1C", "#DE6238", "#A92F12", true],
  pandan: ["#1F6B4F", "#3A8768", "#15523B", true],
  plum: ["#7A2B5E", "#9A4A7D", "#5E1D47", true],
  night: ["#2F2850", "#4C4378", "#231B38", true],
};

/** The camera: view x, y, width, height, then where the light falls: x, y, scale. */
export const CAMERAS = {
  post: [-75, -95, 460, 575, -66, 42, 1.36],
  story: [-75, -170, 404, 651, -56, -2, 1.55],
  share: [-590, -22, 956, 502, -190, 22, 1.5],
  hero: [-765, -14, 1157, 494, -230, 22, 1.5],
  email: [-285, 40, 880, 440, -205, 62, 1.35],
};

/** [panes, bars] */
const WINDOWS = {
  casement: ["M0 0H46V62H0Z M54 0H100V62H54Z M0 69H46V131H0Z M54 69H100V131H54Z", ""],
  fanlight: [
    "M0 52A50 50 0 0 1 100 52Z M0 59H46V131H0Z M54 59H100V131H54Z",
    "M50 52V0M50 52L14.6 16.6M50 52L85.4 16.6",
  ],
  moon: ["M50 0A62 62 0 1 1 49.9 0Z", "M-14 40H114M-14 84H114M28 0V124M72 0V124"],
  arch: [
    "M0 131V60C0 30 32 22 50 -4C68 22 100 30 100 60V131Z",
    "M33 43H67V77H33Z M50 36L74 60L50 84L26 60Z M50 -4V36M0 60H26M74 60H100M50 84V131",
  ],
  scallop: [
    "M0 131V60A26 26 0 0 1 5 34A28 28 0 0 1 24 14A32 32 0 0 1 50 -4A32 32 0 0 1 76 14A28 28 0 0 1 95 34A26 26 0 0 1 100 60V131Z",
    "M0 63H100M50 -4V131M50 63L10 26M50 63L90 26",
  ],
  frost: [
    "M0 0H46V52C38 46 30 58 20 54C12 51 8 58 0 54Z M54 0H100V55C92 50 84 58 74 53C66 49 60 56 54 52Z M0 69H46V121C36 114 28 127 18 122C10 118 6 125 0 122Z M54 69H100V123C90 116 82 126 72 121C64 117 60 124 54 120Z",
    "",
  ],
};

/**
 * @param {{ room: keyof typeof ROOMS, window: keyof typeof WINDOWS, format: keyof typeof CAMERAS, logo: string }} p
 *   `logo` is the label's SVG file, set level on the front of the linen.
 */
export function drawRoom({ room, window, format, logo }) {
  const [wall, light, shade, dark] = ROOMS[room];
  const [vx, vy, vw, vh, wx, wy, ws] = CAMERAS[format];
  const [panes, bars] = WINDOWS[window];
  const [top, lit, front] = dark ? ["#8F4B27", "#A75E36", "#6B3218"] : ["#C97B45", "#D9925C", "#8F4B27"];
  const x0 = vx - 10;
  const x1 = vx + vw + 10;
  const wide = format === "share" || format === "hero" || format === "email";
  const label = { width: 163, height: 38.7 };
  const inner = logo.replace(/^<svg[^>]*viewBox="([^"]*)"[^>]*>/, (_, box) => {
    const x = 7 + (300 - label.width) / 2;
    const y = 402 + (78 - label.height) / 2;
    return `<svg x="${x}" y="${y}" width="${label.width}" height="${label.height}" viewBox="${box}">`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}">
<path d="M${x0} ${vy - 10}H${x1}V${vy + vh + 10}H${x0}Z" fill="${wall}"/>
<g transform="matrix(${ws} 0 ${Math.round(ws * 34) / 100} ${ws} ${wx} ${wy})"><path d="${panes}" fill="${light}"/>${bars ? `<path d="${bars}" fill="none" stroke="${wall}" stroke-width="5"/>` : ""}</g>
<path d="M178 270V180Q182 130 228 126Q282 128 293 190Q297 232 293 270Z" fill="${shade}"/>
<path d="M${x0} 268H${x1}V402H${x0}Z" fill="${top}"/>
<path d="M${x0} 402V${wide ? 368 : 298}L${wide ? -160 : 52} ${wide ? 336 : 286}L120 330L40 364L-40 402Z" fill="${lit}"/>
<path d="M${x0} 402H${x1}V${vy + vh + 10}H${x0}Z" fill="${front}"/>
<path d="M${x0} 268H${x1}M${x0} 402H${x1}" fill="none" stroke="${INK}" stroke-width="2.4"/>
<path d="M16 330q54-12 134-8 80-6 144 8l12 72H8q-1-40 8-72" fill="#EBDDC4"/>
<path d="M16 330q54-12 110-9l-14 53q-52 8-102 6-1-28 6-50" fill="#F7EEDC"/>
<path d="M232 320q34 2 62 10l12 72h-44q-10-46-30-82" fill="#CFBC9A"/>
<path d="M107 357a60 10 0 1 0 120 0 60 10 0 1 0-120 0" fill="#C9B590"/>
<path d="M8 402H306L314 640H0Z" fill="#E2D2B2"/>
<path d="M262 402H306L314 640H274Z" fill="#CFBC9A"/>
<path d="M96 322q8 30 3 80M232 320q20 36 30 82M262 402L274 640" fill="none" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/>
<path d="M16 330q54-12 134-8 80-6 144 8l12 72L314 640H0L8 402q-1-40 8-72ZM8 402H306" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
${inner.trim()}
</svg>
`;
}
