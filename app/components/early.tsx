import { count } from "../../worker/admin/ui.js";
import { dateTime } from "../../worker/domain/dates.js";

/**
 * What a confirmation says happens to the people invited. `from`: when their emails go, if they wait for early access
 * to open.
 */
export const inviteEmails = (from: string | null, who = "Each person") =>
  `${who} will be emailed a unique link${from ? ` on ${dateTime(from)}, when early access opens` : " now"}.`;

/**
 * Who can pre-order a pop-up when, as steps on a line with those happening now marked. The priority list has a step of its
 * own once Marina has told them (`listOpen`), if that was before early access opened. Said the same way wherever
 * it matters: its own page, the waitlist and the priority list. `kept`: slices only the priority list can take until
 * everyone can. Nothing without an early window.
 */
export function WhoWhen({
  from,
  until,
  kept,
  listOpen,
  now,
}: {
  from: string | null;
  until: string | null;
  kept: number;
  listOpen: boolean;
  /** The server's time, so the page it draws and the browser's agree. */
  now: string;
}) {
  if (!from || !until) return null;
  const at = Date.parse(now);
  const listOnly = listOpen && at < Date.parse(from);
  const list = `Priority list${kept ? ` (${count(kept, "slice")} reserved)` : ""}`;
  const steps = [
    ...(listOnly ? [{ when: "", on: true, who: list, detail: "Via their invitation link" }] : []),
    {
      when: from,
      on: at >= Date.parse(from) && at < Date.parse(until),
      who: "Early access",
      detail: listOnly
        ? "Waitlist invitations, five-stamp customers"
        : `${list}, waitlist invitations, five-stamp customers`,
    },
    { when: until, on: at >= Date.parse(until), who: "Everyone", detail: "" },
  ];
  return (
    <ol className="who-when" aria-label="Pre-order access schedule">
      {steps.map((s) => (
        <li key={s.who} aria-current={s.on ? "step" : undefined}>
          <span className="who-when__who">
            <strong>{s.who}</strong> {s.on ? <span className="tag">Now</span> : null}
          </span>
          {s.when ? <span className="muted">{dateTime(s.when)}</span> : null}
          {s.detail ? <span className="who-when__detail">{s.detail}</span> : null}
        </li>
      ))}
    </ol>
  );
}
