// @ts-check
// Money is whole sen everywhere. Only formatting turns it into ringgit.

/**
 * "RM158" for whole ringgit, "RM158.50" otherwise.
 * @param {number} sen
 */
export function rm(sen) {
  const whole = sen % 100 === 0;
  return `RM${(sen / 100).toLocaleString("en-MY", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/**
 * Parse an admin-typed ringgit amount ("158", "158.5", "RM 1,200.00") to sen. Returns null when it isn't a positive amount.
 * @param {string} input
 */
export function parseRm(input) {
  const cleaned = input.replace(/rm|,|\s/gi, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const sen = Math.round(Number(cleaned) * 100);
  return sen > 0 ? sen : null;
}
