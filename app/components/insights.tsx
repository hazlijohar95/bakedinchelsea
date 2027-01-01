// What a waitlist adds up to, drawn: signups over time, the answers people gave, and the friends someone brought.

import { type KeyboardEvent, useState } from "react";
import { count } from "../../worker/admin/ui.js";
import { clock, dayMonth, mytHour } from "../../worker/domain/dates.js";
import type { Bar, Brought, Column } from "../../worker/waitlist/insights.js";

/** A labelled bar per answer, widest first. Shares are of everyone who joined. */
export function Bars({ items, label }: { items: Bar[]; label: string }) {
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

/** The most dots drawn for one person. The number is always written beside them. */
const DOTS = 40;

/** A dot for each friend who joined by someone's link, filled in once that friend confirms. Written out by `broughtText`. */
export function FriendDots({ brought }: { brought: Brought }) {
  return (
    <span className="wl-dots" aria-hidden="true">
      {Array.from({ length: Math.min(brought.joined, DOTS) }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the dots are alike, and only their number changes
        <span key={i} className={i < brought.confirmed ? "is-in" : undefined} />
      ))}
    </span>
  );
}

/** "27 friends joined, 21 confirmed, 3 pre-ordered". */
export const broughtText = (b: Brought) =>
  [`${count(b.joined, "friend")} joined`, `${b.confirmed} confirmed`, b.bought ? `${b.bought} pre-ordered` : ""]
    .filter(Boolean)
    .join(", ");

/** Said from this many friends on one network: an office or a household, or one person signing up as several. */
export const SAME_NETWORK = 5;

const HOUR = 60 * 60_000;
type View = "hours" | "days";

/** What a column covers: "1 Jan, 8pm to 9pm", or "1 Jan". */
function spanOf(view: View, at: string) {
  if (view === "days") return dayMonth(`${at}T00:00:00+08:00`);
  return `${dayMonth(at)}, ${clock(at)} to ${clock(new Date(Date.parse(at) + HOUR).toISOString())}`;
}

/** The label under a column, or null: every sixth hour, or as many days as fit a phone. */
function tickOf(view: View, at: string, i: number, of: number) {
  if (view === "hours") return mytHour(at) % 6 === 0 ? clock(at) : null;
  return (of - 1 - i) % Math.ceil(of / 6) === 0 ? spanOf(view, at) : null;
}

/**
 * How many joined, by the hour over a day or by the day, and how many of them by a friend's link. The numbers above it
 * are the whole chart's until she points at a column, taps it or moves to it with the arrow keys.
 */
export function SignupChart({ hours, days, open }: { hours: Column[]; days: Column[]; open: boolean }) {
  const [view, setView] = useState<View>(open ? "hours" : "days");
  const [picked, setPicked] = useState<number | null>(null);
  const columns = view === "hours" ? hours : days;
  const most = Math.max(...columns.map((c) => c.joined));
  const peak = most ? columns.findIndex((c) => c.joined === most) : -1;
  const names = { hours: open ? "Last 24 hours" : "Final 24 hours", days: "By day" };
  const at = picked === null ? undefined : columns[picked];
  /** The last column is still filling while people can join. */
  const soFar = open && picked === columns.length - 1 ? ", so far" : "";
  const sum = (of: "joined" | "byLink") => columns.reduce((n, c) => n + c[of], 0);
  const joined = at ? at.joined : sum("joined");
  const byLink = at ? at.byLink : sum("byLink");
  const whole =
    view === "hours"
      ? names.hours
      : `${spanOf(view, columns[0]?.at ?? "")} to ${spanOf(view, columns.at(-1)?.at ?? "")}`;

  function move(event: KeyboardEvent<HTMLButtonElement>, i: number) {
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: columns.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const button = event.currentTarget.closest("ol")?.querySelectorAll("button")[to];
    button?.focus();
  }

  return (
    <figure className="wl-chart">
      <div className="wl-chart__head">
        <p className="wl-chart__now">
          <strong>{joined}</strong>
          <span>
            {at ? `${spanOf(view, at.at)}${soFar}` : whole}
            <br />
            <span className="muted">{byLink} by referral link</span>
          </span>
        </p>
        <fieldset className="row">
          <legend className="sr-only">Period</legend>
          {(["hours", "days"] as const).map((v) => (
            <button
              key={v}
              type="button"
              className="btn small"
              aria-pressed={v === view}
              onClick={() => {
                setView(v);
                setPicked(null);
              }}
            >
              {names[v]}
            </button>
          ))}
        </fieldset>
      </div>
      <ol
        className="wl-cols"
        aria-label={`Signups, ${whole}`}
        // A finger lifting leaves too, and what it tapped should stay.
        onPointerLeave={(event) => (event.pointerType === "mouse" ? setPicked(null) : undefined)}
      >
        {columns.map((c, i) => {
          const tick = tickOf(view, c.at, i, columns.length);
          return (
            <li key={c.at}>
              <button
                type="button"
                aria-label={`${spanOf(view, c.at)}: ${count(c.joined, "signup")}, ${c.byLink} by referral link`}
                className={i === picked ? "is-picked" : undefined}
                // One stop for the Tab key; the arrows move along the columns.
                tabIndex={i === (picked ?? columns.length - 1) ? 0 : -1}
                onPointerEnter={() => setPicked(i)}
                onFocus={() => setPicked(i)}
                onClick={() => setPicked(i)}
                onKeyDown={(event) => move(event, i)}
              >
                {i === peak ? <span className="wl-cols__n">{c.joined}</span> : null}
                {c.joined ? (
                  <span className="wl-cols__bar" style={{ height: `${(c.joined / most) * 100}%` }}>
                    {c.joined > c.byLink ? <span style={{ flexGrow: c.joined - c.byLink }} /> : null}
                    {c.byLink ? <span className="is-link" style={{ flexGrow: c.byLink }} /> : null}
                  </span>
                ) : null}
              </button>
              {tick ? (
                <span className="wl-cols__tick" aria-hidden="true">
                  {tick}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
      <figcaption className="wl-key">
        <span className="is-link">Referral link</span>
        <span>Other signups</span>
      </figcaption>
    </figure>
  );
}
