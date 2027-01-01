// An order's pieces that more than one screen draws: its cakes, the buttons that move it, and the card on Today.

import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { ListedOrder } from "../../worker/admin/orders.js";
import { ARRIVED, BACK, dayName, FORWARD, itemSummary, nameOf } from "../../worker/admin/orders.js";
import { count, STATUS_LABEL, whatsapp } from "../../worker/admin/ui.js";
import { addDays, shortDate } from "../../worker/domain/dates.js";
import { rm } from "../../worker/domain/money.js";
import { type Standing, standingOf } from "../../worker/domain/order.js";
import { type Settings, slotText } from "../../worker/domain/settings.js";
import { whatsappText } from "../../worker/emails/messages.js";
import { EMAIL_HOLD_MS } from "../../worker/result.js";
import { moveOrder, startBaking } from "../server/orders";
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
      <span className="note-label">Internal note</span>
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

/**
 * Start baking everything for a day in one tap, once there are a few to start. It carries the orders she can see, so
 * one paid for since isn't started without her knowing.
 */
export function StartAll({
  orders,
  day,
  back,
}: {
  orders: Pick<ListedOrder, "id" | "status">[];
  day: string;
  back: string;
}) {
  const waiting = orders.filter((o) => o.status === "paid");
  if (waiting.length < 2) return null;
  return (
    <ActionForm action={startBaking} hidden={{ ids: waiting.map((o) => o.id).join(), back }} className="start-all">
      <button
        type="submit"
        className="btn small"
        data-confirm={`Mark all ${waiting.length} orders for ${day} as baking? Customers won't be notified.`}
      >
        Mark all as baking ({waiting.length})
      </button>
    </ActionForm>
  );
}

/** What to say after a move: who and where it stands now, with a way back while there is one. */
export /** Whether the customer's email can still be stopped. `due` is when it goes, by the server's clock. */
function EmailDue({ due }: { due: number }) {
  // A phone's clock can be wrong, so it never counts down from more than the whole wait.
  const [left] = useState(() => Math.min(due - Date.now(), EMAIL_HOLD_MS));
  const [gone, setGone] = useState(left <= 0);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setGone(true), left);
    return () => clearTimeout(timer);
  }, [left]);
  return gone
    ? "Customer notification sent."
    : `The customer is notified in ${EMAIL_HOLD_MS / 1000} seconds. Undo to cancel.`;
}

function MovedFlash({
  order,
  standing,
  back,
  due,
}: {
  order: Pick<ListedOrder, "id" | "name">;
  standing: Standing;
  back: string;
  /** When the customer's email goes, if this move sends one that Undo can stop; otherwise 0. */
  due: number;
}) {
  const undo = BACK[standing];
  return (
    <>
      <span>
        <strong>{nameOf(order)}</strong>: {ARRIVED[standing] ?? STATUS_LABEL[standing]}.{" "}
        {due ? <EmailDue key={due} due={due} /> : null}
      </span>
      {undo ? <MoveForm id={order.id} from={standing} to={undo.to} back={back} label="Undo" cls="small" undo /> : null}
    </>
  );
}

/** What an undo adds, by whether the customer had already been emailed about the step it undid. */
const UNDONE: Record<string, string> = {
  "0": " The customer wasn't notified.",
  "1": " The customer was already notified by email, so contact them about the change.",
};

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
    const due = Number(query.get("due"));
    return query.get("s") === standing ? <MovedFlash order={order} standing={standing} back={back} due={due} /> : null;
  }
  if (m === "undone") {
    return (
      <span>
        <strong>{nameOf(order)}</strong>: status reverted.{UNDONE[query.get("told") ?? ""] ?? ""}
      </span>
    );
  }
  if (m === "stale") return <span>This order was already updated. Showing the current status.</span>;
  return null;
}

/**
 * An order on today's timeline: who, what to hand over, where it stands and the one next step. `notice`: she has just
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
  const done = standing === "collected";
  return (
    <article
      className={done ? "pickup done" : "pickup"}
      id={`o-${order.id}`}
      ref={ref}
      tabIndex={notice ? -1 : undefined}
    >
      <div className="pickup-what">
        <h4>
          <Link to="/orders/$id" params={{ id: order.id }}>
            {order.name}
          </Link>
        </h4>
        {done ? null : <ItemList items={order.items} />}
      </div>
      {standing === "paid" ? null : <Pill status={standing} />}
      {done ? null : (
        <div className="pickup-actions">
          {next ? (
            <MoveForm id={order.id} from={standing} to={next.to} back={here} label={next.label} cls="small" />
          ) : null}
          {standing === "ready" && order.phone ? (
            <a
              className="btn small wa"
              href={whatsapp(order.phone, whatsappText(order, settings, today))}
              target="_blank"
              rel="noopener"
              aria-label={`WhatsApp ${order.name}`}
            >
              <Icon name="whatsapp" />
            </a>
          ) : null}
        </div>
      )}
      {!done && order.note ? <p className="note">{order.note}</p> : null}
      {done ? null : <AdminNote note={order.adminNote} />}
      {message}
    </article>
  );
}

type RowOptions = {
  /** A second line under the order. */
  extra?: (o: ListedOrder) => string | undefined;
  /** Say the day on each row, for lists not grouped by day. */
  dated?: boolean;
  /** The status that goes without saying in this list; only the others are shown. */
  usual?: Standing;
};

/** Orders as tappable rows: who, when, what, and where each stands. A table's lanes on a wide screen (site/admin.css). */
export function OrderRows({
  orders,
  settings,
  extra,
  dated = false,
  usual,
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
                    <span className="marker" title="Has an internal note">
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
                <span>{itemSummary(o.items)}</span>
              </span>
              {standingOf(o) !== usual ? (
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
  bake = false,
  ...options
}: {
  orders: ListedOrder[];
  settings: Settings;
  today: string;
  /** Offer to start a day's baking at once, for today and tomorrow. */
  bake?: boolean;
} & RowOptions) {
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
            {bake && date <= addDays(today, 1) ? (
              <StartAll orders={list} day={dayName(date, today).toLowerCase()} back="/admin/orders" />
            ) : null}
          </h2>
          <OrderRows orders={list} settings={settings} {...options} />
        </section>
      ))}
    </>
  );
}
