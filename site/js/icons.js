// @ts-check
// The site's icons: a 24 grid and one 2px round line, from the Icons board of the design system in Paper.
// Shown at 20px beside text, 24px in buttons and 32px in the how-it-works strip. They take the text's colour.

const SHAPES = {
  cake: '<path d="M4 19v-7a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v7M2.5 19h19M4 15c2 1.2 3.4 1.2 5.3 0s3.4-1.2 5.4 0 3.4 1.2 5.3 0M12 11V8M12 3.6c.9.8.9 1.8 0 2.4-.9-.6-.9-1.6 0-2.4z"/>',
  slice: '<circle cx="6.5" cy="4" r="1.6"/><path d="M2.5 18h19v-6L6.5 6 2.5 12zM2.5 12h19M2.5 15h19"/>',
  plaque: '<ellipse cx="12" cy="12" rx="9" ry="5.5"/><path d="M8 11h8M9.5 13.6h5"/>',
  size: '<circle cx="12" cy="12" r="8.5"/><path d="M7.5 12h9M9.5 10l-2 2 2 2M14.5 10l2 2-2 2"/>',
  serves:
    '<circle cx="9" cy="8" r="3"/><path d="M3.5 19.5c.4-3.2 2.6-5.5 5.5-5.5s5.1 2.3 5.5 5.5M15.5 5.2a3 3 0 0 1 0 5.6M17.2 14.2c1.9.6 3 2.6 3.3 5.3"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  pin: '<circle cx="12" cy="10" r="2.5"/><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/>',
  box: '<rect x="3" y="6.5" width="18" height="4" rx="1"/><path d="M4.5 10.5V20h15v-9.5M10 14.5h4"/>',
  bag: '<path d="M5 8h14l-1.2 12.5H6.2zM9 10.5V6.5a3 3 0 0 1 6 0v4"/>',
  car: '<circle cx="6.8" cy="17" r="2"/><circle cx="17.2" cy="17" r="2"/><path d="M4.5 17H3.2v-4l2.2-5h13.2l2.2 5v4h-1.3M9 17h6M4.5 12.5h15"/>',
  cold: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 6l2.5-1.5M9.5 19.5 12 18l2.5 1.5"/>',
  fridge: '<rect x="5.5" y="2.5" width="13" height="19" rx="2"/><path d="M5.5 10h13M9 5.5v2M9 13v3"/>',
  knife: '<path d="M14 10 3.5 20.5c5-.6 9.3-3.2 12.6-8.4zM14 10l3.6-3.6a1.8 1.8 0 0 1 2.6 2.6L16.6 12.6"/>',
  gift: '<rect x="3" y="7.5" width="18" height="4" rx="1"/><path d="M4.5 11.5V20h15v-8.5M12 7.5V20M12 7.5C10.8 4.6 7.6 4 7.4 5.8c-.2 1.6 2.4 1.7 4.6 1.7zM12 7.5c1.2-2.9 4.4-3.5 4.6-1.7.2 1.6-2.4 1.7-4.6 1.7z"/>',
  hands:
    '<path d="M3 13.5h3.5l2.8-1.8a2 2 0 0 1 2.3.1l.6.5h3.3a1.5 1.5 0 0 1 0 3H12M15.5 15.3l3.7-2.3a1.5 1.5 0 0 1 1.8 2.3L16 19.5H9l-2.5-1.5H3M12.5 4.5c1-1.4 3.4-.9 3.4 1 0 1.8-2.4 3.3-3.4 4-1-.7-3.4-2.2-3.4-4 0-1.9 2.4-2.4 3.4-1z"/>',
  mail: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M3.8 7.2 12 13l8.2-5.8"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
  message:
    '<path d="M5 4.5h14A1.5 1.5 0 0 1 20.5 6v9a1.5 1.5 0 0 1-1.5 1.5h-9L5 20.5v-4A1.5 1.5 0 0 1 3.5 15V6A1.5 1.5 0 0 1 5 4.5zM8 9h8M8 12h5"/>',
  camera:
    '<rect x="3" y="7" width="18" height="13" rx="2.5"/><circle cx="12" cy="13.5" r="3.5"/><path d="M8.5 7 10 4.5h4L15.5 7"/>',
  pass: '<path d="M3.5 7.5a1 1 0 0 1 1-1h15a1 1 0 0 1 1 1V10a2 2 0 0 0 0 4v2.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V14a2 2 0 0 0 0-4zM15 6.5v1.6M15 11.2v1.6M15 15.9v1.6"/>',
  stamp:
    '<circle cx="12" cy="5.5" r="2.5"/><rect x="4.5" y="11" width="15" height="4.5" rx="1"/><path d="M10.5 8v3h3V8M5 19.5h14"/>',
  coffee:
    '<path d="M5 9h11v5.5a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 14.5zM16 10.5h1.2a2.5 2.5 0 0 1 0 5H16M9 3.5c-.9 1 .9 2 0 3M12.5 3.5c-.9 1 .9 2 0 3"/>',
  gelato: '<path d="M7 10a5 5 0 0 1 10 0M6 10h12l-6 11.5zM9 13.2l4.2 3.2M15 13.2l-3.3 2.6"/>',
  whisk:
    '<path d="M12 21.5V15.5M12 15.5C7.6 13 6.6 6.2 8.6 3.2M12 15.5c4.4-2.5 5.4-9.3 3.4-12.3M12 15.5C10.6 12 10.6 6.5 12 3M8.6 3.2c2.2-.6 4.6-.6 6.8 0"/>',
  sparkle:
    '<path d="M12 3c.6 4.6 2.4 6.4 7 7-4.6.6-6.4 2.4-7 7-.6-4.6-2.4-6.4-7-7 4.6-.6 6.4-2.4 7-7zM19 16.5v4M17 18.5h4"/>',
  egg: '<path d="M12 3c3.6 0 6.5 5.6 6.5 10a6.5 6.5 0 0 1-13 0C5.5 8.6 8.4 3 12 3z"/>',
  dairy:
    '<path d="M8.5 3.5h7M9 3.5v3L7 9.5V20a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V9.5l-2-3v-3M7 13c1.7-1 3.3-1 5 0s3.3 1 5 0"/>',
  gluten:
    '<path d="M12 21.5V9M12 12.5c-2.6 0-4.2-1.6-4.2-4.2 2.6 0 4.2 1.6 4.2 4.2zM12 12.5c2.6 0 4.2-1.6 4.2-4.2-2.6 0-4.2 1.6-4.2 4.2zM12 17c-2.6 0-4.2-1.6-4.2-4.2 2.6 0 4.2 1.6 4.2 4.2zM12 17c2.6 0 4.2-1.6 4.2-4.2-2.6 0-4.2 1.6-4.2 4.2zM12 8.2c-1.3-1-1.3-3.3 0-4.9 1.3 1.6 1.3 3.9 0 4.9z"/>',
  nuts: '<path d="M5.5 10.5h13c0 6-3 10-6.5 10s-6.5-4-6.5-10zM4.5 10.5c.6-3.6 3.6-5.5 7.5-5.5s6.9 1.9 7.5 5.5zM12 5V2.8"/>',
  soy: '<circle cx="9" cy="14.8" r="1.6"/><circle cx="12.3" cy="11.4" r="1.6"/><circle cx="15.4" cy="8" r="1.5"/><path d="M4 19.5C4.6 12 10.4 5.4 19.5 4c-.8 9-7.4 15-15.5 15.5z"/>',
  check: '<path d="M5 12.5 9.5 17 19 7.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  arrow: '<path d="M4 12h16M14 6l6 6-6 6"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 7.8v.2"/>',
  menu: '<path d="M4 8h16M4 16h16"/>',
  back: '<path d="M20 12H4M10 6l-6 6 6 6"/>',
};

/** @typedef {keyof typeof SHAPES} IconName */

/** An icon as an SVG string, always decorative: the words beside it carry the meaning. @param {IconName} name */
export const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SHAPES[name]}</svg>`;
