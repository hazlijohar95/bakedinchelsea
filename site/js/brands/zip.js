// @ts-check
// A zip file made in the browser, so "Download everything" needs no archive kept in step with its files.
// Nothing is compressed: the pictures already are. Follows PKWARE's APPNOTE, without zip64, so up to 65,535 files and
// 4 GB. No DOM, so tests can check it.

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** @param {Uint8Array} bytes */
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Little-endian numbers: [value, width in bytes]. @param {[number, 2 | 4][]} fields */
function record(fields) {
  const bytes = new Uint8Array(fields.reduce((sum, [, width]) => sum + width, 0));
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const [value, width] of fields) {
    if (width === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += width;
  }
  return bytes;
}

const VERSION = 20;
const UTF8_NAMES = 0x0800;

/**
 * The archive in pieces, ready for `new Blob(parts)`.
 * @param {{ name: string, bytes: Uint8Array<ArrayBuffer> }[]} files  @param {Date} [now]
 * @returns {Uint8Array<ArrayBuffer>[]}
 */
export function zip(files, now = new Date()) {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  /** @type {Uint8Array<ArrayBuffer>[]} */
  const parts = [];
  /** @type {Uint8Array<ArrayBuffer>[]} */
  const directory = [];
  let offset = 0;

  for (const { name, bytes } of files) {
    const path = new TextEncoder().encode(name);
    /** @type {[number, 2 | 4][]} */
    const shared = [
      [VERSION, 2],
      [UTF8_NAMES, 2],
      [0, 2], // stored, not compressed
      [time, 2],
      [date, 2],
      [crc32(bytes), 4],
      [bytes.length, 4],
      [bytes.length, 4],
      [path.length, 2],
      [0, 2], // no extra field
    ];
    const header = record([[0x04034b50, 4], ...shared]);
    parts.push(header, path, bytes);
    // Then: comment length, disk, internal attributes, external attributes, where the file starts.
    directory.push(
      record([[0x02014b50, 4], [VERSION, 2], ...shared, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]),
      path,
    );
    offset += header.length + path.length + bytes.length;
  }

  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const end = record([
    [0x06054b50, 4],
    [0, 2],
    [0, 2],
    [files.length, 2],
    [files.length, 2],
    [size, 4],
    [offset, 4],
    [0, 2],
  ]);
  return [...parts, ...directory, end];
}
