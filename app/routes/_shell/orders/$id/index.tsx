import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import type { Order, OrderView } from "../../../../../worker/admin/orders.js";
import { BACK, FORWARD, nameOf, TELLS } from "../../../../../worker/admin/orders.js";
import { whatsapp } from "../../../../../worker/admin/ui.js";
import { dateTime, longDate } from "../../../../../worker/domain/dates.js";
import { rm } from "../../../../../worker/domain/money.js";
import { NOTE_MAX } from "../../../../../worker/domain/order.js";
import { slotText } from "../../../../../worker/domain/settings.js";
import { ActionForm, Field } from "../../../../components/forms";
import { Icon } from "../../../../components/Icon";
import { ItemList, MoveForm, useOrderNotice } from "../../../../components/order";
import { Page, title, useQuery } from "../../../../components/Page";
import { A, Contact, Pill } from "../../../../components/ui";
import { getOrder, markOrderRefunded, reinstateOrder, resendEmail, saveOrderNote } from "../../../../server/orders";

export const Route = createFileRoute("/_shell/orders/$id/")({
  loader: ({ params }) => getOrder({ data: { id: params.id } }),
  head: ({ loaderData }) => title(loaderData ? nameOf(loaderData.order) : "Order"),
  component: OrderPage,
});

function Payment({ order }: { order: Order }) {
  if (order.paidAt) {
    return (
      <p className="muted">
        Paid {dateTime(order.paidAt)}
        {order.refundedAt ? `. Refunded ${dateTime(order.refundedAt)}` : ""}
      </p>
    );
  }
  if (order.status === "pending_payment") {
    return (
      <>
        <p className="muted">Not paid yet.{order.holdUntil ? ` Held until ${dateTime(order.holdUntil)}.` : ""}</p>
        {order.paymentUrl ? (
          <p className="muted">
            Payment link to send them:{" "}
            <a href={order.paymentUrl} className="break">
              {order.paymentUrl}
            </a>
          </p>
        ) : null}
      </>
    );
  }
  if (order.refundedAt) return <p className="muted">Refunded {dateTime(order.refundedAt)}</p>;
  return <p className="muted">Not paid.</p>;
}

/** A refund she owes, and, for money that came after she cancelled, the way to bake it after all. */
function RefundNotice({ order, refund }: { order: Order; refund: NonNullable<OrderView["refund"]> }) {
  const { late, bakeable, overDay } = refund;
  const total = rm(order.totalSen);
  return (
    <div className="alert order-alert">
      {late ? (
        <>
          <p>
            <strong>Paid after you cancelled.</strong> {total} arrived for this order.{" "}
            {bakeable ? "Refund it in CHIP, or bake it after all." : "Its day has passed, so refund it in CHIP."}
          </p>
          {bakeable && overDay ? <p>{overDay}</p> : null}
        </>
      ) : (
        <p>
          <strong>Refund owed.</strong> They paid {total} and the order is cancelled. Refund it in CHIP, then mark it
          refunded.
        </p>
      )}
      <div className="row">
        {late && bakeable ? (
          <ActionForm action={reinstateOrder} hidden={{ id: order.id }}>
            <button type="submit" className="btn small">
              Bake it after all
            </button>
          </ActionForm>
        ) : null}
        <ActionForm action={markOrderRefunded} hidden={{ id: order.id }}>
          <button
            type="submit"
            className="btn small"
            data-confirm={`Have you sent ${total} back to ${order.name} in CHIP? Marking it refunded emails them that it is on its way.`}
          >
            Mark refunded
          </button>
        </ActionForm>
      </div>
      {late && bakeable ? <p className="hint">Baking it emails the customer their booking confirmation.</p> : null}
    </div>
  );
}

/** A customer email that didn't send, with a resend and a WhatsApp to tell them instead. */
function FailedNotice({ order, failed, text }: { order: Order; failed: OrderView["failed"][number]; text: string }) {
  return (
    <div className="alert order-alert">
      <p>
        <strong>{failed.title}.</strong> {failed.todo}
      </p>
      <div className="row">
        {order.email ? (
          <ActionForm action={resendEmail} hidden={{ id: order.id, what: failed.what }}>
            <button type="submit" className="btn small">
              Resend email
            </button>
          </ActionForm>
        ) : null}
        {order.phone ? (
          <a className="btn small wa" href={whatsapp(order.phone, text)} target="_blank" rel="noopener">
            <Icon name="whatsapp" />
            WhatsApp
          </a>
        ) : null}
      </div>
    </div>
  );
}

/** Shown once the page has hydrated: before then the button would do nothing. */
function PrintButton() {
  const hydrated = useHydrated();
  return (
    <button type="button" className="btn small no-print" hidden={!hydrated} onClick={() => window.print()}>
      Print label
    </button>
  );
}

function NoteForm({ order }: { order: Order }) {
  return (
    <ActionForm action={saveOrderNote} hidden={{ id: order.id }} className="card stack note-form">
      <Field label="Your note" name="note" hint="Only you see this. It shows on the order's card and in lists.">
        {(control) => (
          // Keyed by the saved note, so the box shows it again after a save or someone else's change.
          <textarea key={order.adminNote} rows={2} maxLength={NOTE_MAX} {...control} defaultValue={order.adminNote} />
        )}
      </Field>
      <button type="submit" className="btn small">
        Save note
      </button>
    </ActionForm>
  );
}

/** The box label, shown only when printing. It sits straight inside <main>, which the print styles rely on. */
function PrintLabel({ v }: { v: OrderView }) {
  const { order } = v;
  return (
    <section className="print-label" aria-hidden="true">
      <p className="print-label-id">{order.id}</p>
      <h2>{nameOf(order)}</h2>
      <p>
        <strong>
          {longDate(order.pickupDate)}, {slotText(v.settings, order)}
        </strong>
      </p>
      <ItemList items={order.items} />
      {order.note ? <p className="note">{order.note}</p> : null}
    </section>
  );
}

function OrderPage() {
  const v = Route.useLoaderData();
  const { order, standing } = v;
  const id = order.id;
  const here = `/admin/orders/${id}`;
  const query = useQuery();
  const notice = useOrderNotice(order, here);
  // The notice carries its own Undo after a move, so the one at the bottom steps aside.
  const undoInFlash = notice !== null && query.get("m") === "moved";
  const next = FORWARD[standing];
  const undo = BACK[standing];
  const noticeRef = useRef<HTMLDivElement>(null);
  const noticeKey = notice ? query.toString() : "";
  useEffect(() => {
    if (noticeKey) noticeRef.current?.focus();
  }, [noticeKey]);
  const cakes = order.items.reduce((n, i) => n + i.qty, 0);
  return (
    // A message about this order shows in the page, where focus lands; any other ?m= shows in the usual place.
    <Page flash={notice ? null : undefined}>
      <p className="crumb">
        <A href={v.crumb.href}>{v.crumb.label}</A>
      </p>
      {notice ? (
        <div className="flash" tabIndex={-1} ref={noticeRef}>
          {notice}
        </div>
      ) : null}
      <header className="page-head is-named">
        <h1>{nameOf(order)}</h1>
        <Pill status={standing} />
      </header>
      <p className="lede">
        {v.dateWord}{" "}
        <strong>
          {longDate(order.pickupDate)}, {slotText(v.settings, order)}
        </strong>
      </p>
      {v.refund ? <RefundNotice order={order} refund={v.refund} /> : null}
      {v.failed.map((f) => (
        <FailedNotice key={f.what} order={order} failed={f} text={v.whatsapp} />
      ))}
      <div className="split">
        <div className="split-side">
          {next ? (
            <section className="panel is-next" aria-labelledby="next-h">
              <h2 id="next-h">Next step</h2>
              <MoveForm id={id} from={standing} to={next.to} back={here} label={next.label} cls="primary big" />
              {TELLS[next.to] ? <p className="hint">{TELLS[next.to]}</p> : null}
              {v.noShow ? (
                <>
                  <MoveForm id={id} from={standing} to="no_show" back={here} label="Didn't collect" cls="big" />
                  <p className="hint">For a cake nobody came for. The customer isn't emailed.</p>
                </>
              ) : null}
            </section>
          ) : null}
          <section className="panel" aria-labelledby="contact-h">
            <h2 id="contact-h">Contact</h2>
            <Contact phone={order.phone} email={order.email} text={v.whatsapp} person={order.id} />
          </section>
        </div>
        <div className="split-main">
          <section className="card">
            <h2>{cakes === 1 ? "The cake" : "The cakes"}</h2>
            <ItemList items={order.items} prices />
            {order.note ? (
              <p className="note">
                <span className="note-label">Customer's note</span>
                {order.note}
              </p>
            ) : null}
            <p className="total">
              <span>Total</span> <span>{rm(order.totalSen)}</span>
            </p>
            <Payment order={order} />
            {order.kind === "custom" && order.requestId ? (
              <p>
                <A className="tap" href={`/admin/requests/${order.requestId}`}>
                  See the custom request
                </A>
              </p>
            ) : null}
            <div className="row order-tools">
              {v.editable ? (
                <Link className="btn small" to="/orders/$id/edit" params={{ id }}>
                  Change day, time or plaque
                </Link>
              ) : null}
              {v.printable ? <PrintButton /> : null}
            </div>
          </section>
          <NoteForm order={order} />
          <details className="card fold">
            <summary>Order number and history</summary>
            <dl className="facts">
              <div>
                <dt>Order number</dt>
                <dd>{id}</dd>
              </div>
              <div>
                <dt>Placed</dt>
                <dd>{dateTime(order.createdAt)}</dd>
              </div>
              {order.paymentId ? (
                <div>
                  <dt>CHIP payment</dt>
                  <dd className="break">{order.paymentId}</dd>
                </div>
              ) : null}
            </dl>
            <ol className="history">
              {v.history.map((e, n) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the history only grows at the end
                <li key={n}>
                  <span>{e.what}</span>{" "}
                  <span className="muted">
                    {dateTime(e.at)}
                    {e.by ? ` · ${e.by}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          </details>
          {(undo && !undoInFlash) || v.cancellable ? (
            <div className="card other-actions">
              {undo && !undoInFlash ? (
                <MoveForm id={id} from={standing} to={undo.to} back={here} label={undo.label} cls="small" undo />
              ) : null}
              {v.cancellable ? (
                <Link className="btn small danger" to="/orders/$id/cancel" params={{ id }}>
                  Cancel order
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      <PrintLabel v={v} />
    </Page>
  );
}
