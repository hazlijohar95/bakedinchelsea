import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { whatsapp } from "../../../../worker/admin/shared/ui.js";
import { WhoWhen } from "../../../components/early";
import { ActionForm } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Matching, rowId, SearchBox, usePlace } from "../../../components/list";
import { Page, title } from "../../../components/Page";
import { EntryFields } from "../../../components/priority";
import { A, Calm, Help, Meter } from "../../../components/ui";
import { addPriority, emailPriority, getPriorityList } from "../../../server/priority";

type ShowId = "all" | "waiting" | "failed";
const SHOW_IDS: ShowId[] = ["all", "waiting", "failed"];

export const Route = createFileRoute("/_shell/priority/")({
  staticData: { section: "priority" },
  validateSearch: (search: Record<string, unknown>): { q?: string; show?: ShowId } => ({
    q: typeof search.q === "string" || typeof search.q === "number" ? String(search.q) : undefined,
    show: SHOW_IDS.find((id) => id === search.show),
  }),
  loader: () => getPriorityList(),
  head: () => title("Priority list"),
  component: PriorityList,
});

type List = Awaited<ReturnType<typeof getPriorityList>>;
type Next = List["next"];
type Entry = List["entries"][number];

/** The list's tabs: who each shows. */
const SHOWS: Record<ShowId, { label: string; has: (e: Entry) => boolean }> = {
  all: { label: "All", has: () => true },
  waiting: { label: "Not ordered", has: (e) => !e.usedBy && e.telling !== "bought" },
  failed: { label: "Email failed", has: (e) => !e.usedBy && e.telling === "failed" },
};

/**
 * Whether the list can do anything at the next pop-up: it only matters in an early window, which needs an opening
 * time and early access hours.
 */
function EarlyNotice({ next, now }: { next: Next; now: string }) {
  if (!next)
    return (
      <p className="notice" role="note">
        No upcoming pop-up. Priority list customers can pre-order first at any pop-up with early access.
      </p>
    );
  const link = <A href={`/admin/popups/${next.id}`}>{next.title}</A>;
  if (!next.earlyFrom)
    return (
      <p className="notice is-warning" role="note">
        {next.inviteOnly ? (
          <>{link} isn't published yet. Once it is, you can let the priority list order.</>
        ) : (
          <>Early access isn't configured for {link}. Set the pre-order opening time and early access hours.</>
        )}
      </p>
    );
  return (
    <section className="notice stack" aria-labelledby="next-h">
      <h2 id="next-h">{link}</h2>
      <WhoWhen
        from={next.earlyFrom}
        until={next.earlyUntil}
        inviteOnly={next.inviteOnly}
        kept={next.listReserve}
        listOpen={next.listOpen}
        invitesOpen={next.invitesOpen}
        now={now}
      />
      {next.listReserve ? null : (
        <p className="with-help">
          <A className="tap" href={`/admin/popups/${next.id}`}>
            Reserve slices for the priority list
          </A>
          <Help id="help-reserve" about="reserved slices">
            No slices are reserved. Other early access customers can buy the full allocation.
          </Help>
        </p>
      )}
    </section>
  );
}

/**
 * Telling the list about the next pop-up: one button opens it to them and starts the emails, and whoever left only a
 * phone number gets theirs from her, by WhatsApp.
 */
function TellThem({ next, emails, entries }: Pick<List, "emails" | "entries"> & { next: NonNullable<Next> }) {
  const byHand = entries.filter((e) => e.message);
  const failed = entries.filter(SHOWS.failed.has).length;
  if (!emails || !(emails.of || byHand.length)) return null;
  // Whoever she has emailed on their own already isn't emailed again.
  const left = emails.of - emails.told;
  const people = `${left} ${left === 1 ? "person" : "people"}`;
  return (
    <section className="card stack" aria-labelledby="tell-h">
      <div className="section-bar">
        <div className="with-help">
          <h2 id="tell-h">Invitations</h2>
          <Help id="help-tell" about="invitations">
            Each customer receives a unique early access link.{" "}
            {emails.started
              ? "Pre-order access is enabled. Emails are sent in batches every 10 minutes. New and corrected entries are emailed immediately. Customers who haven't ordered receive a final reminder 12 hours before pre-orders open to everyone."
              : "Sending enables pre-orders immediately. To invite one customer, open their entry."}
          </Help>
        </div>
        <A className="tap" href={`/admin/popups/${next.id}/emails`}>
          Preview emails
        </A>
      </div>
      {emails.started ? (
        <div className="sending">
          <p>
            <strong>
              {emails.told} of {emails.of}
            </strong>{" "}
            invitations sent
          </p>
          <Meter of={emails.of} parts={[{ n: emails.told, tone: "sold" }]} />
        </div>
      ) : (
        <ActionForm action={emailPriority} hidden={{ popupId: next.id }}>
          <button
            type="submit"
            className="btn primary"
            data-confirm={`${left ? `Send ${next.title} invitations to ${people}` : `Enable ${next.title} pre-orders for the entire list`}? Customers can order and pay immediately. Check the date, price and times first.`}
          >
            {left ? `Send ${left === 1 ? "invitation" : `${left} invitations`}` : "Enable pre-orders"}
          </button>
        </ActionForm>
      )}
      {failed ? (
        <p className="alert" role="note">
          <span>
            <A href="/admin/priority?show=failed" stay>
              {failed} {failed === 1 ? "email" : "emails"}
            </A>{" "}
            failed. Correct the address to resend automatically, or share the link via WhatsApp.
          </span>
        </p>
      ) : null}
      {byHand.length ? (
        <details className="fold">
          <summary>{byHand.length} to contact manually via WhatsApp (no email or delivery failed)</summary>
          <div className="row">
            {byHand.map((e) => (
              <a
                key={e.id}
                className="btn small wa"
                href={whatsapp(e.phone, e.message ?? "")}
                target="_blank"
                rel="noopener"
              >
                <Icon name="whatsapp" />
                {e.name}
              </a>
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}

const TELLING: Record<NonNullable<Entry["telling"]>, { text: string; waits?: boolean }> = {
  sent: { text: "Invited" },
  failed: { text: "Email failed", waits: true },
  bought: { text: "Has pass" },
  no_slices: { text: "Not invited", waits: true },
  waiting: { text: "Not invited", waits: true },
};

function UsedPill({ entry }: { entry: Entry }) {
  if (!entry.usedBy) {
    const telling = entry.telling && TELLING[entry.telling];
    if (telling) return <span className={telling.waits ? "pill wait" : "pill"}>{telling.text}</span>;
    return entry.letIn ? <span className="pill">Access enabled</span> : null;
  }
  return entry.usedBy.status === "pending_payment" ? (
    <span className="pill wait">Payment pending</span>
  ) : (
    <span className="pill done">Pre-ordered</span>
  );
}

/** Whether an entry matches what she typed: any part of the name, email or note, or digits of the phone. */
function matches(e: Entry, query: string): boolean {
  const words = query.trim().toLowerCase();
  if (!words) return true;
  if ([e.name, e.email, e.note].some((text) => text.toLowerCase().includes(words))) return true;
  // Phones are kept as 60123456789, and typed as 012-345 6789.
  const digits = words.replace(/[\s()+-]/g, "").replace(/^0/, "");
  return /^\d+$/.test(digits) && e.phone.replace(/\D/g, "").includes(digits);
}

function EntryRow({ e, last }: { e: Entry; last: boolean }) {
  return (
    <li id={rowId(e.id)} className={last ? "is-last" : undefined}>
      <A className="row-link" href={`/admin/priority/${e.id}`}>
        <span className="cell-num">{e.position}</span>
        <span className="cell-name">{e.name}</span>
        <span className="row-meta">
          <span>{e.phone}</span>
          <span className="cell-one-line">{e.email}</span>
        </span>
        <span className="cell-extra cell-note">{e.note}</span>
        <span className="cell-status">
          <UsedPill entry={e} />
        </span>
        <Icon name="chevron" />
      </A>
    </li>
  );
}

function Entries({ entries, query, show }: { entries: Entry[]; query: string; show: ShowId }) {
  // The whole list is already here, so finding someone needs no trip to the server. A search looks through everyone.
  const found = entries.filter((e) => (query ? matches(e, query) : SHOWS[show].has(e)));
  const here = query ? `?q=${encodeURIComponent(query)}` : show === "all" ? "" : `?show=${show}`;
  const last = usePlace(
    "priority",
    `/admin/priority${here}`,
    found.map((e) => e.id),
  );
  return (
    <>
      <div className="list-tools">
        <SearchBox
          label="Search the priority list"
          placeholder="Name, phone, email or note"
          query={query}
          href={(q) => `/admin/priority${q ? `?q=${encodeURIComponent(q)}` : ""}`}
        />
      </div>
      {query ? (
        <Matching query={query} found={found.length > 0} />
      ) : (
        <nav className="chips" aria-label="Priority list filters">
          {SHOW_IDS.map((id) => (
            <A
              key={id}
              href={`/admin/priority${id === "all" ? "" : `?show=${id}`}`}
              stay
              aria-current={id === show ? "page" : undefined}
            >
              {SHOWS[id].label} <span className="count">{entries.filter(SHOWS[id].has).length}</span>
            </A>
          ))}
        </nav>
      )}
      {found.length ? (
        <>
          <div className="table-head priority-table" aria-hidden="true">
            <span />
            <span>Name</span>
            <span>Phone</span>
            <span>Email</span>
            <span>Note</span>
          </div>
          <ul className="rows table priority-table">
            {found.map((e) => (
              <EntryRow key={e.id} e={e} last={e.id === last} />
            ))}
          </ul>
        </>
      ) : query ? null : (
        <Calm>{show === "failed" ? "No failed emails." : "All customers have ordered."}</Calm>
      )}
    </>
  );
}

/** A form for one person. Its id is theirs, so pressing Add again after a lost answer doesn't add them twice. */
function AddForm({ emailed }: { emailed: boolean }) {
  const [id] = useState(() => crypto.randomUUID());
  return (
    <ActionForm action={addPriority} hidden={{ id }} className="card stack">
      <EntryFields
        entry={{ name: "", phone: "", email: "", note: "" }}
        submit="Add customer"
        emailed={emailed ? "The pre-order link is emailed as soon as the customer is added." : undefined}
      />
    </ActionForm>
  );
}

function PriorityList() {
  const v = Route.useLoaderData();
  const { q = "", show = "all" } = Route.useSearch();
  const [adding, setAdding] = useState(false);
  return (
    <Page>
      <header className="page-head">
        <h1>Priority list</h1>
        <button
          type="button"
          className={adding ? "btn" : "btn primary"}
          aria-expanded={adding}
          aria-controls="add"
          onClick={() => setAdding(!adding)}
        >
          {adding ? "Close" : "Add customer"}
        </button>
      </header>
      <section id="add" className="add-panel" aria-label="Add customer" hidden={!adding}>
        {/* A new form after each one added, so the boxes are empty for the next person. */}
        <AddForm key={v.entries.map((e) => e.id).join()} emailed={v.emails?.started ?? false} />
      </section>
      <EarlyNotice next={v.next} now={v.now} />
      {v.next ? <TellThem next={v.next} emails={v.emails} entries={v.entries} /> : null}
      {v.entries.length ? (
        <Entries entries={v.entries} query={q.trim()} show={show} />
      ) : (
        <Calm>No customers on the priority list.</Calm>
      )}
    </Page>
  );
}
