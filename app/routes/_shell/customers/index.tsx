import { createFileRoute } from "@tanstack/react-router";
import { CUSTOMER_FILTERS } from "../../../../worker/admin/ui.js";
import { Icon } from "../../../components/Icon";
import { Matching, Pager, SearchBox } from "../../../components/list";
import { Page, title } from "../../../components/Page";
import { A, Calm } from "../../../components/ui";
import { getCustomers } from "../../../server/customers";

type Search = { show?: string; q?: string; page?: string };

const word = (value: unknown) =>
  (typeof value === "string" || typeof value === "number") && value !== "" ? String(value) : undefined;

export const Route = createFileRoute("/_shell/customers/")({
  staticData: { section: "customers" },
  validateSearch: (search: Record<string, unknown>): Search => ({
    show: word(search.show),
    q: word(search.q),
    page: word(search.page),
  }),
  loaderDeps: ({ search }) => ({ show: search.show, q: search.q, page: search.page }),
  loader: ({ deps }) => getCustomers({ data: deps }),
  head: () => title("Customers"),
  component: Customers,
});

/** What an empty list says, by filter. */
const EMPTY = {
  all: "Nobody yet. People show up here with their first order, request or waitlist signup.",
  regulars: "Nobody has bought twice yet.",
  waitlist: "Nobody is on a waitlist.",
  accounts: "Nobody has signed in to their account yet.",
};

function address(show: string, q: string, page = 1) {
  const query = new URLSearchParams();
  if (show !== "all") query.set("show", show);
  if (q) query.set("q", q);
  if (page > 1) query.set("page", String(page));
  const search = query.toString();
  return `/admin/customers${search ? `?${search}` : ""}`;
}

function Customers() {
  const v = Route.useLoaderData();
  return (
    <Page>
      <header className="page-head">
        <h1>Customers</h1>
        <SearchBox
          label="Search customers"
          placeholder="Name, phone or email"
          query={v.query}
          href={(q) => address("all", q)}
        />
      </header>
      {v.query ? (
        <Matching query={v.query} found={v.customers.length > 0} />
      ) : (
        <nav className="chips" aria-label="Which customers">
          {Object.entries(CUSTOMER_FILTERS).map(([id, label]) => (
            <A key={id} href={address(id, "")} stay aria-current={id === v.filter ? "page" : undefined}>
              {label}
            </A>
          ))}
        </nav>
      )}
      {v.use ? (
        <ul className="figures">
          <li>
            <strong>{v.use.ever}</strong> signed in
          </li>
          <li>
            <strong>{v.use.lately}</strong> in the last {v.use.days} days
          </li>
          <li>
            <strong>
              {v.use.codes} of {v.use.codesMax}
            </strong>{" "}
            sign-in emails used today
          </li>
        </ul>
      ) : null}
      {v.use && v.use.codes >= v.use.codesMax ? (
        <p className="notice is-warning">Today's sign-in emails have run out. Nobody new can sign in until tomorrow.</p>
      ) : null}
      {v.customers.length ? (
        <ul className="rows table customers-table">
          {v.customers.map((p) => (
            <li key={p.id}>
              <A className="row-link" href={`/admin/customers/${p.id}`}>
                <span className="cell-name">{p.name || p.phone || p.email}</span>
                <span className="row-meta">
                  <span>{p.here ? `${p.here}. ${p.summary}` : p.summary}</span>
                </span>
                <span className="cell-extra spaced">
                  {p.phone ? <span>{p.phone}</span> : null}
                  {/* One way to reach them is enough on a phone. */}
                  {p.email && (p.name || p.phone) ? (
                    <span className={p.phone ? "wide-only" : undefined}>{p.email}</span>
                  ) : null}
                </span>
                <Icon name="chevron" />
              </A>
            </li>
          ))}
        </ul>
      ) : v.query ? null : (
        <Calm>{v.page > 1 ? "That's everyone." : EMPTY[v.filter]}</Calm>
      )}
      <Pager page={v.page} pages={v.pages} href={(page) => address(v.filter, v.query, page)} />
    </Page>
  );
}
