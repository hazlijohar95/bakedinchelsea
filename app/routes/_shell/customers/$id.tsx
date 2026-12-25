import { createFileRoute, notFound } from "@tanstack/react-router";
import { dateTime } from "../../../../worker/domain/dates.js";
import { rm } from "../../../../worker/domain/money.js";
import { ActionForm } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { A, Contact } from "../../../components/ui";
import { getCustomer } from "../../../server/customers";
import { addPriority } from "../../../server/priority";

export const Route = createFileRoute("/_shell/customers/$id")({
  staticData: { section: "customers" },
  loader: async ({ params }) => {
    const customer = await getCustomer({ data: { id: params.id } });
    if (!customer) throw notFound();
    return customer;
  },
  head: ({ loaderData }) => title(loaderData?.name ?? "Customers"),
  component: Customer,
});

function Customer() {
  const v = Route.useLoaderData();
  return (
    <Page>
      <p className="crumb">
        <A href="/admin/customers">Customers</A>
      </p>
      <header className="page-head">
        <h1>{v.name}</h1>
        {v.cakes + v.passes >= 2 ? <span className="pill go">Regular</span> : null}
      </header>
      <Contact phone={v.phone} email={v.email} />
      <section className="card">
        <dl className="facts">
          <div>
            <dt>Cake orders</dt>
            <dd>{v.cakes}</dd>
          </div>
          <div>
            <dt>Pop-up passes</dt>
            <dd>{v.passes}</dd>
          </div>
          <div>
            <dt>Spent</dt>
            <dd>{rm(v.spentSen)}</dd>
          </div>
          <div>
            <dt>First heard from</dt>
            <dd>{v.since}</dd>
          </div>
        </dl>
      </section>
      <h2 className="section-head">Everything so far</h2>
      <ul className="rows card">
        {v.deeds.map((d) => (
          <li key={d.id}>
            <A className="row-link" href={d.href}>
              <span className="row-text">
                <strong>{d.title}</strong>
                {d.detail ? <span>{d.detail}</span> : null}
                {d.note ? <span className="break">Your note: {d.note}</span> : null}
                <span className="muted">{dateTime(d.at)}</span>
              </span>
              {d.pill ? <span className={`pill ${d.pill.tone}`}>{d.pill.label}</span> : null}
              <Icon name="chevron" />
            </A>
          </li>
        ))}
      </ul>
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
      {v.onPriorityList ? null : (
        <ActionForm action={addPriority} hidden={{ name: v.name, phone: v.phone, email: v.email, note: "" }}>
          <button type="submit" className="btn soft">
            Add to the priority list
          </button>{" "}
          <span className="hint">They can pre-order first at the next pop-up.</span>
        </ActionForm>
      )}
    </Page>
  );
}
