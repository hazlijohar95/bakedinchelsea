import { createFileRoute, notFound } from "@tanstack/react-router";
import type { loadDay } from "../../../../worker/admin/calendar.js";
import { count } from "../../../../worker/admin/ui.js";
import { longDate, shortDate } from "../../../../worker/domain/dates.js";
import { BakingList, PrintButton, PrintSheet } from "../../../components/bake";
import { ActionForm, Field } from "../../../components/forms";
import { OrderRows, StartAll } from "../../../components/order";
import { Page, title } from "../../../components/Page";
import { A, Calm } from "../../../components/ui";
import { getDay, saveDay } from "../../../server/calendar";

export const Route = createFileRoute("/_shell/calendar/$date")({
  staticData: { section: "calendar" },
  loader: async ({ params }) => {
    const day = await getDay({ data: { date: params.date } });
    if (!day) throw notFound();
    return day;
  },
  head: ({ loaderData }) => title(loaderData ? shortDate(loaderData.date) : "Not found"),
  component: Day,
});

type DayData = NonNullable<Awaited<ReturnType<typeof loadDay>>>;

/** Set, close, reset or note the day. Enter in a box on a closed day saves the note and keeps it closed. */
function DayForm({ v }: { v: DayData }) {
  const { day } = v;
  const closed = day.closedBy !== null;
  return (
    <section className="panel no-print">
      <h2>Change this day</h2>
      <ActionForm action={saveDay} hidden={{ date: v.date }} className="stack">
        {closed ? (
          <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true" name="action" value="note">
            Save note
          </button>
        ) : null}
        <Field label="Cakes you can take" name="capacity" className="narrow" hint={v.bookedHint}>
          {(c) => <input type="number" min="0" max="100" inputMode="numeric" {...c} defaultValue={v.capacity} />}
        </Field>
        <Field label="Private note" name="note">
          {(c) => <input type="text" maxLength={100} {...c} defaultValue={day.override?.note ?? ""} />}
        </Field>
        <div className="row">
          <button type="submit" className="btn primary" name="action" value="save">
            {closed ? "Open this day" : "Save"}
          </button>
          {closed ? (
            <button type="submit" className="btn" name="action" value="note" formNoValidate>
              Save note, keep closed
            </button>
          ) : (
            <button type="submit" className="btn danger" name="action" value="close" formNoValidate>
              Close this day
            </button>
          )}
          {day.override ? (
            <button type="submit" className="btn" name="action" value="reset" formNoValidate>
              Back to usual ({v.usual})
            </button>
          ) : null}
        </div>
        {closed ? null : <p className="hint">Closing stops new orders. Booked cakes stay booked.</p>}
      </ActionForm>
    </section>
  );
}

function Day() {
  const v = Route.useLoaderData();
  const { day, past, list, made, unpaid } = v;
  return (
    <Page>
      <p className="crumb">
        <A href={`/admin/calendar${past ? "?past=1" : ""}`}>Calendar</A>
      </p>
      <h1>{longDate(v.date)}</h1>
      <p className="lede">{v.status}</p>
      {v.popups.map((p) => (
        <p className="notice" key={p.id}>
          <A href={`/admin/popups/${p.id}`}>{p.title}</A> is {p.draft ? "planned for" : "on"} this day,{" "}
          {count(p.slices, "slice")}
          {p.draft ? " (draft)" : ""}.
        </p>
      ))}
      {day.closedBy && day.booked > 0 && !past ? (
        <p className="notice">
          This day is closed, but {count(day.booked, "cake")} {day.booked === 1 ? "is" : "are"} still booked. They stay
          booked until you cancel them.
        </p>
      ) : null}

      <div className={past ? undefined : "split"}>
        <div className="split-main">
          <section className="card">
            <div className="row spread">
              <h2>{past ? "Baked" : "To bake"}</h2>
              <PrintButton />
            </div>
            {list.rows.length ? (
              <BakingList list={list} settings={v.settings} />
            ) : (
              <Calm>
                {past
                  ? "No paid orders on this day."
                  : made
                    ? "Everything for this day is made."
                    : "No paid orders for this day yet."}
              </Calm>
            )}
            {made > 0 && list.rows.length > 0 ? <p className="muted">Already made: {count(made, "cake")}.</p> : null}
            {unpaid > 0 && !past ? (
              <p className="muted">Not counted: {count(unpaid, "order")} still waiting for payment.</p>
            ) : null}
          </section>
          <PrintSheet orders={v.sheet} settings={v.settings} />
          {v.orders.length ? (
            <section className="card no-print">
              <div className="row spread">
                <h2>Orders</h2>
                {past ? null : (
                  <StartAll orders={v.orders} day={shortDate(v.date)} back={`/admin/calendar/${v.date}`} />
                )}
              </div>
              <OrderRows
                orders={v.orders}
                settings={v.settings}
                usual={past ? "collected" : "paid"}
                extra={(o) => o.note || undefined}
              />
            </section>
          ) : null}
        </div>
        {past ? null : (
          <div className="split-side">
            {/* A fresh form whenever the saved day changes, so the boxes show what is saved now. */}
            <DayForm key={JSON.stringify([v.date, day.capacity, day.override ?? null])} v={v} />
          </div>
        )}
      </div>
    </Page>
  );
}
