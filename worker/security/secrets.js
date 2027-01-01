// @ts-check
// Random secrets, their hashes, and comparing them. Sign-in tokens, session ids and order access keys rely on these.

/** 32 random bytes, base64url. */
export function newSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** @param {ArrayBuffer} bytes */
const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

/** @param {string | ArrayBuffer} value */
export const sha256Hex = async (value) =>
  hex(await crypto.subtle.digest("SHA-256", typeof value === "string" ? new TextEncoder().encode(value) : value));

/** A hash only someone with `secret` can make, so a short value can't be found by trying them all. @param {string} secret @param {string} value */
export async function hmacHex(secret, value) {
  const encode = new TextEncoder();
  const algorithm = { name: "HMAC", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("raw", encode.encode(secret), algorithm, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encode.encode(value)));
}

/** Compare secrets without leaking where they differ through timing. @param {string} a @param {string} b */
export function sameSecret(a, b) {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
