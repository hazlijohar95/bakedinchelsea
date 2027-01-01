import { createFileRoute, Link } from "@tanstack/react-router";
import { nameOf } from "../../../../../worker/admin/shared/orders.js";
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
  const { order, standing, dateWord, when, policy } = Route.useLoaderData();
  const id = order.id;
  const name = nameOf(order);
  return (
    <Page>
      <p className="crumb">
        <Link to="/orders/$id" params={{ id }} activeOptions={EXACT}>
          {name}
        </Link>
      </p>
      <h1>Cancel order for {name}?</h1>
      <p className="lede">
        {dateWord} <strong>{when}</strong>
      </p>
      <div className="card">
        <ItemList items={order.items} />
        <p>
          {order.status === "pending_payment"
            ? "This order is unpaid. Cancelling disables the payment link and releases the capacity held for it."
            : `Paid: ${rm(order.totalSen)}. ${
                policy.percent === 100
                  ? "Refund policy today: full refund."
                  : `Refund policy today: ${policy.sen ? `${rm(policy.sen)} (${policy.percent}%)` : "no refund"} if the customer cancels, full refund if the shop cancels.`
              } Refunds aren't automatic. Issue the refund on the next page.`}
        </p>
        <p>The customer will be notified by email. This action can't be undone.</p>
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
