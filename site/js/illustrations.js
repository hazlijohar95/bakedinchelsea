// Hand-drawn illustrations: a flat colour layer, then an ink line layer drawn slightly off-register.
// Every function returns an SVG string so pages and the preview script share one source.
// Three grids keep the line near 2 CSS pixels: scenes (260x220, line 4) from 110px wide, spots (120, line 3.6) from 56px,
// glyphs (32, line 2) from 24px.

const INK = "#1A1714";
const C = {
  berrySoft: "#F6B7C6",
  sponge: "#F2C67E",
  choc: "#6B3A2A",
  berry: "#EE6A8C",
  cherry: "#D2232A",
  cream: "#FFF6EA",
  sage: "#B9CDB0",
  oat: "#EFE8DC",
  sky: "#C9D3E6",
};
const OFF = "translate(5 4)";

const line = (d, w = 4) =>
  `<path class="ln" d="${d}" pathLength="1" fill="none" stroke="${INK}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;

/* ---------- mascot: a little layer-cake slice ---------- */

const FACES = {
  happy: `
    <g class="m-eyes">
      <ellipse cx="103" cy="150" rx="4.6" ry="6.4" fill="${INK}"/>
      <ellipse cx="139" cy="150" rx="4.6" ry="6.4" fill="${INK}"/>
      <circle cx="104.6" cy="147.6" r="1.6" fill="#fff"/>
      <circle cx="140.6" cy="147.6" r="1.6" fill="#fff"/>
    </g>
    ${line("M113 162 q8 8 16 0", 3.6)}`,
  sleep: `
    ${line("M97 151 q6 5 12 0", 3.4)}
    ${line("M133 151 q6 5 12 0", 3.4)}
    ${line("M116 164 q5 3 10 0", 3.2)}
    <g class="m-zzz" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
      <path d="M206 52 h12 l-12 13 h12"/>
      <path d="M222 28 h9 l-9 10 h9"/>
    </g>`,
  wow: `
    <g class="m-eyes">
      <circle cx="103" cy="149" r="6.5" fill="#fff" stroke="${INK}" stroke-width="3.4"/>
      <circle cx="139" cy="149" r="6.5" fill="#fff" stroke="${INK}" stroke-width="3.4"/>
      <circle cx="104" cy="150" r="3" fill="${INK}"/>
      <circle cx="140" cy="150" r="3" fill="${INK}"/>
    </g>
    <ellipse cx="121" cy="166" rx="5" ry="6" fill="${INK}"/>`,
};

const ARMS = {
  wave: {
    left: line("M71 168 q-16 6 -24 20"),
    leftHand: `<circle cx="45" cy="191" r="6.5" fill="${C.cream}" stroke="${INK}" stroke-width="3.6"/>`,
    right: `<g class="m-wave">${line("M199 150 q18 -8 22 -30")}<circle cx="222" cy="116" r="6.5" fill="${C.cream}" stroke="${INK}" stroke-width="3.6"/></g>`,
  },
  point: {
    left: line("M71 168 q-16 6 -24 20"),
    leftHand: `<circle cx="45" cy="191" r="6.5" fill="${C.cream}" stroke="${INK}" stroke-width="3.6"/>`,
    right: `<g class="m-point">${line("M199 156 q20 -2 34 -10")}<circle cx="236" cy="144" r="6.5" fill="${C.cream}" stroke="${INK}" stroke-width="3.6"/></g>`,
  },
  cheer: {
    left: `<g class="m-cheer-l">${line("M71 160 q-18 -8 -22 -30")}</g>`,
    leftHand: `<circle cx="48" cy="126" r="6.5" fill="${C.cream}" stroke="${INK}" stroke-width="3.6"/>`,
    right: `<g class="m-wave">${line("M199 150 q18 -8 22 -30")}<circle cx="222" cy="116" r="6.5" fill="${C.cream}" stroke="${INK}" stroke-width="3.6"/></g>`,
  },
  rest: {
    left: line("M71 168 q-14 8 -18 22"),
    leftHand: `<circle cx="52" cy="193" r="6.5" fill="${C.cream}" stroke="${INK}" stroke-width="3.6"/>`,
    right: `${line("M199 158 q14 8 16 22")}<circle cx="216" cy="183" r="6.5" fill="${C.cream}" stroke="${INK}" stroke-width="3.6"/>`,
  },
};

export function mascot({
  pose = "wave",
  face = "happy",
  title = "Baked in Chelsea mascot, a little slice of layer cake",
} = {}) {
  const arms = ARMS[pose] ?? ARMS.wave;
  return `
<svg class="mascot mascot--${pose}" viewBox="0 0 250 260" role="img" aria-label="${title}" xmlns="http://www.w3.org/2000/svg">
  <g class="m-body">
    <g class="m-fill" transform="${OFF}">
      <path d="M72 112 L170 110 L172 208 Q122 213 74 209 Z" fill="${C.sponge}"/>
      <path d="M170 110 L199 86 L201 184 L172 208 Z" fill="#E0AE62"/>
      <path d="M72 112 L102 88 L199 86 L170 110 Z" fill="${C.choc}"/>
      <path d="M73 112 L170 110 L170 122 Q164 136 158 122 Q150 118 140 124 Q133 140 126 124 Q112 117 100 125 Q93 136 87 124 Q80 118 73 122 Z" fill="${C.choc}"/>
      <path d="M74 183 Q122 178 171 182 L171 192 Q122 188 74 193 Z" fill="${C.berry}"/>
      <circle cx="146" cy="70" r="14" fill="${C.cherry}"/>
      <ellipse cx="91" cy="165" rx="8" ry="5" fill="${C.berry}" opacity=".85"/>
      <ellipse cx="151" cy="165" rx="8" ry="5" fill="${C.berry}" opacity=".85"/>
    </g>
    <g class="m-line">
      ${line("M73 111 L171 109 L172 207 Q122 212 74 208 Z")}
      ${line("M171 109 L199 86 L200 183 L172 207")}
      ${line("M73 111 L102 88 L199 86")}
      ${line("M73 121 Q80 117 87 123 Q93 135 100 124 Q112 116 126 123 Q133 139 140 123 Q150 117 158 121 Q164 135 170 121", 3.4)}
      ${line("M74 182 Q122 177 171 181", 3.2)}
      ${line("M74 193 Q122 188 171 191", 3.2)}
      ${line("M171 121 Q185 112 199 98", 3)}
      ${line("M172 182 Q186 172 200 160", 3)}
      <circle cx="141" cy="66" r="13.5" fill="none" stroke="${INK}" stroke-width="4"/>
      ${line("M135 60 q3 -4 7 -4", 3)}
      ${line("M142 53 q3 -18 18 -26", 3.6)}
      <path d="M160 27 q12 -8 20 2 q-11 8 -20 -2 Z" fill="${C.sage}" stroke="${INK}" stroke-width="3.2" stroke-linejoin="round"/>
      ${line("M104 209 L102 230", 4)}
      ${line("M146 209 L148 228", 4)}
      <ellipse cx="97" cy="233" rx="10" ry="5.5" fill="${INK}"/>
      <ellipse cx="154" cy="231" rx="10" ry="5.5" fill="${INK}"/>
      ${arms.left}${arms.leftHand}${arms.right}
    </g>
    <g class="m-face">${FACES[face] ?? FACES.happy}</g>
  </g>
</svg>`;
}

/* ---------- spot illustrations ---------- */

const spot = (name, label, fill, ink) => `
<svg class="spot spot--${name}" viewBox="0 0 120 120" role="img" aria-label="${label}" xmlns="http://www.w3.org/2000/svg">
  <g class="s-fill" transform="${OFF}">${fill}</g>
  <g class="s-ink">${ink}</g>
</svg>`;

const ring = (cx, cy, r, w = 3.6) =>
  `<circle class="ln" cx="${cx}" cy="${cy}" r="${r}" pathLength="1" fill="none" stroke="${INK}" stroke-width="${w}"/>`;

export const spots = {
  calendar: () =>
    spot(
      "calendar",
      "Calendar",
      `<rect x="20" y="28" width="80" height="70" rx="6" fill="${C.berry}"/>`,
      `${line("M20 30 h80 v68 h-80 Z", 3.6)}${line("M20 48 h80", 3.6)}${line("M40 20 v16 M80 20 v16", 3.6)}
     ${line("M44 66 l10 10 l22 -20", 4)}`,
    ),
  pin: () =>
    spot(
      "pin",
      "Location",
      `<path d="M60 108 C40 80 30 66 30 50 a30 30 0 0 1 60 0 c0 16 -10 30 -30 58 Z" fill="${C.sage}"/>`,
      `${line("M60 106 C40 78 30 64 30 48 a30 30 0 0 1 60 0 c0 16 -10 30 -30 58 Z", 3.6)}<circle cx="60" cy="48" r="10" fill="none" stroke="${INK}" stroke-width="3.6"/>`,
    ),
  slice: () =>
    spot(
      "slice",
      "A single slice",
      `<path d="M18 74 L98 56 L100 92 L20 100 Z" fill="${C.sponge}"/><path d="M18 74 L60 40 L98 56 Z" fill="${C.choc}"/>`,
      `${line("M18 72 L98 54 L100 90 L20 98 Z", 3.6)}${line("M18 72 L58 38 L98 54", 3.6)}${line("M19 84 Q60 74 99 70", 3)}
     <circle cx="60" cy="30" r="7" fill="${C.cherry}" stroke="${INK}" stroke-width="3.2"/>${line("M60 23 q2 -9 9 -12", 3)}`,
    ),
  clock: () =>
    spot(
      "clock",
      "Clock",
      `<circle cx="60" cy="62" r="40" fill="${C.sky}"/>`,
      `<circle cx="60" cy="60" r="40" fill="none" stroke="${INK}" stroke-width="3.6"/>${line("M60 34 v28 l18 10", 4)}`,
    ),
  coffee: () =>
    spot(
      "coffee",
      "Coffee cup",
      `<path d="M24 46 h60 l-6 52 h-48 Z" fill="${C.oat}"/><path d="M24 46 h60 v10 h-60 Z" fill="${C.choc}"/>`,
      `${line("M24 44 h60 l-6 52 h-48 Z", 3.6)}${line("M84 56 q16 0 14 16 q-2 12 -18 10", 3.6)}${line("M44 34 q-6 -8 0 -16 M58 32 q-6 -8 0 -16", 3)}`,
    ),
  gelato: () =>
    spot(
      "gelato",
      "Gelato cone",
      `<circle cx="60" cy="42" r="24" fill="${C.berry}"/><path d="M38 54 L60 108 L82 54 Z" fill="${C.sponge}"/>`,
      `<path d="M37 50 a24 24 0 1 1 46 0" fill="none" stroke="${INK}" stroke-width="3.6" stroke-linecap="round"/>
     ${line("M36 52 L58 106 L84 52 Z", 3.6)}${line("M46 66 l22 16 M54 84 l12 -18", 3)}`,
    ),
};

/* ---------- hero scene: cake stand with a naked layer cake ---------- */

export function cakeStand() {
  return `
<svg class="stand" viewBox="0 0 320 300" role="img" aria-label="Illustration of a naked layer cake on a cake stand" xmlns="http://www.w3.org/2000/svg">
  <g transform="translate(7 5)">
    <ellipse cx="160" cy="212" rx="132" ry="18" fill="${C.oat}"/>
    <path d="M70 92 h180 v104 Q160 210 70 196 Z" fill="${C.choc}"/>
    <path d="M70 124 Q160 132 250 124 v14 Q160 146 70 138 Z" fill="${C.cream}"/>
    <path d="M70 164 Q160 172 250 164 v14 Q160 186 70 178 Z" fill="${C.cream}"/>
    <ellipse cx="160" cy="92" rx="90" ry="20" fill="${C.cream}"/>
    <circle cx="120" cy="80" r="11" fill="${C.cherry}"/><circle cx="150" cy="74" r="11" fill="${C.cherry}"/>
    <circle cx="182" cy="78" r="11" fill="${C.cherry}"/><circle cx="206" cy="88" r="10" fill="${C.berry}"/>
    <path d="M136 230 h48 l14 44 h-76 Z" fill="${C.sky}"/>
  </g>
  <g>
    ${line("M28 212 Q160 240 292 212", 4)}
    ${line("M28 212 Q160 190 292 212", 4)}
    ${line("M136 226 L124 270 M184 226 L196 270", 4)}
    ${line("M104 272 Q160 284 216 272", 4)}
    ${line("M70 92 L70 196 Q160 214 250 196 L250 92", 4)}
    <ellipse cx="160" cy="92" rx="90" ry="20" fill="none" stroke="${INK}" stroke-width="4"/>
    ${line("M70 124 Q160 134 250 124 M70 138 Q160 148 250 138", 3.2)}
    ${line("M70 164 Q160 174 250 164 M70 178 Q160 188 250 178", 3.2)}
    ${line("M96 100 q0 18 6 22 M140 108 q-2 14 4 22 M196 106 q2 16 -4 20 M232 98 q4 14 0 20", 3)}
    <circle cx="117" cy="76" r="11" fill="none" stroke="${INK}" stroke-width="3.6"/>
    <circle cx="147" cy="70" r="11" fill="none" stroke="${INK}" stroke-width="3.6"/>
    <circle cx="179" cy="74" r="11" fill="none" stroke="${INK}" stroke-width="3.6"/>
    <circle cx="203" cy="84" r="10" fill="none" stroke="${INK}" stroke-width="3.6"/>
    ${line("M117 65 q2 -14 12 -20 M147 59 q-2 -16 8 -24 M179 63 q4 -12 14 -16", 3.2)}
  </g>
</svg>`;
}

/* ---------- decorative squiggle ---------- */

export function squiggle(color = C.berry) {
  return `<svg class="squiggle" viewBox="0 0 220 24" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M4 14 q14 -14 28 0 t28 0 t28 0 t28 0 t28 0 t28 0 t28 0" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round"/></svg>`;
}

/* ---------- story chapters: drawn as you read ---------- */
// Each scene has a fill layer (.s-fill, off-register) and an ink layer (.s-ink) the page draws stroke by stroke.

const scene = (name, label, fill, ink, viewBox = "0 0 260 220") => `
<svg class="scene scene--${name}" viewBox="${viewBox}" role="img" aria-label="${label}" xmlns="http://www.w3.org/2000/svg">
  <g class="s-fill" transform="${OFF}">${fill}</g>
  <g class="s-ink">${ink}</g>
</svg>`;

const dot = (cx, cy, r = 2.4) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${INK}"/>`;

export const chapters = {
  spoon: () =>
    scene(
      "spoon",
      "A mixing bowl and a wooden spoon",
      `<path d="M34 110 h192 q-8 78 -96 78 q-88 0 -96 -78 Z" fill="${C.sky}"/>
     <path d="M48 112 q40 -16 82 -4 q44 -14 82 2 v6 h-164 Z" fill="${C.cream}"/>
     <rect x="176" y="62" width="34" height="26" rx="3" fill="${C.sponge}"/>`,
      `${line("M30 108 h200")}
     ${line("M36 110 q8 76 94 78 q86 -2 94 -78")}
     ${line("M50 108 q40 -16 80 -4 q44 -14 82 2", 3.2)}
     ${line("M104 96 L64 24", 6)}
     <ellipse class="ln" cx="108" cy="102" rx="13" ry="8" transform="rotate(-30 108 102)" pathLength="1" fill="${C.sponge}" stroke="${INK}" stroke-width="3.6"/>
     ${line("M176 62 h34 v26 h-34 Z M176 62 l8 -8 h34 l-8 8 M218 54 v26 l-8 8", 3.2)}
     ${dot(150, 70)}${dot(160, 60)}${dot(142, 56)}${dot(168, 74)}${dot(156, 82, 2)}
     ${line("M20 206 h220", 3)}`,
    ),

  townhouse: () =>
    scene(
      "townhouse",
      "A pastel terraced house in Chelsea",
      `<rect x="50" y="46" width="160" height="150" fill="${C.berrySoft}"/>
     <path d="M110 196 v-62 a20 20 0 0 1 40 0 v62 Z" fill="${C.sage}"/>
     <rect x="66" y="66" width="34" height="40" fill="${C.cream}"/><rect x="160" y="66" width="34" height="40" fill="${C.cream}"/>`,
      `${line("M50 196 V46 H210 V196")}
     ${line("M42 46 H218 M46 38 H214", 3.4)}
     ${line("M110 196 v-62 a20 20 0 0 1 40 0 v62", 3.6)}
     ${line("M114 132 a16 16 0 0 1 32 0 M130 116 v16 M118 122 l12 10 l12 -10", 2.6)}
     ${dot(142, 168, 3)}
     ${line("M66 66 h34 v40 h-34 Z M83 66 v40 M66 86 h34", 3.2)}
     ${line("M160 66 h34 v40 h-34 Z M177 66 v40 M160 86 h34", 3.2)}
     ${line("M66 140 h28 v34 h-28 Z M166 140 h28 v34 h-28 Z", 3.2)}
     ${line("M100 196 h60 v8 h-60 Z M94 204 h72 v8 h-72 Z", 3)}
     ${line("M20 212 h220", 3)}
     ${line("M232 212 V120 M224 120 h16 l-4 -14 h-8 Z", 3.2)}`,
    ),

  boxes: () =>
    scene(
      "boxes",
      "A stack of ribboned cake boxes",
      `<rect x="60" y="138" width="140" height="58" fill="${C.cream}"/>
     <rect x="72" y="90" width="116" height="48" fill="${C.oat}"/>
     <rect x="86" y="50" width="88" height="40" fill="${C.cream}"/>
     <rect x="124" y="50" width="12" height="146" fill="${C.berry}"/>`,
      `${line("M60 138 h140 v58 h-140 Z")}
     ${line("M72 90 h116 v48 h-116 Z")}
     ${line("M86 50 h88 v40 h-88 Z")}
     ${line("M124 50 v146 M136 50 v146", 3)}
     ${line("M130 50 q-22 -26 -30 -8 q-4 12 30 8 q22 -26 30 -8 q4 12 -30 8", 3.4)}
     ${line("M128 52 q-8 10 -16 12 M132 52 q8 10 16 12", 3)}
     ${line("M20 204 h220", 3)}
     ${line("M214 70 l6 -6 M222 84 h9 M212 56 l-2 -9", 3)}`,
    ),

  naked: () =>
    scene(
      "naked",
      "A naked layer cake finished with fresh flowers",
      `<path d="M60 92 h140 v86 q-70 14 -140 0 Z" fill="${C.sponge}"/>
     <path d="M60 120 q70 8 140 0 v12 q-70 8 -140 0 Z M60 152 q70 8 140 0 v12 q-70 8 -140 0 Z" fill="${C.cream}"/>
     <circle cx="104" cy="80" r="14" fill="${C.berry}"/><circle cx="150" cy="74" r="16" fill="${C.berrySoft}"/><circle cx="182" cy="84" r="11" fill="${C.berry}"/>
     <ellipse cx="128" cy="86" rx="12" ry="7" fill="${C.sage}"/>`,
      `${line("M60 92 v86 q70 14 140 0 v-86")}
     <ellipse class="ln" cx="130" cy="92" rx="70" ry="12" pathLength="1" fill="none" stroke="${INK}" stroke-width="4"/>
     ${line("M60 120 q70 8 140 0 M60 132 q70 8 140 0 M60 152 q70 8 140 0 M60 164 q70 8 140 0", 3)}
     ${line("M92 76 a12 12 0 1 1 22 6 a12 12 0 1 1 -22 -6 M103 78 m-3 0 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0", 3.2)}
     ${line("M136 70 a14 14 0 1 1 26 8 a14 14 0 1 1 -26 -8 M146 72 m-4 0 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0", 3.2)}
     ${line("M172 82 a10 10 0 1 1 18 4 a10 10 0 1 1 -18 -4", 3.2)}
     ${line("M118 86 q10 -10 22 0 q-10 8 -22 0", 3)}
     ${line("M36 196 q94 18 188 0", 3.4)}`,
    ),

  chelsea: () =>
    scene(
      "chelsea",
      "Dark chocolate and fresh strawberries",
      `<path d="M56 100 h148 v80 q-74 12 -148 0 Z" fill="${C.choc}"/>
     <path d="M84 78 q12 -18 26 0 q2 18 -13 26 q-15 -8 -13 -26 Z" fill="${C.cherry}"/>
     <path d="M124 70 q14 -20 30 0 q2 20 -15 30 q-17 -10 -15 -30 Z" fill="${C.cherry}"/>
     <path d="M162 80 q12 -18 26 0 q2 18 -13 26 q-15 -8 -13 -26 Z" fill="${C.cherry}"/>`,
      `${line("M56 100 v80 q74 12 148 0 v-80")}
     <ellipse class="ln" cx="130" cy="100" rx="74" ry="12" pathLength="1" fill="none" stroke="${INK}" stroke-width="4"/>
     ${line("M74 108 q2 18 -2 28 M108 112 q2 22 0 32 M150 112 q-2 16 2 26 M186 108 q2 14 -2 22", 3)}
     ${line("M82 76 q12 -18 26 0 q2 18 -13 26 q-15 -8 -13 -26 Z", 3.4)}
     ${line("M122 68 q14 -20 30 0 q2 20 -15 30 q-17 -10 -15 -30 Z", 3.4)}
     ${line("M160 78 q12 -18 26 0 q2 18 -13 26 q-15 -8 -13 -26 Z", 3.4)}
     ${line("M88 66 l7 6 l7 -6 M128 56 l9 8 l9 -8 M166 68 l7 6 l7 -6", 3)}
     ${dot(92, 84, 1.8)}${dot(100, 90, 1.8)}${dot(134, 78, 1.8)}${dot(142, 86, 1.8)}${dot(170, 86, 1.8)}${dot(178, 92, 1.8)}
     ${line("M206 58 l14 -22 l10 20 Z M40 70 l16 -16 l6 20 Z", 3.2)}
     ${line("M30 196 q100 16 200 0", 3.4)}`,
    ),

  stall: () => `
<svg class="scene scene--stall" viewBox="0 0 300 230" role="img" aria-label="The pop-up counter, with the mascot waiting beside it" xmlns="http://www.w3.org/2000/svg">
  <g class="s-fill" transform="${OFF}">
    <rect x="96" y="120" width="180" height="84" fill="${C.oat}"/>
    <rect x="112" y="70" width="148" height="50" fill="${C.sky}" opacity=".7"/>
    <circle cx="146" cy="104" r="12" fill="${C.choc}"/><circle cx="186" cy="104" r="12" fill="${C.berry}"/><circle cx="226" cy="104" r="12" fill="${C.sponge}"/>
  </g>
  <g class="s-ink">
    ${line("M96 120 h180 v84 h-180 Z")}
    ${line("M112 120 V70 h148 v50")}
    ${line("M112 94 h148", 2.6)}
    ${line("M134 104 a12 12 0 0 1 24 0 M174 104 a12 12 0 0 1 24 0 M214 104 a12 12 0 0 1 24 0", 3.2)}
    ${line("M120 140 h140 M120 160 h140 M120 180 h140", 2.4)}
    ${line("M10 212 h280", 3)}
  </g>
  <svg x="0" y="96" width="110" height="114" viewBox="0 0 250 260">${mascot({ pose: "wave" })
    .replace(/^[\s\S]*?<g class="m-body">/, '<g class="m-body">')
    .replace(/<\/svg>\s*$/, "")}</svg>
</svg>`,
};

const BOW = "M60 40 q-19 -23 -27 -9 q-4 11 27 9 q19 -23 27 -9 q4 11 -27 9";
const SPARK = "M100 16 v10 M95 21 h10 M16 30 v8 M12 34 h8";

/* ---------- how it works: choose a cake, pick a day, collect ---------- */

export const steps = {
  cake: () =>
    spot(
      "cake",
      "A layer cake on a stand",
      `<path d="M12 86 Q60 102 108 86 Q60 74 12 86 Z" fill="${C.cream}"/>
     <path d="M28 44 h64 v36 q-32 9 -64 0 Z" fill="${C.sponge}"/>
     <path d="M28 57 q32 9 64 0 v8 q-32 9 -64 0 Z" fill="${C.cream}"/>
     <ellipse cx="60" cy="44" rx="32" ry="8" fill="${C.choc}"/>
     <circle cx="62" cy="31" r="7" fill="${C.cherry}"/>
     <path d="M51 95 h18 l5 12 h-28 Z" fill="${C.sky}"/>`,
      `${line("M28 44 v36 q32 9 64 0 v-36", 3.6)}
     <ellipse class="ln" cx="60" cy="44" rx="32" ry="8" pathLength="1" fill="none" stroke="${INK}" stroke-width="3.6"/>
     ${line("M28 57 q32 9 64 0 M28 65 q32 9 64 0", 2.8)}
     ${line("M38 50 q0 5 3 6 M81 50 q1 5 -2 6", 2.6)}
     ${ring(60, 29, 7, 3.2)}${line("M61 22 q2 -10 10 -13", 3)}
     ${line("M12 86 q8 -3 16 -4 M108 86 q-8 -3 -16 -4", 3.4)}${line("M12 86 Q60 102 108 86", 3.6)}
     ${line("M53 97 L50 106 M67 97 L70 106", 3.4)}${line("M40 108 Q60 112 80 108", 3.4)}`,
    ),

  day: () =>
    spot(
      "day",
      "A calendar with one day circled",
      `<rect x="18" y="26" width="84" height="74" rx="9" fill="${C.cream}"/>
     <path d="M18 46 v-11 a9 9 0 0 1 9 -9 h66 a9 9 0 0 1 9 9 v11 Z" fill="${C.berry}"/>
     <circle cx="73" cy="80" r="10" fill="${C.sponge}"/>`,
      `${line("M27 26 h66 a9 9 0 0 1 9 9 v56 a9 9 0 0 1 -9 9 h-66 a9 9 0 0 1 -9 -9 v-56 a9 9 0 0 1 9 -9 Z", 3.6)}
     ${line("M18 46 h84", 3.6)}${line("M42 17 v15 M78 17 v15", 3.6)}
     ${dot(36, 62)}${dot(54, 62)}${dot(72, 62)}${dot(90, 62)}${dot(36, 80)}${dot(54, 80)}${dot(90, 80)}
     ${line("M63 78 a9.5 9.5 0 1 1 3 7", 3)}${line("M68 78 l3 3.5 l6 -7", 3)}`,
    ),

  bag: () =>
    spot(
      "bag",
      "A paper bag with a cake inside",
      `<path d="M28 46 h64 l6 56 h-76 Z" fill="${C.sponge}"/>
     <path d="M60 86 q-15 -10 -8 -18 q5 -4 8 3 q3 -7 8 -3 q7 8 -8 18 Z" fill="${C.berry}"/>`,
      `${line("M28 46 h64 l6 56 h-76 Z", 3.6)}
     ${line("M46 46 q0 -24 14 -24 q14 0 14 24", 3.6)}
     ${line("M28 46 l10 9 h44 l10 -9", 2.8)}
     ${line("M60 84 q-15 -10 -8 -18 q5 -4 8 3 q3 -7 8 -3 q7 8 -8 18 Z", 3)}`,
    ),
};

/* ---------- order tracker: one drawing per stage, CSS decides done, current or upcoming ---------- */

export const stages = {
  paid: () =>
    spot(
      "paid",
      "A receipt with a tick",
      `<path d="M32 16 h56 v84 l-9.3 -7 l-9.3 7 l-9.4 -7 l-9.3 7 l-9.3 -7 l-9.4 7 Z" fill="${C.cream}"/>
     <circle cx="60" cy="66" r="17" fill="${C.sage}"/>`,
      `${line("M32 16 h56 v84 l-9.3 -7 l-9.3 7 l-9.4 -7 l-9.3 7 l-9.3 -7 l-9.4 7 Z", 3.6)}
     ${line("M43 30 h34 M43 40 h20", 3)}
     ${line("M50 66 l8 8 l14 -17", 4)}`,
    ),

  baking: () =>
    spot(
      "baking",
      "A cake rising in the oven",
      `<rect x="20" y="24" width="80" height="76" rx="9" fill="${C.sky}"/>
     <rect x="32" y="52" width="56" height="36" rx="6" fill="${C.sponge}"/>
     <path d="M47 82 v-9 q13 -9 26 0 v9 Z" fill="${C.choc}"/>`,
      `${line("M29 24 h62 a9 9 0 0 1 9 9 v58 a9 9 0 0 1 -9 9 h-62 a9 9 0 0 1 -9 -9 v-58 a9 9 0 0 1 9 -9 Z", 3.6)}
     ${line("M20 42 h80", 3.2)}
     ${ring(34, 33, 3.2, 2.8)}${ring(47, 33, 3.2, 2.8)}${line("M68 33 h18", 3)}
     ${line("M38 52 h44 a6 6 0 0 1 6 6 v24 a6 6 0 0 1 -6 6 h-44 a6 6 0 0 1 -6 -6 v-24 a6 6 0 0 1 6 -6 Z", 3.2)}
     ${line("M47 82 v-9 q13 -9 26 0 v9", 3)}${line("M42 82 h36", 3)}
     ${line("M46 15 q-4 -4 0 -8 M60 15 q-4 -4 0 -8 M74 15 q-4 -4 0 -8", 2.8)}
     ${line("M32 100 v6 M88 100 v6", 3.4)}`,
    ),

  ready: () =>
    spot(
      "ready",
      "A cake box tied with a ribbon",
      `<rect x="22" y="52" width="76" height="48" fill="${C.cream}"/>
     <rect x="17" y="40" width="86" height="12" rx="2" fill="${C.berrySoft}"/>
     <rect x="54" y="40" width="12" height="60" fill="${C.berry}"/>
     <path d="${BOW} Z" fill="${C.berry}"/>`,
      `${line("M22 52 v48 h76 v-48", 3.6)}${line("M17 40 h86 v12 h-86 Z", 3.6)}
     ${line("M54 40 v60 M66 40 v60", 3)}
     ${line(BOW, 3.4)}${line("M56 41 q-6 9 -13 10 M64 41 q6 9 13 10", 2.8)}
     ${line(SPARK, 2.8)}`,
    ),

  collected: () =>
    spot(
      "collected",
      "A slice of cake on a plate, with a fork",
      `<ellipse cx="50" cy="90" rx="40" ry="11" fill="${C.sky}"/>
     <path d="M24 68 L72 58 L74 80 L26 86 Z" fill="${C.sponge}"/>
     <path d="M24 68 L48 48 L72 58 Z" fill="${C.choc}"/>
     <circle cx="50" cy="40" r="5.5" fill="${C.cherry}"/>`,
      `<ellipse class="ln" cx="50" cy="90" rx="40" ry="11" pathLength="1" fill="none" stroke="${INK}" stroke-width="3.4"/>
     ${line("M24 68 L72 58 L74 80 L26 86 Z", 3.6)}${line("M24 68 L48 48 L72 58", 3.6)}
     ${line("M25 77 Q50 71 73 69", 2.8)}
     ${ring(48, 38, 5.5, 3)}${line("M49 32 q2 -8 8 -10", 2.8)}
     ${line("M100 60 v38", 3.6)}${line("M93 34 v14 q0 10 7 10 q7 0 7 -10 v-14 M100 34 v14", 3)}`,
    ),
};

/* ---------- info page headers ---------- */

export const topics = {
  faq: () =>
    spot(
      "faq",
      "A speech bubble with a question mark",
      `<path d="M24 22 h72 a10 10 0 0 1 10 10 v36 a10 10 0 0 1 -10 10 h-36 l-17 17 v-17 h-9 a10 10 0 0 1 -10 -10 v-36 a10 10 0 0 1 10 -10 Z" fill="${C.sky}"/>`,
      `${line("M24 22 h72 a10 10 0 0 1 10 10 v36 a10 10 0 0 1 -10 10 h-36 l-17 17 v-17 h-9 a10 10 0 0 1 -10 -10 v-36 a10 10 0 0 1 10 -10 Z", 3.6)}
     ${line("M50 43 q0 -10 10 -10 q10 0 10 9 q0 7 -10 9 v5", 4)}${dot(60, 66, 2.8)}`,
    ),

  contact: () =>
    spot(
      "contact",
      "An envelope sealed with a heart",
      `<rect x="15" y="32" width="90" height="60" rx="7" fill="${C.cream}"/>
     <path d="M16 36 L60 66 L104 36 v-1 a4 4 0 0 0 -4 -3 h-80 a4 4 0 0 0 -4 3 Z" fill="${C.berrySoft}"/>
     <path d="M60 80 q-15 -10 -8 -18 q5 -4 8 3 q3 -7 8 -3 q7 8 -8 18 Z" fill="${C.berry}"/>`,
      `${line("M22 32 h76 a7 7 0 0 1 7 7 v46 a7 7 0 0 1 -7 7 h-76 a7 7 0 0 1 -7 -7 v-46 a7 7 0 0 1 7 -7 Z", 3.6)}
     ${line("M17 37 L50 60 M70 60 L103 37", 3.2)}
     ${line("M60 78 q-15 -10 -8 -18 q5 -4 8 3 q3 -7 8 -3 q7 8 -8 18 Z", 3)}
     ${line("M17 88 l22 -17 M103 88 l-22 -17", 2.6)}`,
    ),

  terms: () =>
    spot(
      "terms",
      "A short list with two ticks",
      `<path d="M28 14 h44 l20 20 v72 h-64 Z" fill="${C.cream}"/>
     <path d="M72 14 v20 h20 Z" fill="${C.oat}"/>
     <circle cx="80" cy="88" r="11" fill="${C.sponge}"/>`,
      `${line("M28 14 h44 l20 20 v72 h-64 Z", 3.6)}${line("M72 14 v20 h20", 3.2)}
     ${line("M38 48 l4 4.5 l8 -9 M58 48 h22", 3)}
     ${line("M38 66 l4 4.5 l8 -9 M58 66 h22", 3)}
     ${line("M38 86 h20", 3)}
     ${ring(78, 86, 10, 3)}${line("M73 95 l-3 12 l8 -5 l8 5 l-3 -12", 2.8)}`,
    ),

  refunds: () =>
    spot(
      "refunds",
      "A banknote with an arrow going back",
      `<rect x="16" y="50" width="78" height="44" rx="6" fill="${C.sage}"/>
     <circle cx="55" cy="72" r="11" fill="${C.cream}"/>`,
      `${line("M22 50 h66 a6 6 0 0 1 6 6 v32 a6 6 0 0 1 -6 6 h-66 a6 6 0 0 1 -6 -6 v-32 a6 6 0 0 1 6 -6 Z", 3.6)}
     ${ring(55, 72, 11, 3.2)}${line("M27 61 h6 M77 83 h6", 3)}
     ${line("M104 64 q6 -40 -40 -44", 3.6)}${line("M75 12 l-12 8 l11 9", 3.6)}`,
    ),

  privacy: () =>
    spot(
      "privacy",
      "A padlock",
      `<rect x="27" y="52" width="66" height="52" rx="10" fill="${C.sponge}"/>
     <circle cx="60" cy="73" r="7" fill="${C.cream}"/>`,
      `${line("M37 52 h46 a10 10 0 0 1 10 10 v32 a10 10 0 0 1 -10 10 h-46 a10 10 0 0 1 -10 -10 v-32 a10 10 0 0 1 10 -10 Z", 3.6)}
     ${line("M41 52 v-14 a19 19 0 0 1 38 0 v14", 3.6)}
     ${ring(60, 72, 6, 3)}${line("M60 78 v11", 3.4)}`,
    ),

  allergens: () =>
    spot(
      "allergens",
      "A milk bottle, an egg and an ear of wheat",
      `<path d="M26 46 v-14 h18 v14 q8 6 8 17 v39 h-34 v-39 q0 -11 8 -17 Z" fill="${C.cream}"/>
     <path d="M18 68 h34 v16 h-34 Z" fill="${C.sky}"/>
     <path d="M80 60 q17 5 17 27 a17 17 0 0 1 -34 0 q0 -22 17 -27 Z" fill="${C.sponge}"/>`,
      `${line("M26 46 v-14 h18 v14 q8 6 8 17 v39 h-34 v-39 q0 -11 8 -17", 3.6)}${line("M26 39 h18", 3)}
     ${line("M18 68 h34 M18 84 h34", 2.8)}
     ${line("M80 60 q17 5 17 27 a17 17 0 0 1 -34 0 q0 -22 17 -27 Z", 3.6)}${line("M71 82 q1 -8 6 -12", 2.6)}
     ${line("M84 48 q4 -18 14 -32", 3)}
     ${line("M88 37 l-8 -5 M91 29 l-8 -5 M90 40 l9 -1 M94 31 l9 -1", 3)}`,
    ),
};

/* ---------- scenes: an empty box, and an idea for a custom cake ---------- */

export const scenes = {
  emptyBox: () =>
    scene(
      "empty-box",
      "An open cake box with nothing in it yet",
      `<path d="M74 112 L84 58 h92 L186 112 Z" fill="${C.oat}"/>
     <rect x="62" y="112" width="136" height="78" fill="${C.cream}"/>
     <path d="M62 112 L34 92 L50 80 L74 112 Z M198 112 L226 92 L210 80 L186 112 Z" fill="${C.berrySoft}"/>
     <path d="M24 196 q9 -14 20 -3 q9 9 19 -4" fill="none" stroke="${C.berry}" stroke-width="7" stroke-linecap="round"/>`,
      `${line("M62 112 h136 v78 h-136 Z")}
     ${line("M74 112 L84 58 h92 L186 112", 3.6)}
     ${line("M62 112 L34 92 L50 80 L74 112 M198 112 L226 92 L210 80 L186 112", 3.6)}
     <path d="M104 106 v-22 q26 -10 52 0 v22 M104 84 q26 10 52 0" fill="none" stroke="${INK}" stroke-width="3.6" stroke-linecap="round" stroke-dasharray="0.5 8"/>
     ${line("M20 194 q9 -14 20 -3 q9 9 19 -4", 3)}
     ${line("M222 150 l7 -5 M232 166 h9 M218 134 l-2 -8", 3)}
     ${line("M16 204 h228", 3)}`,
    ),

  sketch: () =>
    scene(
      "sketch",
      "A sketchbook with a cake drawn in it, a pencil and three colour swatches",
      `<rect x="46" y="30" width="124" height="158" rx="5" fill="${C.cream}"/>
     <rect x="70" y="124" width="76" height="30" fill="${C.berrySoft}"/>
     <rect x="86" y="96" width="44" height="28" fill="${C.sponge}"/>
     <circle cx="212" cy="52" r="13" fill="${C.berry}"/><circle cx="212" cy="88" r="13" fill="${C.sage}"/><circle cx="212" cy="124" r="13" fill="${C.sky}"/>
     <path d="M161 197 L222 162 L215 150 L154 185 Z" fill="${C.sponge}"/>
     <path d="M222 162 L232 156 L225 144 L215 150 Z" fill="${C.berry}"/>
     <path d="M142 200 L161 197 L154 185 Z" fill="${C.cream}"/>`,
      `${line("M51 30 h114 a5 5 0 0 1 5 5 v148 a5 5 0 0 1 -5 5 h-114 a5 5 0 0 1 -5 -5 v-148 a5 5 0 0 1 5 -5 Z")}
     ${line("M62 22 v16 M82 22 v16 M102 22 v16 M122 22 v16 M142 22 v16 M158 22 v16", 3)}
     ${line("M70 154 v-30 h76 v30 M86 124 v-28 h44 v28", 2.8)}
     ${line("M70 136 q6 6 13 0 q6 6 13 0 q6 6 12 0 q6 6 13 0 q6 6 12 0 q6 6 13 0", 2.4)}
     ${line("M62 154 h92", 2.8)}
     ${line("M108 96 v-12", 2.6)}${ring(108, 78, 5.5, 2.6)}
     ${line("M142 200 L161 197 L232 156 L225 144 L154 185 Z", 3.4)}${line("M161 197 L154 185 M222 162 L215 150", 3)}
     ${ring(210, 50, 13, 3.2)}${ring(210, 86, 13, 3.2)}${ring(210, 122, 13, 3.2)}
     ${line("M16 206 h228", 3)}`,
    ),
};

/* ---------- glyphs: for 20 to 32 CSS pixels, where a spot's line would go sub-pixel ---------- */

const glyph = (name, fill, ink) =>
  `<svg class="glyph glyph--${name}" viewBox="0 0 32 32" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><g transform="translate(1.3 1)">${fill}</g><g fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ink}</g></svg>`;

export const glyphs = {
  slice: () =>
    glyph(
      "slice",
      `<path d="M5 20 L26 15 L27 24 L6 27 Z" fill="${C.sponge}"/><path d="M5 20 L16 11 L26 15 Z" fill="${C.choc}"/><circle cx="16.4" cy="7.4" r="2.4" fill="${C.cherry}"/>`,
      `<path d="M5 20 L26 15 L27 24 L6 27 Z M5 20 L16 11 L26 15"/><path d="M5.6 23.6 Q16 20.4 26.4 19.6" stroke-width="1.5"/><circle cx="16" cy="7" r="2.4" stroke-width="1.7"/>`,
    ),
  pin: () =>
    glyph(
      "pin",
      `<path d="M16 28 C10 20 7 16.5 7 12.5 a9 9 0 0 1 18 0 c0 4 -3 7.5 -9 15.5 Z" fill="${C.sage}"/>`,
      `<path d="M16 28 C10 20 7 16.5 7 12.5 a9 9 0 0 1 18 0 c0 4 -3 7.5 -9 15.5 Z"/><circle cx="16" cy="12.5" r="3"/>`,
    ),
  lock: () =>
    glyph(
      "lock",
      `<rect x="7" y="14" width="18" height="13" rx="3.5" fill="${C.sponge}"/>`,
      `<rect x="7" y="14" width="18" height="13" rx="3.5"/><path d="M11 14 v-3.5 a5 5 0 0 1 10 0 v3.5 M16 19.5 v3"/>`,
    ),
  people: () =>
    glyph(
      "people",
      `<circle cx="12" cy="11" r="4" fill="${C.sponge}"/><circle cx="22" cy="12.5" r="3" fill="${C.berrySoft}"/>`,
      `<circle cx="12" cy="11" r="4"/><circle cx="22" cy="12.5" r="3"/><path d="M4 26 c0 -5 3.5 -8 8 -8 s8 3 8 8 M21 18.6 c4 -0.6 7 2 7 6.6"/>`,
    ),
  check: () =>
    glyph(
      "check",
      `<circle cx="16" cy="16" r="11" fill="${C.sage}"/>`,
      `<circle cx="16" cy="16" r="11"/><path d="M10.5 16.5 l4 4 l7.5 -8.5" stroke-width="2.4"/>`,
    ),
  heart: () =>
    glyph(
      "heart",
      `<path d="M16 27 C7 20.5 3.5 16 3.5 11 a6.2 6.2 0 0 1 12.5 -1.6 a6.2 6.2 0 0 1 12.5 1.6 c0 5 -3.5 9.5 -12.5 16 Z" fill="${C.berry}"/><circle cx="9.6" cy="17.2" r="1.6" fill="${C.berrySoft}"/><circle cx="22.4" cy="17.2" r="1.6" fill="${C.berrySoft}"/>`,
      `<path d="M16 27 C7 20.5 3.5 16 3.5 11 a6.2 6.2 0 0 1 12.5 -1.6 a6.2 6.2 0 0 1 12.5 1.6 c0 5 -3.5 9.5 -12.5 16 Z"/><path d="M12 13.4 v0.6 M20 13.4 v0.6" stroke-width="2.6"/><path d="M13.6 17.4 q2.4 2.2 4.8 0" stroke-width="1.7"/><path d="M7.4 9.6 q1 -2.4 3.4 -2.6" stroke="#fff" stroke-width="1.6"/>`,
    ),
  sparkle: () =>
    glyph(
      "sparkle",
      `<path d="M13 4 C14 11 16 13 23 14 C16 15 14 17 13 24 C12 17 10 15 3 14 C10 13 12 11 13 4 Z" fill="${C.sponge}"/><path d="M24 19 C24.4 22 25 22.6 28 23 C25 23.4 24.4 24 24 27 C23.6 24 23 23.4 20 23 C23 22.6 23.6 22 24 19 Z" fill="${C.berry}"/>`,
      `<path d="M13 4 C14 11 16 13 23 14 C16 15 14 17 13 24 C12 17 10 15 3 14 C10 13 12 11 13 4 Z"/><path d="M24 19 C24.4 22 25 22.6 28 23 C25 23.4 24.4 24 24 27 C23.6 24 23 23.4 20 23 C23 22.6 23.6 22 24 19 Z" stroke-width="1.6"/>`,
    ),
  box: () =>
    glyph(
      "box",
      `<path d="M5 12 h22 v15 h-22 Z" fill="${C.berrySoft}"/>`,
      `<path d="M4 12 h24 M5 12 v15 h22 v-15 M8 12 l3 -6 h10 l3 6 M16 6 v6"/>`,
    ),
};

/* ---------- motifs: decoration only, always aria-hidden ---------- */

const SPRINKLES = [
  [8, 14, 30, C.berry],
  [26, 30, -40, C.sponge],
  [44, 10, 70, C.sage],
  [58, 28, 10, C.choc],
  [76, 12, -25, C.berry],
  [92, 30, 55, C.sky],
  [108, 14, -60, C.sponge],
  [124, 28, 20, C.berry],
  [142, 10, -15, C.sage],
  [158, 30, 80, C.choc],
  [176, 14, 35, C.sky],
  [192, 28, -50, C.berry],
  [208, 12, 5, C.sponge],
  [226, 30, -30, C.sage],
];

export const motifs = {
  sprinkles: () =>
    `<svg class="motif motif--sprinkles" viewBox="0 0 236 40" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">${SPRINKLES.map(
      ([x, y, a, c]) =>
        `<path d="M${x - 5} ${y} h10" transform="rotate(${a} ${x} ${y})" stroke="${c}" stroke-width="4.5" stroke-linecap="round"/>`,
    ).join("")}</svg>`,

  piping: (color = C.berrySoft) =>
    `<svg class="motif motif--piping" viewBox="0 0 248 26" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M4 20 ${"c8 0 16 -15 8 -15 c-8 0 -4 15 16 15 ".repeat(10)}" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,

  cherryRule: () =>
    `<svg class="motif motif--rule" viewBox="0 0 240 28" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
  <path d="M4 18 q26 -3 52 0 t48 0 M136 18 q26 3 50 0 t50 0" fill="none" stroke="${INK}" stroke-opacity=".22" stroke-width="2" stroke-linecap="round"/>
  <circle cx="121" cy="19" r="6" fill="${C.cherry}"/><circle cx="120" cy="18" r="6" fill="none" stroke="${INK}" stroke-width="2.4"/>
  <path d="M121 12 q1 -7 7 -9" fill="none" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>
</svg>`,
};

/* ---------- lookup for `data-ill` attributes ---------- */

const SETS = { spot: spots, glyph: glyphs, topic: topics, step: steps, stage: stages, scene: scenes, motif: motifs };

/** The SVG for a `data-ill` value: "mascot", "stand", "squiggle", a spot name such as "clock", or "set:name" such as "glyph:slice". */
export function illustration(kind, { pose, face } = {}) {
  if (kind === "mascot") return mascot({ pose, face });
  if (kind === "stand") return cakeStand();
  if (kind === "squiggle") return squiggle("#C33D68");
  const [set, name] = kind.includes(":") ? kind.split(":") : ["spot", kind];
  return SETS[set]?.[name]?.() ?? "";
}
