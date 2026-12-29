import { createFileRoute } from "@tanstack/react-router";
import type { ListedOrder, OrdersView, Show } from "../../../../worker/admin/orders.js";
import { EMPTY, SHOWS } from "../../../../worker/admin/orders.js";
import { dateTime } from "../../../../worker/domain/dates.js";
import type { Standing } from "../../../../worker/domain/order.js";
import { Matching, Pager, SearchBox } from "../../../components/list";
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

function SearchResults({ v }: { v: OrdersView }) {
  return (
    <>
      <Matching query={v.query} found={v.orders.length > 0} />
      {v.orders.length ? <OrderRows orders={v.orders} settings={v.settings} dated /> : null}
      {v.byNumber ? null : (
        <p className="muted search-note">
          Older orders past the privacy period have no name, email or phone to search by. Search by order number
          instead.
        </p>
      )}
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
        <OrdersByDay
          orders={v.orders}
          settings={v.settings}
          today={v.today}
          extra={held}
          usual={USUAL[v.show]}
          bake={v.show === "upcoming"}
        />
      )}
      <Pager
        page={v.page}
        more={v.older}
        href={(page) => `/admin/orders?show=${v.show}${page > 1 ? `&page=${page}` : ""}`}
      />
    </>
  );
}

function Orders() {
  const v = Route.useLoaderData();
  return (
    <Page>
      <header className="page-head">
        <h1>Orders</h1>
        <SearchBox
          label="Search orders"
          placeholder="Name, phone or order no."
          query={v.query}
          href={(q) => `/admin/orders${q ? `?q=${encodeURIComponent(q)}` : ""}`}
        />
      </header>
      {v.query ? (
        <SearchResults v={v} />
      ) : (
        <>
          <nav className="chips" aria-label="Which orders">
            {SHOW_IDS.map((id) => {
              const n = v.counts[id];
              return (
                <A key={id} href={`/admin/orders?show=${id}`} stay aria-current={id === v.show ? "page" : undefined}>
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
