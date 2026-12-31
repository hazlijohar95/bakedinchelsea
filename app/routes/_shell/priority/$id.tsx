import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { dateTime } from "../../../../worker/domain/dates.js";
import { ActionForm } from "../../../components/forms";
import { Page, title } from "../../../components/Page";
import { EntryFields } from "../../../components/priority";
import { A } from "../../../components/ui";
import { SendInvite } from "../../../components/waitlist";
import { emailPriorityOne, getPriorityEntry, removePriority, savePriority } from "../../../server/priority";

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

type Entry = Awaited<ReturnType<typeof getPriorityEntry>> & {};
type PlaceLink = NonNullable<Entry["link"]>;

/** Letting just this person pre-order, and telling them, or how that went. */
function LetIn({ e, link }: { e: Entry; link: PlaceLink }) {
  if (link.failed)
    return (
      <p className="alert" role="note">
        We couldn't reach {e.email}. We keep trying, but check the address, or send their link yourself.
      </p>
    );
  if (link.letIn || (link.works && !e.email))
    return (
      <p>
        They can pre-order now.{" "}
        {link.told ? "We've emailed them." : e.email ? "Their email is on its way." : "Send them the link."}
      </p>
    );
  return (
    <ActionForm action={emailPriorityOne} hidden={{ id: e.id, popupId: link.popup.id }}>
      <button
        type="submit"
        className="btn primary"
        data-confirm={`${e.email ? `Email ${e.name} about` : `Let ${e.name} into`} ${link.popup.title}? They can pre-order and pay straight away. Nobody else is told.`}
      >
        {e.email ? `Email ${e.name}` : `Let ${e.name} pre-order now`}
      </button>
    </ActionForm>
  );
}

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
              <h2 id="link-h">Their link to {e.link.popup.title}</h2>
              <LetIn e={e} link={e.link} />
              <SendInvite
                url={e.link.url}
                message={e.link.message}
                phone={e.phone}
                hint={
                  !e.link.works
                    ? "It won't let them order until you press the button above."
                    : e.email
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
