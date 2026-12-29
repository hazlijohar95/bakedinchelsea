// @ts-check
// The words of the emails an account sends: its sign-in code, and reminders of the days saved in it.

import { longDate } from "../domain/dates.js";
import { renderEmail } from "./layout.js";

/**
 * The code is in the subject, so it can be read without opening it.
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

/**
 * @param {{ id: string, label: string, own: boolean, date: string }} o
 * @param {{ siteUrl: string, leadDays: number, double: boolean }} v  `double`: a cake that month earns double points.
 * @returns {import("./layout.js").Rendered}
 */
export function occasionReminder(o, { siteUrl, leadDays, double }) {
  const what = o.own ? "Your birthday" : o.label;
  const month = longDate(o.date).split(" ").at(-1);
  const notice = leadDays > 0 ? `We need ${leadDays} day${leadDays === 1 ? "" : "s"}' notice, and days fill up.` : "";
  const text = [notice, double ? `Collect it in ${month} and it earns double points.` : ""].filter(Boolean).join(" ");
  return renderEmail({
    siteUrl,
    subject: `${what}: ${longDate(o.date)}`,
    preheader: "There's still time to order a cake.",
    heading: `${what} is coming up.`,
    lede: `It's on ${longDate(o.date)}, so there's still time to order a cake.`,
    blocks: [
      ...(text ? [{ kind: /** @type {const} */ ("text"), text }] : []),
      { kind: "button", label: "See the cakes", href: `${siteUrl}/shop` },
      { kind: "note", text: "You asked us to remind you of this day every year." },
      { kind: "link", label: "Stop reminding me", href: `${siteUrl}/account/dates/stop/${o.id}` },
    ],
  });
}
