import { createFileRoute, useRouter } from "@tanstack/react-router";
import type { FormEvent } from "react";
import type { ListedOrder, OrdersView, Show } from "../../../../worker/admin/orders.js";
import { EMPTY, SHOWS } from "../../../../worker/admin/orders.js";
import { dateTime } from "../../../../worker/domain/dates.js";
import type { Standing } from "../../../../worker/domain/order.js";
import { Icon } from "../../../components/Icon";
import { OrderRows, OrdersByDay } from "../../../components/order";
import { Page, title } from "../../../components/Page";
import { A, Calm } from "../../../components/ui";
import { getOrders } from "../../../server/orders";

type Search = { show?: string; q?: string; page?: string };

const word = (value: unknown) => (typeof value === "string" && value ? value : undefined);

export const Route = createFileRoute("/_shell/orders/")({
  staticData: { section: "orders" },
  validateSearch: (search: Record<string, unknown>): Search => ({
    show: word(search.show),
    q: word(search.q),
    page: word(search.page),
  }),
  loaderDeps: ({ search }) => ({ show: search.show, q: search.q, page: search.page }),
  loader: ({ deps }) => getOrders({ data: deps }),
  head: () => title("Orders"),
  component: Orders,
});

const SHOW_IDS = Object.keys(SHOWS) as Show[];

function SearchForm({ query }: { query: string }) {
  const router = useRouter();
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = new FormData(event.currentTarget).get("q");
    const words = typeof q === "string" ? q.trim() : "";
    void router.navigate({ to: "/orders", search: words ? { q: words } : {} });
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: the form itself is the search landmark admin.css styles as .search
    <form className="search" role="search" method="get" action="/admin/orders" onSubmit={search}>
      <label className="sr-only" htmlFor="f-q">
        Search orders
      </label>
      <Icon name="search" />
      <input
        // A new search, or Clear search, puts what the page searched for back in the box.
        key={query}
        type="search"
        id="f-q"
        name="q"
        defaultValue={query}
        placeholder="Name, phone or order no."
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="search"
      />
    </form>
  );
}

function SearchResults({ v }: { v: OrdersView }) {
  return (
    <>
      <h2 className="section-head">{v.orders.length ? `Matching “${v.query}”` : `Nothing matches “${v.query}”`}</h2>
      {v.orders.length ? <OrderRows orders={v.orders} settings={v.settings} dated /> : null}
      {v.byNumber ? null : (
        <p className="muted search-note">
          Older orders past the privacy period have no name, email or phone to search by. Search by order number
          instead.
        </p>
      )}
      <p className="after">
        <A className="tap" href="/admin/orders">
          Clear search
        </A>
      </p>
    </>
  );
}

/** The status each list takes for granted. Cancelled holds a mix, so it says each one. */
const USUAL: Partial<Record<Show, Standing>> = {
  upcoming: "paid",
  new: "paid",
  waiting: "pending_payment",
  past: "collected",
};

const held = (o: ListedOrder) =>
  o.status === "pending_payment" && o.holdUntil ? `Held until ${dateTime(o.holdUntil)}` : undefined;

function ShowList({ v }: { v: OrdersView }) {
  if (!v.orders.length) return <Calm>{EMPTY[v.show]}</Calm>;
  return (
    <>
      {v.show === "cancelled" ? (
        <OrderRows orders={v.orders} settings={v.settings} dated />
      ) : (
        <OrdersByDay orders={v.orders} settings={v.settings} today={v.today} extra={held} usual={USUAL[v.show]} />
      )}
      {v.older ? (
        <p className="after">
          <A className="tap" href={`/admin/orders?show=${v.show}&page=${v.page + 1}`}>
            Show older
          </A>
        </p>
      ) : null}
    </>
  );
}

function Orders() {
  const v = Route.useLoaderData();
  return (
    <Page>
      <header className="page-head">
        <h1>Orders</h1>
        <SearchForm query={v.query} />
      </header>
      {v.query ? (
        <SearchResults v={v} />
      ) : (
        <>
          <nav className="chips" aria-label="Which orders">
            {SHOW_IDS.map((id) => {
              const n = v.counts[id];
              return (
                <A key={id} href={`/admin/orders?show=${id}`} aria-current={id === v.show ? "page" : undefined}>
                  {SHOWS[id]}
                  {n ? (
                    <>
                      {" "}
                      <span className="count">{n}</span>
                    </>
                  ) : null}
                </A>
              );
            })}
          </nav>
          <ShowList v={v} />
        </>
      )}
    </Page>
  );
}
