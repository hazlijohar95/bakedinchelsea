import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { EditView } from "../../../../../worker/admin/orders.js";
import { CONFIRM_FIELD, nameOf } from "../../../../../worker/admin/orders.js";
import { MESSAGE_MAX } from "../../../../../worker/domain/catalog.js";
import { ConfirmAlert } from "../../../../components/confirm";
import { useDayHint } from "../../../../components/day";
import { ActionForm, Field } from "../../../../components/forms";
import { Page, title } from "../../../../components/Page";
import { getEdit, saveOrderEdit } from "../../../../server/orders";

// Move an order to another day or time, or change its plaques.

export const Route = createFileRoute("/_shell/orders/$id/edit")({
  loader: ({ params }) => getEdit({ data: { id: params.id } }),
  head: () => title("Change order"),
  component: EditOrder,
});

/** The order's page is this one's parent path, so a link back to it would otherwise mark itself as the current page. */
const EXACT = { exact: true };

function EditForm({ v }: { v: EditView }) {
  const { order } = v;
  const dateInput = useRef<HTMLInputElement>(null);
  /** The day she sent; a warning comes back about that day. */
  const sent = useRef("");
  /** The day she was warned about. Sent back as her yes, which holds for that day only. */
  const [warned, setWarned] = useState("");
  const { hint, check } = useDayHint(v.dayHint);
  return (
    <ActionForm
      action={saveOrderEdit}
      hidden={{ id: order.id, ...(warned ? { [CONFIRM_FIELD]: warned } : {}) }}
      alert={false}
      onError={(error) => setWarned(error.field === CONFIRM_FIELD ? sent.current : "")}
      className="card stack"
    >
      <ConfirmAlert>
        <p>Save anyway if you can fit it in.</p>
      </ConfirmAlert>
      <Field label="Collection day" name="date" className="narrow" hint={hint}>
        {(control) => (
          <input
            type="date"
            min={v.today}
            required
            defaultValue={order.pickupDate}
            ref={dateInput}
            onChange={(e) => check(e.currentTarget.value)}
            {...control}
          />
        )}
      </Field>
      <Field label="Collection time" name="slot" className="narrow">
        {(control) => (
          <select {...control} defaultValue={order.pickupSlot}>
            {v.slots.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      {order.items.map((item, i) => (
        <Field
          // An order's lines have no id of their own; their place in the order is stable.
          // biome-ignore lint/suspicious/noArrayIndexKey: lines are never reordered
          key={i}
          label={`Plaque on ${item.qty}× ${item.name} ${item.sizeLabel}`}
          name={`message-${i}`}
          help={i === 0 ? "Leave it empty for no plaque. The price stays as paid." : undefined}
        >
          {(control) => (
            <input type="text" maxLength={MESSAGE_MAX} autoComplete="off" defaultValue={item.message} {...control} />
          )}
        </Field>
      ))}
      <p className="hint">The customer gets an email with the new details.</p>
      <button
        type="submit"
        className="btn primary big"
        // Enter in a field clicks this too, so the day is always read here before the form goes.
        onClick={() => {
          sent.current = dateInput.current?.value ?? "";
        }}
      >
        {warned ? "Save anyway" : "Save changes"}
      </button>
    </ActionForm>
  );
}

function EditOrder() {
  const v = Route.useLoaderData();
  const { order } = v;
  const name = nameOf(order);
  return (
    <Page>
      <p className="crumb">
        <Link to="/orders/$id" params={{ id: order.id }} activeOptions={EXACT}>
          {name}
        </Link>
      </p>
      <h1>Change {name}'s order</h1>
      <EditForm v={v} />
      <p className="after">
        <Link className="tap" to="/orders/$id" params={{ id: order.id }} activeOptions={EXACT}>
          Keep it as it is
        </Link>
      </p>
    </Page>
  );
}
