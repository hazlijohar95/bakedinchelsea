import { count } from "../../worker/admin/shared/ui.js";
import { dateTime } from "../../worker/domain/dates.js";

/**
 * What a confirmation says happens to the people invited. `from`: when their emails go, if they wait for early access
 * to open. Otherwise the link works as soon as they have it.
 */
export const inviteEmails = (from: string | null, who = "Each person") =>
  `${who} will be emailed a unique link ${from ? `on ${dateTime(from)}, when early access opens` : "now and can pre-order immediately"}.`;

/** Those of these there are, in one line that starts with a capital. */
function sentence(parts: string[], between = ", ") {
  const line = parts.filter(Boolean).join(between);
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/**
 * Who can pre-order a pop-up when, as steps on a line with those happening now marked. Whoever Marina has let in before
 * early access opened has a step of their own: the priority list once she has told them (`listOpen`), and anyone she
 * invited from the waitlist to order now (`invitesOpen`). Said the same way wherever it matters: its own page, the
 * waitlist and the priority list. `kept`: slices only the priority list can take until everyone can. By invitation only
 * (`inviteOnly`), everyone never can: the line ends as pre-orders close. Nothing without an early window.
 */
export function WhoWhen({
  from,
  until,
  inviteOnly,
  kept,
  listOpen,
  invitesOpen,
  now,
}: {
  from: string | null;
  until: string;
  inviteOnly: boolean;
  kept: number;
  listOpen: boolean;
  invitesOpen: boolean;
  /** The server's time, so the page it draws and the browser's agree. */
  now: string;
}) {
  if (!from) return null;
  const at = Date.parse(now);
  const before = at < Date.parse(from);
  const [listNow, invitesNow] = [before && listOpen, before && invitesOpen];
  const list = `Priority list${kept ? ` (${count(kept, "slice")} reserved)` : ""}`;
  const steps = [
    ...(listNow || invitesNow
      ? [
          {
            when: "",
            on: true,
            who: sentence([listNow ? list : "", invitesNow ? "waitlist entries invited now" : ""], " and "),
            detail: "Via their invitation link",
          },
        ]
      : []),
    {
      when: from,
      on: at >= Date.parse(from) && at < Date.parse(until),
      who: inviteOnly ? "Invited customers" : "Early access",
      detail: sentence([
        listNow ? "" : list,
        invitesNow ? "other waitlist invitations" : "waitlist invitations",
        "five-stamp customers",
      ]),
    },
    inviteOnly
      ? { when: until, on: false, who: "Pre-orders close", detail: "Never open to everyone" }
      : { when: until, on: at >= Date.parse(until), who: "Everyone", detail: "" },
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
