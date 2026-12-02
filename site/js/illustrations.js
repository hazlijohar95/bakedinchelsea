// Hand-drawn illustrations: a flat colour layer, then an ink line layer drawn slightly off-register.
// Every function returns an SVG string so pages and the preview script share one source.

const INK = "#1A1714";
const C = {
  berrySoft: "#F6B7C6",
  sponge: "#F2C67E",
  choc: "#6B3A2A",
  berry: "#EE6A8C",
  cherry: "#D2232A",
  cream: "#FFF6EA",
  sage: "#B9CDB0",
  oat: "#E9E1D3",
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
  <g transform="${OFF}">${fill}</g>
  <g>${ink}</g>
</svg>`;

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
