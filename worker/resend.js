// @ts-check
// Resend (resend.com), for the emails Cloudflare's email service, which sends the rest, can't take: the waitlist's and
// sign-in codes, which come by the thousand when Cloudflare sends 1,000 a day, and the ones about later pop-ups, which it
// doesn't allow. Docs: https://resend.com/docs/api-reference/emails/send-email
// Its key can only send, and only from bakedinchelsea.com. Who gets these emails, and who has stopped them, is kept in
// our own database, never there.

/** @typedef {import("./env.js").Env} Env */

const API = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;
/** For a hundred emails in one request. */
const BATCH_TIMEOUT_MS = 30_000;
/** How many emails Resend takes in one request. */
export const BATCH = 100;
/** Resend takes 10 a second from the whole account, so ours go a little slower than that. */
const SPACING_MS = 125;
/** Tries of one email when Resend says it is getting too many at once. */
const TRIES = 4;

const wait = (/** @type {number} */ ms) => new Promise((done) => setTimeout(done, ms));

/** When the next email may go. Only this copy of the Worker counts here; a refusal (429) covers the others. */
let next = 0;

/** Wait for a turn, so a batch sent together goes one after another. */
async function turn() {
  const now = Date.now();
  const at = Math.max(now, next);
  next = at + SPACING_MS;
  if (at > now) await wait(at - now);
}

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
 * An email. `stopUrl` is the reader's own link, for emails they can stop: mail apps show their own unsubscribe button
 * for it.
 * @typedef {{ from: string, fromName: string, to: string, subject: string, html: string, text: string, stopUrl?: string }} Mail
 */

/** As Resend takes it. @param {Env} env @param {Mail} mail */
const bodyOf = (env, mail) => ({
  from: `${mail.fromName} <${mail.from}>`,
  to: [mail.to],
  reply_to: env.REPLY_TO || undefined,
  subject: mail.subject,
  html: mail.html,
  text: mail.text,
  ...(mail.stopUrl && {
    headers: {
      "List-Unsubscribe": `<${mail.stopUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  }),
});

/**
 * @param {Env} env @param {Mail} mail
 * @param {string} [key]  The same for every try of one email, so one whose answer was lost isn't sent twice.
 */
export async function sendWithResend(env, mail, key) {
  if (env.DEV === "1") {
    console.log(`\n[email, by Resend] to ${mail.to}: ${mail.subject}\n${mail.text}\n`);
    return;
  }
  await post(env, API, bodyOf(env, mail), TIMEOUT_MS, key);
}

/**
 * Up to BATCH emails in one request, so a thousand people can hear within a minute. Resend takes all of them or, when
 * one has an address it can't use (422), none.
 * Docs: https://resend.com/docs/api-reference/emails/send-batch-emails
 * @param {Env} env @param {Mail[]} mails @param {string} key  The same for every try of these emails. Resend keeps it a day.
 */
export async function sendBatchWithResend(env, mails, key) {
  if (env.DEV === "1") {
    for (const mail of mails) await sendWithResend(env, mail);
    return;
  }
  try {
    await post(
      env,
      `${API}/batch`,
      mails.map((m) => bodyOf(env, m)),
      BATCH_TIMEOUT_MS,
      key,
    );
  } catch (error) {
    // It has had these already, from a try whose answer was lost. The words had changed since, which is why it says so.
    if (!(error instanceof ResendError && error.status === 409)) throw error;
  }
}

/** @param {Env} env @param {string} url @param {object} body @param {number} timeout @param {string} [key] */
async function post(env, url, body, timeout, key) {
  const request = {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json",
      ...(key && { "idempotency-key": key }),
    },
    body: JSON.stringify(body),
  };
  for (let tries = 1; ; tries++) {
    await turn();
    const response = await fetch(url, { ...request, signal: AbortSignal.timeout(timeout) });
    // Its answer can repeat the address, so only the status is kept.
    await response.body?.cancel();
    if (response.ok) return;
    if (response.status !== 429 || tries === TRIES) throw new ResendError(response.status);
    // At random within the next second or so, so those refused together don't all come back together.
    await wait(500 + Math.random() * 1000);
  }
}
