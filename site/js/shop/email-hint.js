// @ts-check
// Spotting a slip in an email address's domain. No DOM or storage, so the admin and the Worker use it too.

const DOMAINS = [
  "gmail.com",
  "yahoo.com",
  "yahoo.com.my",
  "hotmail.com",
  "outlook.com",
  "icloud.com",
  "live.com",
  "me.com",
  "ymail.com",
];

/** Edit distance where swapping two neighbouring letters counts once. @param {string} a @param {string} b */
function distance(a, b) {
  /** @type {number[][]} */
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/**
 * The address the customer probably meant when its domain is a slip away from a common mail provider, else null.
 * One slip for short domains, two for longer ones, so a real domain that merely looks similar is left alone.
 * @param {string} email
 */
export function suggestEmail(email) {
  const address = email.trim();
  const at = address.lastIndexOf("@");
  if (at < 1) return null;
  const local = address.slice(0, at);
  const domain = address.slice(at + 1).toLowerCase();
  if (!domain || DOMAINS.includes(domain)) return null;
  let best = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const known of DOMAINS) {
    const d = distance(domain, known);
    if (d < bestDistance) {
      best = known;
      bestDistance = d;
    }
  }
  if (!best || bestDistance > (best.length >= 9 ? 2 : 1)) return null;
  return `${local}@${best}`;
}
