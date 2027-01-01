// What a waitlist adds up to, drawn: signups and revenue over time, how soon people bought after their email, the
// answers they gave, and the friends someone brought.

import { type KeyboardEvent, type ReactNode, useState } from "react";
import { count } from "../../worker/admin/shared/ui.js";
import { clock, dayMonth, mytHour } from "../../worker/domain/dates.js";
import { rm } from "../../worker/domain/money.js";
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

const MIN = 60_000;
const HOUR = 60 * MIN;

/** How long something took: "under a minute", "26 min", "3 hr 5 min" or "2 days 4 hr". */
export function took(ms: number) {
  const mins = Math.floor(ms / MIN);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  const and = (n: number, unit: string) => (n ? ` ${n} ${unit}` : "");
  if (days) return `${count(days, "day")}${and(hours % 24, "hr")}`;
  if (hours) return `${hours} hr${and(mins % 60, "min")}`;
  return mins ? `${mins} min` : "under a minute";
}

/** A column as drawn: what it covers, in words, and the label under it, if it has one. */
type Drawn = Column & { covers: string; tick: string | null };

/** How one chart's numbers read. Each colour has its name: the part at a column's foot, then the rest. */
type Words = {
  label: string;
  parts: [foot: string, rest: string];
  /** The number above the chart and over its tallest column. */
  figure: (total: number) => string;
  /** The same with its unit, for a screen reader, when the number alone doesn't say. */
  spoken?: (total: number) => string;
  /** The line under the number, about the part at the foot. */
  detail: (part: number) => string;
};

/**
 * A column each, two colours to a column. The numbers above are the whole chart's until she points at a column, taps
 * it or moves to it with the arrow keys.
 */
function ColumnChart({
  columns,
  whole,
  words,
  children,
}: {
  columns: Drawn[];
  whole: string;
  words: Words;
  children?: ReactNode;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const most = Math.max(...columns.map((c) => c.total));
  const peak = most ? columns.findIndex((c) => c.total === most) : -1;
  const at = columns.find((c) => c.at === picked);
  const sum = (of: "total" | "part") => columns.reduce((n, c) => n + c[of], 0);
  const spoken = words.spoken ?? words.figure;
  const [foot, rest] = words.parts;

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
        <p className="wl-big">
          <strong>{words.figure(at ? at.total : sum("total"))}</strong>
          <span>
            {at ? at.covers : whole}
            <br />
            <span className="muted">{words.detail(at ? at.part : sum("part"))}</span>
          </span>
        </p>
        {children}
      </div>
      <ol
        className="wl-cols"
        aria-label={`${words.label}, ${whole}`}
        // A finger lifting leaves too, and what it tapped should stay.
        onPointerLeave={(event) => (event.pointerType === "mouse" ? setPicked(null) : undefined)}
      >
        {columns.map((c, i) => (
          <li key={c.at}>
            <button
              type="button"
              aria-label={`${c.covers}: ${spoken(c.total)}, ${words.detail(c.part)}`}
              className={c === at ? "is-picked" : undefined}
              // One stop for the Tab key; the arrows move along the columns.
              tabIndex={c === (at ?? columns.at(-1)) ? 0 : -1}
              onPointerEnter={() => setPicked(c.at)}
              onFocus={() => setPicked(c.at)}
              onClick={() => setPicked(c.at)}
              onKeyDown={(event) => move(event, i)}
            >
              {i === peak ? <span className="wl-cols__n">{words.figure(c.total)}</span> : null}
              {c.total ? (
                <span className="wl-cols__bar" style={{ height: `${(c.total / most) * 100}%` }}>
                  {c.total > c.part ? <span style={{ flexGrow: c.total - c.part }} /> : null}
                  {c.part ? <span className="is-foot" style={{ flexGrow: c.part }} /> : null}
                </span>
              ) : null}
            </button>
            {c.tick ? (
              <span className="wl-cols__tick" aria-hidden="true">
                {c.tick}
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      <figcaption className="wl-key">
        <span className="is-foot">{foot}</span>
        <span>{rest}</span>
      </figcaption>
    </figure>
  );
}

type View = "hours" | "days";
type Times = { hours: Column[]; days: Column[]; open: boolean };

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

/** A chart over time: by the hour over a day, or by the day. `open` while it's still adding up. */
function TimeChart({ hours, days, open, words }: Times & { words: Words }) {
  const [view, setView] = useState<View>(open && hours.some((c) => c.total) ? "hours" : "days");
  const columns = view === "hours" ? hours : days;
  const names = { hours: open ? "Last 24 hours" : "Final 24 hours", days: "By day" };
  const [first, last] = [spanOf(view, columns[0]?.at ?? ""), spanOf(view, columns.at(-1)?.at ?? "")];
  const range = first === last ? first : `${first} to ${last}`;
  return (
    <ColumnChart
      words={words}
      whole={view === "hours" ? names.hours : range}
      columns={columns.map((c, i) => ({
        ...c,
        covers: `${spanOf(view, c.at)}${open && i === columns.length - 1 ? ", so far" : ""}`,
        tick: tickOf(view, c.at, i, columns.length),
      }))}
    >
      <fieldset className="row">
        <legend className="sr-only">{words.label} period</legend>
        {(["hours", "days"] as const).map((v) => (
          <button key={v} type="button" className="btn small" aria-pressed={v === view} onClick={() => setView(v)}>
            {names[v]}
          </button>
        ))}
      </fieldset>
    </ColumnChart>
  );
}

const SIGNUPS: Words = {
  label: "Signups",
  parts: ["Referral link", "Other signups"],
  figure: String,
  spoken: (n) => count(n, "signup"),
  detail: (n) => `${n} by referral link`,
};
/** How many joined, and how many of them by a friend's link. */
export const SignupChart = (times: Times) => <TimeChart {...times} words={SIGNUPS} />;

const REVENUE: Words = {
  label: "Revenue",
  parts: ["Waitlist invitations", "Other pre-orders"],
  figure: rm,
  detail: (sen) => `${rm(sen)} from waitlist invitations`,
};
/** What pre-orders brought in, when they were paid. */
export const RevenueChart = (times: Times) => <TimeChart {...times} words={REVENUE} />;

/** Under the columns, in the order the server sends them: too little room for "15 minutes to 1 hour". */
const WAIT_TICKS = ["15 min", "1 hr", "3 hr", "6 hr", "12 hr", "24 hr", "Later"];
const WAITS: Words = {
  label: "Time from email to pre-order",
  parts: ["Waitlist invitations", "Priority list"],
  figure: String,
  spoken: (n) => count(n, "pre-order"),
  detail: (n) => `${n} by waitlist invitation`,
};
/** How long after the email people pre-ordered. */
export const WaitChart = ({ waits }: { waits: Column[] }) => (
  <ColumnChart
    words={WAITS}
    whole="Pre-ordered after the email"
    columns={waits.map((c, i) => ({ ...c, covers: c.at, tick: WAIT_TICKS[i] ?? null }))}
  />
);
