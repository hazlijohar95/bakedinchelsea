// An order's pieces that more than one screen draws: its cakes, the buttons that move it, and the card on Today.

import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";
import type { ListedOrder } from "../../worker/admin/orders.js";
import { ARRIVED, BACK, dayName, FORWARD, itemSummary, nameOf, TELLS } from "../../worker/admin/orders.js";
import { count, STATUS_LABEL, whatsapp } from "../../worker/admin/ui.js";
import { shortDate } from "../../worker/domain/dates.js";
import { rm } from "../../worker/domain/money.js";
import { type Standing, standingOf } from "../../worker/domain/order.js";
import { type Settings, slotText } from "../../worker/domain/settings.js";
import { whatsappText } from "../../worker/emails/messages.js";
import { moveOrder } from "../server/orders";
import { ActionForm } from "./forms";
import { Icon } from "./Icon";
import { useQuery } from "./Page";
import { A, Pill } from "./ui";

export function ItemList({ items, prices = false }: { items: ListedOrder["items"]; prices?: boolean }) {
  return (
    <ul className="items">
      {items.map((i, n) => (
        // An order's lines have no id of their own; their place in the order is stable.
        // biome-ignore lint/suspicious/noArrayIndexKey: lines are never reordered
        <li key={n}>
          <span className="qty">{i.qty}×</span>
          <span className="cake">
            {i.name} <span className="size">{i.sizeLabel}</span>
          </span>
          {prices ? <span className="price">{rm(i.unitPriceSen * i.qty)}</span> : null}
          {i.message ? (
            <p className="plaque">
              <span className="plaque-label">Plaque</span> <mark>{i.message}</mark>
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Marina's own note, marked so it can't be mistaken for the customer's. */
export function AdminNote({ note }: { note: string }) {
  if (!note) return null;
  return (
    <p className="note admin-note">
      <span className="note-label">Your note</span>
      {note}
    </p>
  );
}

/**
 * One button that moves an order. `from` is the standing the page shows, so the server can refuse a tap made on a
 * page that has gone stale. `back` is where she lands afterwards.
 */
export function MoveForm({
  id,
  from,
  to,
  back,
  label,
  cls,
  undo = false,
}: {
  id: string;
  from: Standing;
  to: Standing;
  back: string;
  label: string;
  cls: string;
  undo?: boolean;
}) {
  return (
    <ActionForm action={moveOrder} hidden={{ id, from, back, ...(undo ? { undo: "1" } : {}) }}>
      <button type="submit" className={`btn ${cls}`} name="to" value={to}>
        {label}
      </button>
    </ActionForm>
  );
}

/** What to say after a move: who and where it stands now, with a way back while there is one. */
export function MovedFlash({
  order,
  standing,
  back,
}: {
  order: Pick<ListedOrder, "id" | "name">;
  standing: Standing;
  back: string;
}) {
  const undo = BACK[standing];
  return (
    <>
      <span>
        <strong>{nameOf(order)}</strong>: {ARRIVED[standing] ?? STATUS_LABEL[standing]}.
      </span>
      {undo ? <MoveForm id={order.id} from={standing} to={undo.to} back={back} label="Undo" cls="small" undo /> : null}
    </>
  );
}

/**
 * The message a moved card or the order page carries after a move, if the move was about this order. A "moved"
 * message shows only while the order is still where the move left it: after someone else moved it again, an Undo
 * would take back their move.
 */
export function useOrderNotice(
  order: Pick<ListedOrder, "id" | "name" | "status" | "closedReason"> | undefined,
  back: string,
): ReactNode | null {
  const query = useQuery();
  if (!order || query.get("o") !== order.id) return null;
  const m = query.get("m");
  const standing = standingOf(order);
  if (m === "moved") {
    return query.get("s") === standing ? <MovedFlash order={order} standing={standing} back={back} /> : null;
  }
  if (m === "undone") {
    return (
      <span>
        <strong>{nameOf(order)}</strong>: undone.
      </span>
    );
  }
  if (m === "stale") return <span>That order had already changed. This is how it stands now.</span>;
  return null;
}

/**
 * An order on today's collection timeline: who, what to hand over, and the one next step. `notice`: she has just
 * acted on this card, so it says what happened here, where she is looking, and takes focus.
 */
export function PickupCard({
  order,
  back,
  settings,
  today,
  notice,
}: {
  order: ListedOrder;
  back: string;
  settings: Settings;
  today: string;
  notice?: ReactNode | null;
}) {
  const standing = standingOf(order);
  const next = FORWARD[standing];
  const here = `${back}#o-${order.id}`;
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (notice) ref.current?.focus();
  }, [notice]);
  const message = notice ? <div className="flash">{notice}</div> : null;
  const head = (
    <header className="pickup-head">
      <h4>
        <Link to="/orders/$id" params={{ id: order.id }}>
          {order.name}
        </Link>
      </h4>
      <Pill status={standing} />
    </header>
  );
  if (standing === "collected") {
    return (
      <article className="pickup done" id={`o-${order.id}`} ref={ref} tabIndex={notice ? -1 : undefined}>
        {head}
        {message}
      </article>
    );
  }
  return (
    <article className="pickup" id={`o-${order.id}`} ref={ref} tabIndex={notice ? -1 : undefined}>
      {head}
      {message}
      <ItemList items={order.items} />
      {order.note ? <p className="note">{order.note}</p> : null}
      <AdminNote note={order.adminNote} />
      <div className="pickup-actions">
        {next ? (
          <MoveForm id={order.id} from={standing} to={next.to} back={here} label={next.label} cls="primary" />
        ) : null}
        {standing === "ready" && order.phone ? (
          <a
            className="btn wa"
            href={whatsapp(order.phone, whatsappText(order, settings, today))}
            target="_blank"
            rel="noopener"
            aria-label={`WhatsApp ${order.name}`}
          >
            <Icon name="whatsapp" />
          </a>
        ) : null}
      </div>
      {next && TELLS[next.to] ? <p className="hint">{TELLS[next.to]}</p> : null}
    </article>
  );
}

type RowOptions = {
  /** A second line under the order. */
  extra?: (o: ListedOrder) => string | undefined;
  /** Say the day on each row, for lists not grouped by day. */
  dated?: boolean;
  /** Show each row's status; off where every row has the same one. */
  pills?: boolean;
};

/** Orders as tappable rows: who, when, what, and where each stands. A table's lanes on a wide screen (site/admin.css). */
export function OrderRows({
  orders,
  settings,
  extra,
  dated = false,
  pills = true,
}: { orders: ListedOrder[]; settings: Settings } & RowOptions) {
  return (
    <ul className="rows table orders-table">
      {orders.map((o) => {
        const more = extra?.(o);
        return (
          <li key={o.id}>
            <Link className="row-link" to="/orders/$id" params={{ id: o.id }}>
              <span className="cell-name">
                {nameOf(o)}
                {o.adminNote ? (
                  <>
                    {" "}
                    <span className="marker" title="You left a note">
                      Note
                    </span>
                  </>
                ) : null}
              </span>
              <span className="row-meta">
                <span className="cell-when">
                  {dated ? `${shortDate(o.pickupDate)}, ` : ""}
                  {slotText(settings, o)}
                </span>
                <span className="sep"> · </span>
                <span>{itemSummary(o.items)}</span>
              </span>
              {pills ? (
                <span className="cell-status">
                  <Pill status={standingOf(o)} />
                </span>
              ) : null}
              {more ? <span className="cell-extra">{more}</span> : null}
              <Icon name="chevron" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Orders as rows under a heading per collection day. */
export function OrdersByDay({
  orders,
  settings,
  today,
  ...options
}: { orders: ListedOrder[]; settings: Settings; today: string } & RowOptions) {
  const days = new Map<string, ListedOrder[]>();
  for (const o of orders) days.set(o.pickupDate, [...(days.get(o.pickupDate) ?? []), o]);
  return (
    <>
      {[...days].map(([date, list]) => (
        <section className="day" key={date}>
          <h2 className="day-head">
            {date >= today ? <A href={`/admin/calendar/${date}`}>{dayName(date, today)}</A> : shortDate(date)}{" "}
            <span className="muted">
              {count(
                list.reduce((n, o) => n + o.cakes, 0),
                "cake",
              )}
            </span>
          </h2>
          <OrderRows orders={list} settings={settings} {...options} />
        </section>
      ))}
    </>
  );
}
