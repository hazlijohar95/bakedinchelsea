// The waitlist screens' shared parts: what a signup is known for, the demand bars, and the pick buttons.

import { useState } from "react";
import { count, whatsapp } from "../../worker/admin/ui.js";
import { dayMonth } from "../../worker/domain/dates.js";
import { invite, pickEntry } from "../server/waitlist";
import { inviteEmails } from "./early";
import { ActionForm } from "./forms";
import { Icon } from "./Icon";

type Known = {
  priority: boolean;
  stamps: number;
  customer: boolean;
  hints: string[];
  confirmed: boolean;
  referrals: number;
  invited: boolean;
  inviteSent: boolean;
  /** Their invitation waits for early access to open. */
  scheduled: boolean;
  declined: boolean;
  pass: { id: string; state: "bought" | "paying" | null } | null;
};

/** How far a signup has got, as pills. */
export function Known({ e }: { e: Known }) {
  const state = e.pass?.state;
  return (
    <span className="wl-known">
      {state === "bought" ? <span className="pill ready">Pre-ordered</span> : null}
      {state === "paying" ? <span className="pill wait">Payment pending</span> : null}
      {e.invited && !state ? (
        <span className="pill go">
          {e.inviteSent ? "Invited" : e.scheduled ? "Invitation scheduled" : "Invitation queued"}
        </span>
      ) : null}
      {e.declined ? <span className="pill off">Not selected</span> : null}
      {e.confirmed ? null : <span className="pill off">Email not confirmed</span>}
    </span>
  );
}

/** What the records say about a signup beyond their answers, in a few words each. */
export const recordOf = (e: Known) =>
  [
    e.priority ? "Priority list" : "",
    e.stamps ? (e.stamps === 1 ? "Attended 1 pop-up" : `Attended ${e.stamps} pop-ups`) : "",
    e.customer ? "Cake customer" : "",
    e.referrals ? count(e.referrals, "referral") : "",
    ...e.hints,
  ].filter(Boolean);

/** A labelled bar per answer, widest first. Shares are of everyone who joined. */
export function Bars({ items, label }: { items: { label: string; count: number; share: number }[]; label: string }) {
  if (!items.length) return <p className="muted">No responses yet.</p>;
  return (
    <ul className="wl-bars" aria-label={label}>
      {items.map((i) => (
        <li key={i.label}>
          <span className="wl-bars__label">{i.label}</span>
          <span className="wl-bars__n">{i.count}</span>
          <span className="meter" aria-hidden="true">
            <span style={{ width: `${Math.max(2, i.share)}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

type Pick = -1 | 0 | 1;

/** Shortlist, set aside, or clear: one tap each, landing back where she was. */
export function PickButtons({
  id,
  waitlistId,
  pick,
  back,
  name,
  invited,
}: {
  id: string;
  waitlistId: string;
  pick: Pick;
  back: string;
  name: string;
  /** Someone holding an invitation can't be set aside: they could still buy. */
  invited: boolean;
}) {
  return (
    <ActionForm action={pickEntry} hidden={{ id, waitlistId, back }} className="wl-pick">
      <button
        type="submit"
        name="pick"
        value={pick === 1 ? "0" : "1"}
        className="btn small"
        aria-pressed={pick === 1}
        aria-label={`${pick === 1 ? "Remove from shortlist" : "Shortlist"}: ${name}`}
      >
        <Icon name="star" />
        {pick === 1 ? "Shortlisted" : "Shortlist"}
      </button>
      {invited && pick !== -1 ? null : (
        <button
          type="submit"
          name="pick"
          value={pick === -1 ? "0" : "-1"}
          className="btn small quiet"
          aria-pressed={pick === -1}
          aria-label={`${pick === -1 ? "Restore" : "Exclude"}: ${name}`}
        >
          {pick === -1 ? "Restore" : "Exclude"}
        </button>
      )}
    </ActionForm>
  );
}

/**
 * The ways to invite, each button saying which: for when early access opens (`from`), or now, so they can order as soon
 * as the email arrives. Once early access is open the two are the same, so there is one button. `ask`: the question
 * each asks first, before what it does. `later`: false when everyone it names is already invited for then.
 */
export function InviteButtons({
  from,
  ask,
  label = "Invite",
  who,
  note = "",
  size = "",
  primary = false,
  disabled = false,
  later = true,
}: {
  from: string | null;
  ask: string;
  label?: string;
  who?: string;
  note?: string;
  size?: "" | "small";
  primary?: boolean;
  disabled?: boolean;
  later?: boolean;
}) {
  const question = (when: string | null) => [ask, inviteEmails(when, who), note].filter(Boolean).join(" ");
  const look = (main: boolean) => ["btn", size, main ? "primary" : ""].filter(Boolean).join(" ");
  return (
    <>
      {from ? (
        <button
          type="submit"
          name="do"
          value="invite"
          className={look(primary)}
          disabled={disabled || !later}
          data-confirm={question(from)}
        >
          {label} for {dayMonth(from)}
        </button>
      ) : null}
      <button
        type="submit"
        name="do"
        value="invite_now"
        className={look(primary && !from)}
        disabled={disabled}
        data-confirm={question(null)}
      >
        {from ? `${label} now` : label}
      </button>
    </>
  );
}

/** Invite one signup, from their own page. */
export function InviteOne({
  id,
  waitlistId,
  back,
  emailsFrom,
}: {
  id: string;
  waitlistId: string;
  back: string;
  emailsFrom: string | null;
}) {
  return (
    <ActionForm action={invite} hidden={{ ids: id, waitlistId, back }} className="wl-invite-one row">
      <InviteButtons from={emailsFrom} ask="Send invitation?" who="This person" size="small" primary />
    </ActionForm>
  );
}

/** Invite people to order now who were invited for when early access opens. */
export function InviteNow({
  ids,
  waitlistId,
  back,
  label,
  ask,
  who,
}: {
  ids: string[];
  waitlistId: string;
  back: string;
  label: string;
  ask: string;
  who?: string;
}) {
  return (
    <ActionForm action={invite} hidden={{ waitlistId, back }}>
      <Invitees ids={ids} />
      <button
        type="submit"
        name="do"
        value="invite_now"
        className="btn small"
        data-confirm={`${ask} ${inviteEmails(null, who)}`}
      >
        {label}
      </button>
    </ActionForm>
  );
}

/** The people a button invites, sent by name so that pressing it twice can't reach anyone further down the list. */
export const Invitees = ({ ids }: { ids: string[] }) =>
  ids.map((id) => <input type="hidden" name="ids" value={id} key={id} />);

/**
 * Their invitation link, to send again by hand when the email didn't arrive: copy it, or open WhatsApp with a message
 * ready. The link is what lets them in early, so it goes to nobody else.
 */
export function SendInvite({
  url,
  message,
  phone,
  hint = "Share the link manually if the email wasn't received.",
}: {
  url: string;
  message: string;
  phone: string;
  hint?: string;
}) {
  const [copied, setCopied] = useState<"" | "done" | "failed">("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
    setTimeout(() => setCopied(""), 2500);
  }
  return (
    <div className="stack wl-send">
      <p className="hint">{hint}</p>
      <label className="sr-only" htmlFor="invite-link">
        Invitation link
      </label>
      <input id="invite-link" type="text" readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
      <div className="row">
        <button type="button" className="btn" onClick={copy}>
          {copied === "done" ? "Copied" : copied === "failed" ? "Copy failed. Select the link to copy it" : "Copy link"}
        </button>
        {phone ? (
          <a className="btn wa" href={whatsapp(phone, message)} target="_blank" rel="noopener">
            <Icon name="whatsapp" />
            Send on WhatsApp
          </a>
        ) : null}
      </div>
    </div>
  );
}
