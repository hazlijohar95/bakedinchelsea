// @ts-check
// The rooms every drawing stands in, as shapes: the wall's colours, the window's light, the table and its linen. They are
// the Scene and Waitlist room components of the design system in Paper. tools/art/room.mjs writes them to files, and
// worker/shop/scene.js draws them into the waitlist page, where the room moves. One set of coordinates serves both and
// the cakes (tools/art/cake.mjs): the wall meets the table at y 268, and a cake is 310 wide from y 64 down.

export const INK = "#231B38";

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

/** [panes, bars] */
export const WINDOWS = {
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

/** The window each day room has. The festive rooms choose theirs with the season. */
export const HOME_WINDOW = /** @type {const} */ ({
  butter: "casement",
  blush: "fanlight",
  sky: "casement",
  sage: "casement",
});

/** The cloth over the front of the table, and the shadow the stand throws on it. */
export const LINEN = `<path d="M16 330q54-12 134-8 80-6 144 8l12 72H8q-1-40 8-72" fill="#EBDDC4"/>
<path d="M16 330q54-12 110-9l-14 53q-52 8-102 6-1-28 6-50" fill="#F7EEDC"/>
<path d="M232 320q34 2 62 10l12 72h-44q-10-46-30-82" fill="#CFBC9A"/>
<path d="M107 357a60 10 0 1 0 120 0 60 10 0 1 0-120 0" fill="#C9B590"/>
<path d="M8 402H306L314 640H0Z" fill="#E2D2B2"/>
<path d="M262 402H306L314 640H274Z" fill="#CFBC9A"/>
<path d="M96 322q8 30 3 80M232 320q20 36 30 82M262 402L274 640" fill="none" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/>
<path d="M16 330q54-12 134-8 80-6 144 8l12 72L314 640H0L8 402q-1-40 8-72ZM8 402H306" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;

/** Where the shop's label sits, level on the front of the linen. */
export const LABEL = { x: 75.5, y: 421.65, width: 163, height: 38.7 };

/**
 * Every cake's home room, and how it grows on the waitlist page, where each of the eight answers adds a piece.
 * `tops` is the cake's top edge after 0 to 7 pieces, so its shadow and the words above it clear it. `notes` says what
 * pieces 2 to 7 added, in the order tools/art/cake.mjs builds them. The eighth
 * piece is the ingredient beside the stand, and lands on "You're on the waitlist".
 * @type {Record<string, { room: keyof typeof HOME_WINDOW, tops: number[], notes: string[] }>}
 */
export const BUILDS = {
  "red-velvet-rose": {
    room: "blush",
    tops: [277, 235, 219, 219, 177, 166, 108, 78],
    notes: [
      "now the cream",
      "a row of hearts",
      "another layer",
      "more cream",
      "chocolate, for height",
      "and the roses",
    ],
  },
  "mango-cream": {
    room: "sky",
    tops: [277, 235, 219, 219, 177, 166, 160, 124],
    notes: ["now the cream", "a little mango", "another layer", "more cream", "mango, all round", "and a mango crown"],
  },
  "black-forest": {
    room: "sage",
    tops: [277, 234, 221, 221, 179, 170, 113, 113],
    notes: [
      "now the cream",
      "a row of cherries",
      "another layer",
      "chocolate cream",
      "chocolate, for height",
      "and the cherries",
    ],
  },
  "triple-chocolate": {
    room: "butter",
    tops: [277, 234, 230, 220, 179, 177, 154, 108],
    notes: ["a ganache drip", "now the mousse", "another layer", "more ganache", "swirls on top", "and the shards"],
  },
  "vanilla-meringue": {
    room: "sage",
    tops: [277, 235, 230, 219, 177, 169, 128, 108],
    notes: [
      "a chocolate drip",
      "now the mousse",
      "another layer",
      "a little meringue",
      "peaks, all round",
      "and a toasted top",
    ],
  },
  "caramel-popcorn": {
    room: "blush",
    tops: [277, 234, 220, 220, 179, 177, 149, 101],
    notes: ["now the mousse", "a little caramel", "another layer", "more caramel", "swirls on top", "and the popcorn"],
  },
  "chocolate-berries": {
    room: "butter",
    tops: [277, 234, 230, 220, 179, 170, 160, 100],
    notes: ["a ganache drip", "now the mousse", "another layer", "more mousse", "swirls on top", "and the berries"],
  },
  "chocolate-meringue": {
    room: "sky",
    tops: [277, 235, 230, 220, 178, 177, 132, 105],
    notes: ["a ganache drip", "now the mousse", "another layer", "more ganache", "meringue peaks", "and a toasted top"],
  },
  "pandan-berries": {
    room: "blush",
    tops: [277, 235, 219, 177, 166, 156, 126, 98],
    notes: [
      "now the cream",
      "another layer",
      "more cream",
      "swirls on top",
      "a pile of berries",
      "chocolate, for height",
    ],
  },
  "caramel-walnut": {
    room: "sage",
    tops: [277, 235, 219, 219, 177, 166, 156, 92],
    notes: [
      "now the cream",
      "a little caramel",
      "another layer",
      "more cream",
      "caramel, all round",
      "and the walnuts",
    ],
  },
};

/** What is written above a cake after 0 to 7 pieces. Every cake starts the same way. @param {string} slug */
export const notesOf = (slug) => ["an empty stand, for now", "first layer down", ...BUILDS[slug].notes];
