// @ts-check
// The installed-app lines every customer page carries in its <head>, after its stylesheets. The shop's shell()
// inserts PWA_HEAD; the static pages repeat it verbatim, and tests/pwa-client.test.js keeps every copy identical.

/** iPhone screens as [CSS width, CSS height, pixel ratio]. tools/pwa-icons.mjs draws one launch screen for each. */
export const LAUNCH_SCREENS = /** @type {const} */ ([
  [440, 956, 3],
  [430, 932, 3],
  [428, 926, 3],
  [414, 896, 2],
  [402, 874, 3],
  [393, 852, 3],
  [390, 844, 3],
  [375, 812, 3],
  [375, 667, 2],
]);

const launch = LAUNCH_SCREENS.map(
  ([w, h, r]) =>
    `<link rel="apple-touch-startup-image" href="/assets/icons/launch-${w}x${h}@${r}x.png" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: portrait)">`,
);

export const PWA_HEAD = [
  '<link rel="manifest" href="/manifest.webmanifest">',
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-title" content="Chelsea">',
  '<meta name="apple-mobile-web-app-status-bar-style" content="default">',
  ...launch,
  '<link rel="stylesheet" href="/app.css">',
  // chrome.js holds up the first paint, so fetch its imports alongside it instead of after it.
  '<link rel="modulepreload" href="/js/illustrations.js">',
  '<link rel="modulepreload" href="/js/shop/box.js">',
  '<script type="module" src="/js/app/chrome.js" blocking="render"></script>',
].join("\n");
