import { useEffect, useState } from "react";
import type { bakingList, ListedOrder } from "../../worker/admin/calendar.js";
import { type Settings, slotText } from "../../worker/domain/settings.js";

/** What to bake for a day, and the plaques to pipe. */
export function BakingList({ list, settings }: { list: ReturnType<typeof bakingList>; settings: Settings }) {
  return (
    <>
      <ul className="bake">
        {list.rows.map((r) => (
          <li key={`${r.name}\u0000${r.sizeLabel}`}>
            <span className="qty">{r.qty}×</span>{" "}
            <span className="cake">
              {r.name} <span className="size">{r.sizeLabel}</span>
            </span>
          </li>
        ))}
      </ul>
      {list.plaques.length ? (
        <>
          <p className="sub">Plaques to pipe</p>
          <ul className="plaques">
            {list.plaques.map((p, n) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: one order can pipe the same words twice
              <li key={`${p.orderId}-${n}`}>
                <mark>{p.message}</mark>{" "}
                <span className="muted">
                  {p.qty > 1 ? `${p.qty}× ` : ""}
                  {p.cake} {p.sizeLabel} for {p.customer}, {slotText(settings, p)}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}

/** Prints the page. Hidden until the page has loaded, since before then it can't do anything. */
export function PrintButton() {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <button type="button" className="btn small no-print" hidden={!ready} onClick={() => window.print()}>
      Print
    </button>
  );
}

/** The printed sheet: one block per order, in the order of the day, with everything the customer asked for. */
export function PrintSheet({ orders, settings }: { orders: ListedOrder[]; settings: Settings }) {
  if (!orders.length) return null;
  return (
    <section className="print-only setup-sheet">
      <h2>Collections</h2>
      {orders.map((o) => (
        <article key={o.id}>
          <h3>
            {slotText(settings, o)}, {o.name}
          </h3>
          <ul>
            {o.items.map((i, n) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: an order's lines are never reordered
              <li key={n}>
                {i.qty}× {i.name} {i.sizeLabel}
                {i.message ? (
                  <>
                    {" "}
                    with plaque <mark>{i.message}</mark>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
          {o.note ? <p className="note">{o.note}</p> : null}
        </article>
      ))}
    </section>
  );
}
