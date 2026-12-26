import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { dateTime } from "../../../../worker/domain/dates.js";
import { ActionForm } from "../../../components/forms";
import { Page, title } from "../../../components/Page";
import { EntryFields } from "../../../components/priority";
import { A } from "../../../components/ui";
import { getPriorityEntry, removePriority, savePriority } from "../../../server/priority";

export const Route = createFileRoute("/_shell/priority/$id")({
  staticData: { section: "priority" },
  loader: async ({ params }) => {
    const entry = await getPriorityEntry({ data: { id: params.id } });
    if (!entry) throw notFound();
    return entry;
  },
  head: ({ loaderData }) => title(loaderData?.name ?? "Priority list"),
  component: PriorityEntry,
});

function PriorityEntry() {
  const e = Route.useLoaderData();
  const used = e.usedBy;
  return (
    <Page>
      <p className="crumb">
        <Link to="/priority">Priority list</Link>
      </p>
      <h1>
        {e.position}. {e.name}
      </h1>
      <p className="lede">
        {used ? (
          <>
            Their early access is used by pass <A href={`/admin/orders/${used.orderId}`}>{used.orderId}</A> for{" "}
            <A href={`/admin/popups/${used.popupId}`}>{used.popupTitle}</A>
            {used.status === "pending_payment" ? ", which is still being paid" : ""}.
          </>
        ) : (
          "Hasn't used their early access yet."
        )}{" "}
        Added {dateTime(e.createdAt)}.
      </p>
      <div className="split">
        <div className="split-main">
          <ActionForm action={savePriority} hidden={{ id: e.id }} className="card stack">
            <EntryFields entry={e} submit="Save" />
          </ActionForm>
        </div>
        <div className="split-side">
          <ActionForm action={removePriority} hidden={{ id: e.id }} className="panel no-print">
            <h2>Remove from the list</h2>
            <p className="hint">
              {used ? "Their pass stays as it is." : "They lose their early access."} This can't be undone.
            </p>
            <button
              type="submit"
              className="btn small danger"
              data-confirm={`Remove ${e.name} from the priority list?`}
            >
              Remove
            </button>
          </ActionForm>
        </div>
      </div>
    </Page>
  );
}
