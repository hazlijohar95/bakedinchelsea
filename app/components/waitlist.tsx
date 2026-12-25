// The waitlist screens' shared parts: what a signup is known for, the demand bars, and the pick buttons.

import { useState } from "react";
import { whatsapp } from "../../worker/admin/ui.js";
import { invite, pickEntry } from "../server/waitlist";
import { type Action, ActionForm } from "./forms";
import { Icon } from "./Icon";

type Known = {
  priority: boolean;
  stamps: number;
  customer: boolean;
  confirmed: boolean;
  referrals: number;
  invited: boolean;
  inviteSent: boolean;
  declined: boolean;
  pass: { id: string; state: "bought" | "paying" | null } | null;
};

/** What the data knows about a signup, as pills: the reasons it ranks where it does, and how far it has got. */
export function Known({ e }: { e: Known }) {
  const state = e.pass?.state;
  return (
    <span className="wl-known">
      {state === "bought" ? <span className="pill ready">Pre-ordered</span> : null}
      {state === "paying" ? <span className="pill wait">Paying now</span> : null}
      {e.invited && !state ? <span className="pill go">{e.inviteSent ? "Invited" : "Invite sending"}</span> : null}
      {e.declined ? <span className="pill off">Told not this time</span> : null}
      {e.priority ? <span className="pill warm">Priority list</span> : null}
      {e.stamps ? <span className="tag">{e.stamps === 1 ? "Came to a pop-up" : `${e.stamps} pop-ups`}</span> : null}
      {e.customer ? <span className="tag">Cake customer</span> : null}
      {e.referrals ? <span className="tag">{e.referrals === 1 ? "1 friend" : `${e.referrals} friends`}</span> : null}
      {e.confirmed ? null : <span className="pill off">Email not confirmed</span>}
    </span>
  );
}

/** A labelled bar per answer, widest first. Shares are of everyone who joined. */
export function Bars({ items, label }: { items: { label: string; count: number; share: number }[]; label: string }) {
  if (!items.length) return <p className="muted">No answers yet.</p>;
  return (
    <ul className="wl-bars" aria-label={label}>
      {items.map((i) => (
        <li key={i.label}>
          <span className="wl-bars__label">{i.label}</span>
          <span className="wl-bars__n">
            {i.count} <span className="muted">· {i.share}%</span>
          </span>
          <span className="meter" aria-hidden="true">
            <span style={{ width: `${Math.max(2, i.share)}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export type Pick = -1 | 0 | 1;

/** Shortlist, set aside, or clear: one tap each, landing back where she was. `onPicked` hears it once it's saved. */
export function PickButtons({
  id,
  waitlistId,
  pick,
  back,
  name,
  invited,
  onPicked,
}: {
  id: string;
  waitlistId: string;
  pick: Pick;
  back: string;
  name: string;
  /** Someone holding an invitation can't be set aside: they could still buy. */
  invited: boolean;
  onPicked?: (now: Pick) => void;
}) {
  const act: Action = async (opts) => {
    const now = opts.data.get("pick");
    const result = await pickEntry(opts);
    if ("to" in result) onPicked?.(now === "1" ? 1 : now === "-1" ? -1 : 0);
    return result;
  };
  return (
    <ActionForm action={act} hidden={{ id, waitlistId, back }} className="wl-pick">
      <button
        type="submit"
        name="pick"
        value={pick === 1 ? "0" : "1"}
        className={`btn small ${pick === 1 ? "primary" : ""}`}
        aria-pressed={pick === 1}
        aria-label={`${pick === 1 ? "Take off the shortlist" : "Shortlist"}: ${name}`}
      >
        {pick === 1 ? "★ Shortlisted" : "☆ Shortlist"}
      </button>
      {invited && pick !== -1 ? null : (
        <button
          type="submit"
          name="pick"
          value={pick === -1 ? "0" : "-1"}
          className="btn small quiet"
          aria-pressed={pick === -1}
          aria-label={`${pick === -1 ? "Bring back" : "Not this time"}: ${name}`}
        >
          {pick === -1 ? "Bring back" : "Not this time"}
        </button>
      )}
    </ActionForm>
  );
}

/** Invite one signup from their own page or row. */
export function InviteOne({ id, waitlistId, back }: { id: string; waitlistId: string; back: string }) {
  return (
    <ActionForm action={invite} hidden={{ ids: id, waitlistId, back }} className="wl-invite-one">
      <button
        type="submit"
        className="btn small primary"
        data-confirm="Invite them now? They get an email with their own link."
      >
        Invite
      </button>
    </ActionForm>
  );
}

/**
 * Their invitation link, to send again by hand when the email didn't arrive: copy it, or open WhatsApp with a message
 * ready. The link only fills in their details; checkout still matches them by their own email or phone.
 */
export function SendInvite({ url, message, phone }: { url: string; message: string; phone: string }) {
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
      <p className="hint">Didn't get the email? Send them their link yourself.</p>
      <label className="sr-only" htmlFor="invite-link">
        Their invitation link
      </label>
      <input id="invite-link" type="text" readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
      <div className="row">
        <button type="button" className="btn" onClick={copy}>
          {copied === "done" ? "Copied" : copied === "failed" ? "Select the link and copy" : "Copy link"}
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
