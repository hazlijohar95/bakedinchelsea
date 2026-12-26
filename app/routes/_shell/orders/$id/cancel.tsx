import { createFileRoute, Link } from "@tanstack/react-router";
import { nameOf } from "../../../../../worker/admin/orders.js";
import { rm } from "../../../../../worker/domain/money.js";
import { ItemList, MoveForm } from "../../../../components/order";
import { Page, title } from "../../../../components/Page";
import { getCancel } from "../../../../server/orders";

// The confirmation before a cancel: nothing changes until its button is pressed.

export const Route = createFileRoute("/_shell/orders/$id/cancel")({
  loader: ({ params }) => getCancel({ data: { id: params.id } }),
  head: () => title("Cancel order"),
  component: CancelOrder,
});

/** The order's page is this one's parent path, so a link back to it would otherwise mark itself as the current page. */
const EXACT = { exact: true };

function CancelOrder() {
  const { order, standing } = Route.useLoaderData();
  const id = order.id;
  const name = nameOf(order);
  return (
    <Page>
      <p className="crumb">
        <Link to="/orders/$id" params={{ id }} activeOptions={EXACT}>
          {name}
        </Link>
      </p>
      <h1>Cancel {name}'s order?</h1>
      <div className="card">
        <ItemList items={order.items} />
        <p>
          {order.status === "pending_payment"
            ? "They haven't paid. Their payment link stops working and the day frees up."
            : `They paid ${rm(order.totalSen)}. Cancelling doesn't refund it, so send the refund in CHIP yourself. It stays under “To sort out” on Today until you mark it refunded.`}
        </p>
        <p>The customer gets an email that the order is cancelled. You can't undo this.</p>
      </div>
      <div className="other-actions">
        <MoveForm
          id={id}
          from={standing}
          to="cancelled"
          back={`/admin/orders/${id}`}
          label="Cancel order"
          cls="danger solid"
        />
        <Link className="btn" to="/orders/$id" params={{ id }} activeOptions={EXACT}>
          Keep order
        </Link>
      </div>
    </Page>
  );
}
