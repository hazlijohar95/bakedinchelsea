import { count } from "../../worker/admin/ui.js";
import { dateTime } from "../../worker/domain/dates.js";

/**
 * What a confirmation says happens to the people invited. `from`: when their emails go, if they wait for early access
 * to open.
 */
export const inviteEmails = (from: string | null, who = "Each gets") =>
  `${who} an email with their own link${from ? ` on ${dateTime(from)}, when early access opens` : " now"}.`;

/**
 * Who can pre-order a pop-up when, said the same way wherever it matters: its own page, the waitlist and the priority
 * list. `kept`: slices only the priority list can take until everyone can. Nothing without an early window.
 */
export function WhoWhen({ from, until, kept }: { from: string | null; until: string | null; kept: number }) {
  if (!from || !until) return null;
  return (
    <div className="stack-tight">
      <p>Who can pre-order, and from when:</p>
      <dl className="who-when">
        <div>
          <dt>{dateTime(from)}</dt>
          <dd>
            The priority list{kept ? ` (${count(kept, "slice")} kept for them)` : ""}, people you invite from the
            waitlist, and anyone with five passport stamps
          </dd>
        </div>
        <div>
          <dt>{dateTime(until)}</dt>
          <dd>Everyone, for whatever is left</dd>
        </div>
      </dl>
    </div>
  );
}
