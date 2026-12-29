import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { dateTime } from "../../../../worker/domain/dates.js";
import { ActionForm } from "../../../components/forms";
import { Page, title } from "../../../components/Page";
import { EntryFields } from "../../../components/priority";
import { A } from "../../../components/ui";
import { SendInvite } from "../../../components/waitlist";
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
        <Link to="/priority" activeOptions={{ exact: true }}>
          Priority list
        </Link>
      </p>
      <h1>{e.name}</h1>
      <p className="lede">
        Number {e.position} on the list, added {dateTime(e.createdAt)}.{" "}
        {used ? (
          <>
            Their early access is used by pass <A href={`/admin/orders/${used.orderId}`}>{used.orderId}</A> for{" "}
            <A href={`/admin/popups/${used.popupId}`}>{used.popupTitle}</A>
            {used.status === "pending_payment" ? ", which is still being paid" : ""}.
          </>
        ) : (
          "Hasn't used their early access yet."
        )}
      </p>
      <div className="split">
        <div className="split-main">
          <ActionForm action={savePriority} hidden={{ id: e.id }} className="card stack">
            <EntryFields entry={e} submit="Save" />
          </ActionForm>
        </div>
        <div className="split-side">
          {e.link ? (
            <section className="panel stack" aria-labelledby="link-h">
              <h2 id="link-h">Their link to {e.link.popup}</h2>
              <SendInvite
                url={e.link.url}
                message={e.link.message}
                phone={e.phone}
                hint={
                  e.email
                    ? "It lets them pre-order early, whatever details they type. If the email didn't reach them, send it yourself."
                    : "It lets them pre-order early, whatever details they type. They have no email here, so send it yourself."
                }
              />
            </section>
          ) : null}
          <ActionForm action={removePriority} hidden={{ id: e.id }} className="no-print">
            <button
              type="submit"
              className="btn small danger"
              data-confirm={`Remove ${e.name} from the priority list? ${used ? "Their pass stays as it is." : "They lose their early access."} This can't be undone.`}
            >
              Remove from the list
            </button>
          </ActionForm>
        </div>
      </div>
    </Page>
  );
}
