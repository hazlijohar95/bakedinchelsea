import { createFileRoute } from "@tanstack/react-router";
import type { ListedOrder, OrdersView } from "../../../../worker/admin/orders.js";
import type { Show } from "../../../../worker/admin/shared/orders.js";
import { EMPTY, SHOWS } from "../../../../worker/admin/shared/orders.js";
import { dateTime } from "../../../../worker/domain/dates.js";
import type { Standing } from "../../../../worker/domain/order.js";
import { Icon } from "../../../components/Icon";
import { Matching, Pager, SearchBox } from "../../../components/list";
import { OrderRows, OrdersByDay } from "../../../components/order";
import { Page, title } from "../../../components/Page";
import { A, Calm, Pill } from "../../../components/ui";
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

/** A pop-up pass found by its number, which opens in its pop-up. */
function PassRow({ pass }: { pass: NonNullable<OrdersView["pass"]> }) {
  return (
    <ul className="rows table orders-table">
      <li>
        <A className="row-link" href={pass.href}>
          <span className="cell-name">{pass.name}</span>
          <span className="row-meta">
            <span className="cell-when">{pass.id}</span>
            <span>Pop-up pass: {pass.popup}</span>
          </span>
          {pass.standing === "paid" ? null : (
            <span className="cell-status">
              <Pill status={pass.standing} />
            </span>
          )}
          <Icon name="chevron" />
        </A>
      </li>
    </ul>
  );
}

function SearchResults({ v }: { v: OrdersView }) {
  return (
    <>
      <Matching query={v.query} found={v.orders.length > 0 || v.pass !== null} />
      {v.pass ? <PassRow pass={v.pass} /> : null}
      {v.orders.length ? <OrderRows orders={v.orders} settings={v.settings} dated /> : null}
      {v.older ? (
        <p className="muted search-note">
          Showing the {v.orders.length} orders with the latest collection dates. Refine your search to find older
          orders.
        </p>
      ) : null}
      {v.byNumber ? null : (
        <p className="muted search-note">
          Contact details are removed from orders past the retention period. Search for those by order number.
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
  o.status === "pending_payment" && o.holdUntil ? `Hold expires ${dateTime(o.holdUntil)}` : undefined;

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
        top="filters"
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
          <nav className="chips" aria-label="Order filters" id="filters">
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
