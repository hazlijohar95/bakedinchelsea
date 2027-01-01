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

/** Emails just this person their link, letting them in first if nobody has. */
function EmailThem({ e, link, label, confirm }: { e: Entry; link: PlaceLink; label: string; confirm?: string }) {
  return (
    <ActionForm
      action={emailPriorityOne}
      hidden={{ id: e.id, popupId: link.popup.id, sentAt: link.sentAt ?? "" }}
      confirm={confirm}
    >
      <button type="submit" className={link.telling === "sent" ? "btn" : "btn primary"}>
        {label}
      </button>
    </ActionForm>
  );
}

/** Letting just this person pre-order, and telling them, or how that went and a way to email them again. */
function LetIn({ e, link }: { e: Entry; link: PlaceLink }) {
  const { title } = link.popup;
  switch (link.telling) {
    case "sent":
      return (
        <>
          <p>
            They can pre-order now. Emailed to {e.email}
            {link.sentAt ? ` on ${dateTime(link.sentAt)}` : ""}.
          </p>
          {link.canSend ? (
            <EmailThem e={e} link={link} label="Email them again" confirm={`Email ${e.email} their link again?`} />
          ) : null}
        </>
      );
    case "failed":
      return (
        <>
          <p className="alert" role="note">
            We couldn't reach {e.email}. We keep trying, but check the address, or send their link yourself.
          </p>
          <EmailThem e={e} link={link} label="Try again now" />
        </>
      );
    case "waiting":
      return (
        <>
          <p>They can pre-order now, but we haven't emailed them yet.</p>
          <EmailThem e={e} link={link} label={`Email ${e.name} now`} />
        </>
      );
    case "bought":
      return <p>A pass for {title} already has this email, so we don't email them about it.</p>;
    case "no_slices":
      return <p>No slices are free right now. We'll email them if one is.</p>;
  }
  if (link.letIn || (link.works && !e.email)) return <p>They can pre-order now. Send them the link.</p>;
  return (
    <EmailThem
      e={e}
      link={link}
      label={e.email ? `Email ${e.name}` : `Let ${e.name} pre-order now`}
      confirm={`${e.email ? `Email ${e.name} about` : `Let ${e.name} into`} ${title}? They can pre-order and pay straight away. Nobody else is told.`}
    />
  );
}

/** What saving a new address sends, once they're let in and there's something to tell them. */
function savingEmails({ email, link }: Entry): string | undefined {
  if (!link?.letIn || link.telling === "bought" || link.telling === "no_slices") return undefined;
  return email
    ? "Change it and we email them a new link straight away. The old one stops working."
    : "Add one and we email them their link straight away.";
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
            <EntryFields entry={e} submit="Save" emailed={savingEmails(e)} />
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
