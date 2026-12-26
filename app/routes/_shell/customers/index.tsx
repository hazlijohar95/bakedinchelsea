import { createFileRoute, useRouter } from "@tanstack/react-router";
import type { FormEvent } from "react";
import { FILTERS } from "../../../../worker/admin/customers.js";
import { Icon } from "../../../components/Icon";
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
  const router = useRouter();
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = new FormData(event.currentTarget).get("q");
    void router.navigate({ href: address(v.filter, typeof q === "string" ? q.trim() : "") });
  }
  return (
    <Page>
      <header className="page-head">
        <h1>Customers {v.total ? <span className="count">{v.total}</span> : null}</h1>
        {/* biome-ignore lint/a11y/useSemanticElements: the form itself is the search landmark admin.css styles as .search */}
        <form className="search" role="search" method="get" action="/admin/customers" onSubmit={search}>
          <label className="sr-only" htmlFor="f-q">
            Search customers
          </label>
          <Icon name="search" />
          <input
            key={v.query}
            type="search"
            id="f-q"
            name="q"
            defaultValue={v.query}
            placeholder="Name, phone or email"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
          />
        </form>
      </header>
      <nav className="chips" aria-label="Which customers">
        {Object.entries(FILTERS).map(([id, label]) => (
          <A key={id} href={address(id, v.query)} aria-current={id === v.filter ? "page" : undefined}>
            {label}
          </A>
        ))}
      </nav>
      {v.customers.length ? (
        <ul className="rows table customers-table">
          {v.customers.map((p) => (
            <li key={p.id}>
              <A className="row-link" href={`/admin/customers/${p.id}`}>
                <span className="cell-name">{p.name || p.contact}</span>
                <span className="row-meta">
                  <span>{p.summary}</span>
                </span>
                <span className="cell-extra">{p.name ? p.contact : ""}</span>
                <span className="cell-status">{p.regular ? <span className="pill go">Regular</span> : null}</span>
                <Icon name="chevron" />
              </A>
            </li>
          ))}
        </ul>
      ) : (
        <Calm>{v.query ? `Nobody matches “${v.query}”.` : v.page > 1 ? "That's everyone." : EMPTY[v.filter]}</Calm>
      )}
      <p className="after row">
        {v.page > 1 ? (
          <A className="tap" href={address(v.filter, v.query, v.page - 1)}>
            Newer
          </A>
        ) : null}
        {v.older ? (
          <A className="tap" href={address(v.filter, v.query, v.page + 1)}>
            Show older
          </A>
        ) : null}
        {v.query ? (
          <A className="tap" href={address(v.filter, "")}>
            Clear search
          </A>
        ) : null}
      </p>
    </Page>
  );
}
