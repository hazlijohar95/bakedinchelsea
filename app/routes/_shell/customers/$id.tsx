import { createFileRoute, notFound } from "@tanstack/react-router";
import { count } from "../../../../worker/admin/ui.js";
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
      <h1>{v.name}</h1>
      {bought ? <p className="lede">{bought}</p> : null}
      <div className="split">
        <div className="split-side">
          <section className="panel" aria-labelledby="contact-h">
            <h2 id="contact-h">Contact</h2>
            <Contact phone={v.phone} email={v.email} />
            <p className="muted">{v.updates ? "Wants" : "Hasn't asked for"} emails about future pop-ups.</p>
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
          {v.onPriorityList ? null : (
            <ActionForm action={addPriority} hidden={{ name: v.name, phone: v.phone, email: v.email, note: "" }}>
              <button type="submit" className="btn small">
                Add to the priority list
              </button>
            </ActionForm>
          )}
        </div>
        <div className="split-main">
          <h2>History</h2>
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
