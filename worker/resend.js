// @ts-check
// Resend (resend.com), for the emails people asked for rather than ones about something they did: Cloudflare's email
// service, which sends the rest, doesn't allow them. Docs: https://resend.com/docs/api-reference/emails/send-email
// Its key can only send, and only from bakedinchelsea.com. Who gets these emails, and who has stopped them, is kept in
// our own database, never there.

/** @typedef {import("./env.js").Env} Env */

const API = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;

/** Resend refused an email. `status` tells a bad address (422) from a problem with the account or with Resend. */
export class ResendError extends Error {
  /** @param {number} status */
  constructor(status) {
    super(`Resend ${status}`);
    this.name = `ResendError${status}`;
    this.status = status;
  }
}

/**
 * @param {Env} env
 * @param {{ to: string, subject: string, html: string, text: string, fromName: string, stopUrl: string }} mail
 *   `stopUrl` is the reader's own link: mail apps show their own unsubscribe button for it.
 * @param {string} [key]  The same for every try of one email, so one whose answer was lost isn't sent twice.
 */
export async function sendWithResend(env, mail, key) {
  if (env.DEV === "1") {
    console.log(`\n[email, by Resend] to ${mail.to}: ${mail.subject}\n${mail.text}\n`);
    return;
  }
  const response = await fetch(API, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json",
      ...(key && { "idempotency-key": key }),
    },
    body: JSON.stringify({
      from: `${mail.fromName} <${env.NEWS_FROM}>`,
      to: [mail.to],
      reply_to: env.REPLY_TO || undefined,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      headers: {
        "List-Unsubscribe": `<${mail.stopUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // Its answer can repeat the address, so only the status is kept.
  await response.body?.cancel();
  if (!response.ok) throw new ResendError(response.status);
}
