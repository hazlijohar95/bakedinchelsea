// @ts-check
// The words of the sign-in code's email. The code is in the subject, so it can be read without opening it.

import { renderEmail } from "./layout.js";

/**
 * @param {string} code @param {string} siteUrl
 * @param {{ kept?: boolean }} [options]  `kept`: they joined a waitlist they were already on, and nothing changed.
 * @returns {import("./layout.js").Rendered}
 */
export const signInCode = (code, siteUrl, { kept = false } = {}) =>
  renderEmail({
    siteUrl,
    subject: `${code} is your Baked in Chelsea code`,
    preheader: "Enter it on the page that asked for it. It works for 15 minutes.",
    heading: "Your code",
    lede: "Enter it on the page that asked for it. It works for 15 minutes.",
    blocks: [
      { kind: "code", code },
      ...(kept
        ? [
            {
              kind: /** @type {const} */ ("text"),
              text: "You were already on the waitlist, so we kept your first answers. You can change them in your account.",
            },
          ]
        : []),
      {
        kind: "text",
        text: "Didn't ask for it? You can ignore this email. Never give the code to anyone, us included.",
      },
    ],
  });
