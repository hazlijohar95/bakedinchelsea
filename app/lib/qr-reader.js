// @ts-check
// Reads QR codes from the door's camera. Chrome on Android and macOS can do it themselves (BarcodeDetector); Safari
// can't, so an iPhone gets a decoder of its own, loaded only there and as the door opens, while there is still signal.

/** Reads the QR codes in front of the camera, as the text each one holds. @typedef {(video: HTMLVideoElement) => Promise<string[]>} QrReader */

/** A frame's longer side as it is read. A pass fills enough of the picture at this size, and an old iPhone keeps up. */
const FRAME_MAX = 960;
/** How long one frame may take to read, in ms, before it gives way to the next. */
const FRAME_MS = 40;

/** The browser's own reader, or null where it has none for QR codes. @returns {Promise<QrReader | null>} */
async function ownReader() {
  /** @type {unknown} */
  const Detector = Reflect.get(window, "BarcodeDetector");
  if (typeof Detector !== "function") return null;
  try {
    /** @type {unknown} */
    const supported = Reflect.get(Detector, "getSupportedFormats");
    /** @type {unknown} */
    const formats = typeof supported === "function" ? await supported.call(Detector) : null;
    if (!Array.isArray(formats) || !formats.includes("qr_code")) return null;
    /** @type {unknown} */
    const detector = Reflect.construct(Detector, [{ formats: ["qr_code"] }]);
    if (typeof detector !== "object" || detector === null || !("detect" in detector)) return null;
    const { detect } = detector;
    if (typeof detect !== "function") return null;
    return async (video) => {
      /** @type {unknown} */
      const found = await detect.call(detector, video);
      if (!Array.isArray(found)) return [];
      /** @type {unknown[]} */
      const list = found;
      return list.flatMap((f) =>
        typeof f === "object" && f !== null && "rawValue" in f && typeof f.rawValue === "string" ? [f.rawValue] : [],
      );
    };
  } catch {
    return null;
  }
}

/**
 * What the QR code in a picture says, or nothing: most frames have none, or one too blurred to read.
 * @param {typeof import("qr/decode.js").default} decode @param {{ width: number, height: number, data: Uint8ClampedArray }} picture
 */
export function readPicture(decode, picture) {
  try {
    return [decode(picture, { timeLimit: FRAME_MS })];
  } catch {
    return [];
  }
}

/** Our own reader, or null if it couldn't be loaded. @returns {Promise<QrReader | null>} */
async function decoder() {
  try {
    const { default: decode } = await import("qr/decode.js");
    const canvas = document.createElement("canvas");
    const pen = canvas.getContext("2d", { willReadFrequently: true });
    if (!pen) return null;
    return async (video) => {
      const { videoWidth, videoHeight } = video;
      if (!videoWidth || !videoHeight) return [];
      const scale = Math.min(1, FRAME_MAX / Math.max(videoWidth, videoHeight));
      const [width, height] = [Math.round(videoWidth * scale), Math.round(videoHeight * scale)];
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      pen.drawImage(video, 0, 0, width, height);
      return readPicture(decode, pen.getImageData(0, 0, width, height));
    };
  } catch {
    return null;
  }
}

/** A QR reader, or null where there is no camera to read from. @returns {Promise<QrReader | null>} */
export const qrReader = async () => (navigator.mediaDevices ? ((await ownReader()) ?? decoder()) : null);
