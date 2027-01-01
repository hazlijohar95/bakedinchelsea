import { createFileRoute, notFound } from "@tanstack/react-router";
import { dateTime } from "../../../../worker/domain/dates.js";
import { ActionForm } from "../../../components/forms";
import { BackToList } from "../../../components/list";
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
            Pre-order access enabled. Invitation emailed to {e.email}
            {link.sentAt ? ` on ${dateTime(link.sentAt)}` : ""}.
          </p>
          {link.canSend ? (
            <EmailThem e={e} link={link} label="Resend email" confirm={`Resend the invitation to ${e.email}?`} />
          ) : null}
        </>
      );
    case "failed":
      return (
        <>
          <p className="alert" role="note">
            Email to {e.email} failed. Check the address or share the link manually.
          </p>
          <EmailThem e={e} link={link} label="Resend email" />
        </>
      );
    case "waiting":
      return (
        <>
          <p>Pre-order access enabled. Invitation not sent yet.</p>
          <EmailThem e={e} link={link} label="Send invitation" />
        </>
      );
    case "bought":
      return <p>This email already has a pass for {title}. No invitation will be sent.</p>;
    case "no_slices":
      return <p>No slices available. The invitation is sent automatically if one is released.</p>;
  }
  if (link.letIn || (link.works && !e.email)) return <p>Pre-order access enabled. Share the link with the customer.</p>;
  return (
    <EmailThem
      e={e}
      link={link}
      label={e.email ? "Send invitation" : "Enable pre-order access"}
      confirm={`${e.email ? `Send ${e.name} an invitation to` : `Enable pre-order access for ${e.name} to`} ${title}? They can order and pay immediately. No one else is notified.`}
    />
  );
}

/** What saving a new address sends, once they're let in and there's something to tell them. */
function savingEmails({ email, link }: Entry): string | undefined {
  if (!link?.letIn || link.telling === "bought" || link.telling === "no_slices") return undefined;
  return email
    ? "Changing the email sends a new link immediately and disables the old one."
    : "Adding an email sends the link immediately.";
}

function PriorityEntry() {
  const e = Route.useLoaderData();
  const used = e.usedBy;
  return (
    <Page>
      <p className="crumb">
        <BackToList list="priority" id={e.id} href="/admin/priority">
          Priority list
        </BackToList>
      </p>
      <h1>{e.name}</h1>
      <p className="lede">
        Position {e.position}. Added {dateTime(e.createdAt)}.{" "}
        {used ? (
          <>
            Early access used: pass <A href={`/admin/orders/${used.orderId}`}>{used.orderId}</A> for{" "}
            <A href={`/admin/popups/${used.popupId}`}>{used.popupTitle}</A>
            {used.status === "pending_payment" ? " (payment pending)" : ""}.
          </>
        ) : (
          "Early access not used."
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
              <h2 id="link-h">Pre-order link: {e.link.popup.title}</h2>
              <LetIn e={e} link={e.link} />
              <SendInvite
                url={e.link.url}
                message={e.link.message}
                phone={e.phone}
                hint={
                  !e.link.works
                    ? "Inactive until you enable access above."
                    : e.email
                      ? "Grants early access to anyone who opens it. Share it manually if the email wasn't received."
                      : "Grants early access to anyone who opens it. No email on file, so share it manually."
                }
              />
            </section>
          ) : null}
          <ActionForm action={removePriority} hidden={{ id: e.id }} className="no-print">
            <button
              type="submit"
              className="btn small danger"
              data-confirm={`Remove ${e.name} from the priority list? ${used ? "Their pass stays valid." : "Their early access will be revoked."} This action can't be undone.`}
            >
              Remove from priority list
            </button>
          </ActionForm>
        </div>
      </div>
    </Page>
  );
}
