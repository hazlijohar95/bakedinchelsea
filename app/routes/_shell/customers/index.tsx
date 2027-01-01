import { createFileRoute } from "@tanstack/react-router";
import { CUSTOMER_FILTERS } from "../../../../worker/admin/shared/ui.js";
import { Icon } from "../../../components/Icon";
import { Matching, Pager, rowId, SearchBox, usePlace } from "../../../components/list";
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
  all: "No customers yet.",
  regulars: "No repeat customers yet.",
  waitlist: "No customers on a waitlist.",
  accounts: "No customer accounts yet.",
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
  const last = usePlace(
    "customers",
    address(v.filter, v.query, v.page),
    v.customers.map((p) => p.id),
  );
  const pager = (label: string) => (
    <Pager
      label={label}
      page={v.page}
      pages={v.pages}
      href={(page) => address(v.filter, v.query, page)}
      top="customers"
    />
  );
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
        <nav className="chips" aria-label="Customer filters">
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
            <strong>{v.use.ever}</strong> accounts
          </li>
          <li>
            <strong>{v.use.lately}</strong> active in the last {v.use.days} days
          </li>
          <li>
            <strong>
              {v.use.codes} of {v.use.codesMax}
            </strong>{" "}
            sign-in emails sent today
          </li>
        </ul>
      ) : null}
      {v.use && v.use.codes >= v.use.codesMax ? (
        <p className="notice is-warning">
          Daily sign-in email limit reached. New sign-ins are unavailable until tomorrow.
        </p>
      ) : null}
      <div id="customers">{pager("Pages")}</div>
      {v.customers.length ? (
        <ul className="rows table customers-table">
          {v.customers.map((p) => (
            <li key={p.id} id={rowId(p.id)} className={p.id === last ? "is-last" : undefined}>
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
        <Calm>{v.page > 1 ? "No more customers." : EMPTY[v.filter]}</Calm>
      )}
      {v.customers.length ? pager("Pages, below the list") : null}
    </Page>
  );
}
