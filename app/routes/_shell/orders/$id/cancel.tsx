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
      <h1>Cancel {name}'s order?</h1>
      <p className="lede">
        {dateWord} <strong>{when}</strong>
      </p>
      <div className="card">
        <ItemList items={order.items} />
        <p>
          {order.status === "pending_payment"
            ? "They haven't paid. Their payment link stops working and the day frees up."
            : `They paid ${rm(order.totalSen)}. ${
                policy.percent === 100
                  ? "Cancelled today, your refund policy gives back all of it."
                  : `If they are cancelling, your refund policy gives back ${policy.sen ? `${rm(policy.sen)} (${policy.percent}%)` : "nothing"} today. If you are, it promises all of it.`
              } Cancelling doesn't send the refund: you choose the amount on the next page.`}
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
