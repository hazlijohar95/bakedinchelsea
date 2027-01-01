import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { whatsapp } from "../../../../worker/admin/ui.js";
import { WhoWhen } from "../../../components/early";
import { ActionForm } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Matching, SearchBox } from "../../../components/list";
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
  all: { label: "Everyone", has: () => true },
  waiting: { label: "Not ordered yet", has: (e) => !e.usedBy && e.telling !== "bought" },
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
        No pop-up is coming up. Give the next one early access, and everyone here can pre-order first.
      </p>
    );
  const link = <A href={`/admin/popups/${next.id}`}>{next.title}</A>;
  if (!next.earlyFrom)
    return (
      <p className="notice is-warning" role="note">
        {link} has no early access, so this list can't order first. Set when pre-orders open and the early access hours.
      </p>
    );
  return (
    <section className="notice stack" aria-labelledby="next-h">
      <h2 id="next-h">{link}</h2>
      <WhoWhen from={next.earlyFrom} until={next.opensAt} kept={next.listReserve} listOpen={next.listOpen} now={now} />
      {next.listReserve ? null : (
        <p className="with-help">
          <A className="tap" href={`/admin/popups/${next.id}`}>
            Keep some slices for this list
          </A>
          <Help id="help-reserve" about="keeping slices">
            None are kept now, so others with early access could take them all.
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
          <h2 id="tell-h">Tell them</h2>
          <Help id="help-tell" about="these emails">
            Each gets their own link, which lets them in whatever details they type.{" "}
            {emails.started
              ? "They can pre-order now. Emails go in batches, every 10 minutes. Anyone you add or correct is emailed straight away. Whoever hasn't ordered gets a last call 12 hours before everyone can."
              : "They can pre-order as soon as you press the button. To tell just one person, open their page."}
          </Help>
        </div>
        <A className="tap" href={`/admin/popups/${next.id}/emails`}>
          See the emails
        </A>
      </div>
      {emails.started ? (
        <div className="sending">
          <p>
            <strong>
              {emails.told} of {emails.of}
            </strong>{" "}
            emailed that they can pre-order
          </p>
          <Meter of={emails.of} parts={[{ n: emails.told, tone: "sold" }]} />
        </div>
      ) : (
        <ActionForm action={emailPriority} hidden={{ popupId: next.id }}>
          <button
            type="submit"
            className="btn primary"
            data-confirm={`${left ? `Email ${people} about` : "Open"} ${next.title}${left ? "" : " to the whole list"}? They can pre-order and pay straight away. Check its date, price and times first.`}
          >
            {left ? `Email ${people}` : "Let them all pre-order now"}
          </button>
        </ActionForm>
      )}
      {failed ? (
        <p className="alert" role="note">
          <span>
            <A href="/admin/priority?show=failed" stay>
              {failed} {failed === 1 ? "email" : "emails"}
            </A>{" "}
            didn't get through. Correct the address on their page and we email them again, or send their link on
            WhatsApp.
          </span>
        </p>
      ) : null}
      {byHand.length ? (
        <details className="fold">
          <summary>
            {byHand.length} to tell yourself, with no email or one that failed: send their link on WhatsApp
          </summary>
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
  sent: { text: "Emailed" },
  failed: { text: "Email failed", waits: true },
  bought: { text: "Has a pass" },
  no_slices: { text: "Not emailed yet", waits: true },
  waiting: { text: "Not emailed yet", waits: true },
};

function UsedPill({ entry }: { entry: Entry }) {
  if (!entry.usedBy) {
    const telling = entry.telling && TELLING[entry.telling];
    if (telling) return <span className={telling.waits ? "pill wait" : "pill"}>{telling.text}</span>;
    return entry.letIn ? <span className="pill">Can pre-order</span> : null;
  }
  return entry.usedBy.status === "pending_payment" ? (
    <span className="pill wait">Paying now</span>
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

function EntryRow({ e }: { e: Entry }) {
  return (
    <li>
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
  return (
    <>
      <div className="list-tools">
        <SearchBox
          label="Find someone on the list"
          placeholder="Name, phone, email or note"
          query={query}
          href={(q) => `/admin/priority${q ? `?q=${encodeURIComponent(q)}` : ""}`}
        />
      </div>
      {query ? (
        <Matching query={query} found={found.length > 0} />
      ) : (
        <nav className="chips" aria-label="Which people">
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
              <EntryRow key={e.id} e={e} />
            ))}
          </ul>
        </>
      ) : query ? null : (
        <Calm>{show === "failed" ? "Every email got through." : "Everyone has ordered."}</Calm>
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
        submit="Add to the list"
        emailed={emailed ? "We email them their link as soon as you add them." : undefined}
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
          {adding ? "Done adding" : "Add someone"}
        </button>
      </header>
      <section id="add" className="add-panel" aria-label="Add someone" hidden={!adding}>
        {/* A new form after each one added, so the boxes are empty for the next person. */}
        <AddForm key={v.entries.map((e) => e.id).join()} emailed={v.emails?.started ?? false} />
      </section>
      <EarlyNotice next={v.next} now={v.now} />
      {v.next ? <TellThem next={v.next} emails={v.emails} entries={v.entries} /> : null}
      {v.entries.length ? (
        <Entries entries={v.entries} query={q.trim()} show={show} />
      ) : (
        <Calm>Nobody on the list yet.</Calm>
      )}
    </Page>
  );
}
