import { createFileRoute, notFound } from "@tanstack/react-router";
import { pointsText, worthSen } from "../../../../site/js/shop/points.js";
import { count } from "../../../../worker/admin/ui.js";
import { dateTime, dayMonthYear } from "../../../../worker/domain/dates.js";
import { rm } from "../../../../worker/domain/money.js";
import { AccountPanel } from "../../../components/account";
import { ActionForm, Field } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { A, Contact } from "../../../components/ui";
import { getCustomer } from "../../../server/customers";
import { changePoints } from "../../../server/points";
import { addPriority } from "../../../server/priority";

export const Route = createFileRoute("/_shell/customers/$id")({
  staticData: { section: "customers" },
  loader: async ({ params }) => {
    const customer = await getCustomer({ data: { id: params.id } });
    if (!customer) throw notFound();
    return customer;
  },
  head: ({ loaderData }) => title(loaderData ? nameOf(loaderData) : "Customers"),
  component: Customer,
});

/** What to call someone: an account opened with nothing else done has no name yet. */
const nameOf = (v: { name: string; phone: string; email: string }) => v.name || v.email || v.phone;

type PointsView = NonNullable<NonNullable<Awaited<ReturnType<typeof getCustomer>>>["points"]>;

/** Their balance and how they got it, with the way to put it right. */
function PointsPanel({ id, points: p }: { id: string; points: PointsView }) {
  return (
    <section className="panel" aria-labelledby="points-h">
      <h2 id="points-h">Points</h2>
      <p>
        <strong>{pointsText(p.balance)}</strong>, worth {rm(worthSen(p.balance))}
        {p.coming ? `. ${pointsText(p.coming)} more once they collect` : ""}.
      </p>
      {p.lastsUntil ? <p className="muted">They last until {dayMonthYear(p.lastsUntil)}.</p> : null}
      {p.history.length ? (
        <details className="fold">
          <summary>History</summary>
          <ul className="rows">
            {p.history.map((e) => (
              <li key={`${e.at}${e.title}${e.orderId ?? e.reason}${e.points}`}>
                <span className="row-text">
                  <strong>
                    {e.title} {Math.abs(e.points).toLocaleString("en-MY")}
                  </strong>
                  {e.orderId ? <A href={`/admin/orders/${e.orderId}`}>{e.orderId}</A> : null}
                  {e.reason ? (
                    <span className="break">
                      {e.reason} ({e.actor})
                    </span>
                  ) : null}
                  <span className="muted">{dateTime(e.at)}</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <details className="fold">
        <summary>Add or take off points</summary>
        <ActionForm action={changePoints} hidden={{ id, ref: p.ref }} className="stack">
          <Field label="How many" name="points" className="narrow">
            {(control) => <input type="text" inputMode="numeric" autoComplete="off" required {...control} />}
          </Field>
          <Field label="Why" name="reason" hint="The customer sees the change, not the reason.">
            {(control) => <input type="text" maxLength={200} autoComplete="off" required {...control} />}
          </Field>
          <div className="row">
            <button type="submit" className="btn small" name="way" value="give">
              Add
            </button>
            <button type="submit" className="btn small" name="way" value="take">
              Take off
            </button>
          </div>
        </ActionForm>
      </details>
    </section>
  );
}

function Customer() {
  const v = Route.useLoaderData();
  const bought = [
    v.cakes ? count(v.cakes, "cake order") : "",
    v.passes ? count(v.passes, "pop-up pass", "pop-up passes") : "",
    v.spentSen ? `${rm(v.spentSen)} spent` : "",
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <Page>
      <p className="crumb">
        <A href="/admin/customers">Customers</A>
      </p>
      <h1 className="break">{nameOf(v)}</h1>
      {bought ? <p className="lede">{bought}</p> : null}
      <div className="split">
        <div className="split-side">
          <section className="panel" aria-labelledby="contact-h">
            <h2 id="contact-h">Contact</h2>
            <Contact phone={v.phone} email={v.email} />
            {(v.name && !v.confirmed.name) || (v.phone && !v.confirmed.phone) ? (
              <p className="muted">
                Not confirmed: nobody has paid or confirmed their email with{" "}
                {v.name && !v.confirmed.name
                  ? v.phone && !v.confirmed.phone
                    ? "this name and phone"
                    : "this name"
                  : "this phone"}
                . Check before using.
              </p>
            ) : null}
            {v.otherPhones.length ? (
              <p className="muted">Not confirmed, so check before using: {v.otherPhones.join(", ")}.</p>
            ) : null}
            {v.samePhone.length ? (
              <p className="muted">
                Same phone, another email:{" "}
                {v.samePhone.map((p, i) => (
                  <span key={p.id}>
                    {i ? ", " : ""}
                    <A href={`/admin/customers/${p.id}`}>{p.name}</A>
                  </span>
                ))}
                .
              </p>
            ) : null}
          </section>
          {v.account ? (
            <AccountPanel
              key={`${v.confirmed.name}-${v.confirmed.phone}`}
              id={v.id}
              name={v.confirmed.name}
              phone={v.confirmed.phone}
              updates={v.updates}
              account={v.account}
            />
          ) : null}
          {v.points ? (
            <PointsPanel key={`${v.points.balance}-${v.points.history.length}`} id={v.id} points={v.points} />
          ) : null}
          {v.onPriorityList || !v.name ? null : (
            <ActionForm
              action={addPriority}
              hidden={{ name: v.name, phone: v.confirmed.phone, email: v.email, note: "" }}
            >
              <button type="submit" className="btn small">
                Add to the priority list
              </button>
            </ActionForm>
          )}
        </div>
        <div className="split-main">
          <h2>History</h2>
          {v.deeds.length ? null : <p className="muted">Nothing yet, only an account.</p>}
          <ul className="rows">
            {v.deeds.map((d) => (
              <li key={d.id}>
                <A className="row-link" href={d.href}>
                  <span className="row-text">
                    <strong>{d.title}</strong>
                    {d.detail ? <span>{d.detail}</span> : null}
                    {d.note ? <span className="break">Private note: {d.note}</span> : null}
                    <span className="muted">{dateTime(d.at)}</span>
                  </span>
                  {d.pill ? <span className={`pill ${d.pill.tone}`}>{d.pill.label}</span> : null}
                  <Icon name="chevron" />
                </A>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Page>
  );
}
