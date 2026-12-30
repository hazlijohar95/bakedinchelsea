import { count } from "../../worker/admin/ui.js";
import { dateTime } from "../../worker/domain/dates.js";

/**
 * What a confirmation says happens to the people invited. `from`: when their emails go, if they wait for early access
 * to open.
 */
export const inviteEmails = (from: string | null, who = "Each gets") =>
  `${who} an email with their own link${from ? ` on ${dateTime(from)}, when early access opens` : " now"}.`;

/**
 * Who can pre-order a pop-up when, as two steps on a line with the one happening now marked. Said the same way wherever
 * it matters: its own page, the waitlist and the priority list. `kept`: slices only the priority list can take until
 * everyone can. Nothing without an early window.
 */
export function WhoWhen({
  from,
  until,
  kept,
  now,
}: {
  from: string | null;
  until: string | null;
  kept: number;
  /** The server's time, so the page it draws and the browser's agree. */
  now: string;
}) {
  if (!from || !until) return null;
  const at = Date.parse(now);
  const steps = [
    {
      when: from,
      on: at >= Date.parse(from) && at < Date.parse(until),
      who: "Early access",
      detail: `Priority list${kept ? ` (${count(kept, "slice")} kept)` : ""}, waitlist invites, five-stamp guests`,
    },
    { when: until, on: at >= Date.parse(until), who: "Everyone", detail: "" },
  ];
  return (
    <ol className="who-when" aria-label="Who can pre-order, and from when">
      {steps.map((s) => (
        <li key={s.who} aria-current={s.on ? "step" : undefined}>
          <span className="who-when__who">
            <strong>{s.who}</strong> {s.on ? <span className="tag">Now</span> : null}
          </span>
          <span className="muted">{dateTime(s.when)}</span>
          {s.detail ? <span className="who-when__detail">{s.detail}</span> : null}
        </li>
      ))}
    </ol>
  );
}
