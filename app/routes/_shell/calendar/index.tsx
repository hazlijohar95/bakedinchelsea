import { createFileRoute, Link } from "@tanstack/react-router";
import { type CalendarCell, WEEKS } from "../../../../worker/admin/calendar.js";
import { shortDate } from "../../../../worker/domain/dates.js";
import { Page, title } from "../../../components/Page";
import { A } from "../../../components/ui";
import { getCalendar } from "../../../server/calendar";

type CalendarSearch = { weeks?: string; past?: string };

export const Route = createFileRoute("/_shell/calendar/")({
  staticData: { section: "calendar" },
  validateSearch: (search: Record<string, unknown>): CalendarSearch => ({
    weeks: typeof search.weeks === "string" ? search.weeks : undefined,
    past: typeof search.past === "string" ? search.past : undefined,
  }),
  loaderDeps: ({ search }) => ({ weeks: search.weeks, past: search.past }),
  loader: ({ deps }) => getCalendar({ data: deps }),
  head: () => title("Calendar"),
  component: Calendar,
});

/** Monday first, to match the grid on a wide screen. */
const COLUMNS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** How full a day is, as a bar. */
function Meter({ day }: { day: CalendarCell }) {
  const share = day.capacity ? Math.min(1, day.booked / day.capacity) : 0;
  return (
    <span className={`meter${day.booked >= day.capacity ? " full" : ""}`} aria-hidden="true">
      <span style={{ width: `${Math.round(share * 100)}%` }} />
    </span>
  );
}

function DayCell({ day, first }: { day: CalendarCell; first: boolean }) {
  const [dow, num, month] = shortDate(day.date).split(" ");
  const place = [first ? `col-${day.weekday}` : "", day.weekday === 1 ? "week-start" : ""].filter(Boolean).join(" ");
  const state = [
    "day-cell",
    day.closedBy ? (day.booked ? "warn" : "closed") : "",
    day.past ? "past" : "",
    day.today ? "today" : "",
    day.booked ? "" : "empty",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <li className={place || undefined}>
      <Link className={state} to="/calendar/$date" params={{ date: day.date }}>
        <span className="day-date">
          <span className="day-dow">{dow}</span> {num} <span className="day-month">{month}</span>
          {day.today ? (
            <>
              {" "}
              <span className="tag">Today</span>
            </>
          ) : null}
        </span>
        <span className="day-status">
          {day.status}
          {day.soon ? <span className="day-soon">Too soon for new orders</span> : null}
        </span>
        {day.closedBy || !day.booked ? null : <Meter day={day} />}
      </Link>
    </li>
  );
}

/** One list of days. A phone shows it as rows; a wide screen lays the same list out as a month grid. */
function Calendar() {
  const v = Route.useLoaderData();
  return (
    <Page>
      <header className="page-head">
        <h1>Calendar</h1>
        <A className="btn small" href={v.pastHref}>
          {v.past ? "Hide past week" : "Past week"}
        </A>
      </header>
      <p className="lede">Tap a day to see what to bake, close it, or change how many cakes you can take.</p>
      <ol className="cal-head" aria-hidden="true">
        {COLUMNS.map((d) => (
          <li key={d}>{d}</li>
        ))}
      </ol>
      <ul className="cal">
        {v.days.map((day, i) => (
          <DayCell key={day.date} day={day} first={i === 0} />
        ))}
      </ul>
      <p className="after">
        <A className="btn small" href={v.weeksHref}>
          {v.long ? `Show ${WEEKS.short} weeks` : `Show ${WEEKS.long - WEEKS.short} more weeks`}
        </A>
      </p>
    </Page>
  );
}
