import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { dateTime } from "../../../../worker/domain/dates.js";
import { ActionForm } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { EntryFields } from "../../../components/priority";
import { A, Calm } from "../../../components/ui";
import { addPriority, getPriorityList } from "../../../server/priority";

export const Route = createFileRoute("/_shell/priority/")({
  staticData: { section: "priority" },
  loader: () => getPriorityList(),
  head: () => title("Priority list"),
  component: PriorityList,
});

type Next = Awaited<ReturnType<typeof getPriorityList>>["next"];
type Entry = Awaited<ReturnType<typeof getPriorityList>>["entries"][number];

/**
 * Whether the list can do anything at the next pop-up: it only matters in an early window, which needs an opening
 * time and early access hours.
 */
function EarlyNotice({ next }: { next: Next }) {
  if (!next)
    return (
      <p className="notice" role="note">
        No pop-up is coming up. When you make the next one, set when pre-orders open and an early access time, and
        everyone here can pre-order first.
      </p>
    );
  const link = <A href={`/admin/popups/${next.id}`}>{next.title}</A>;
  if (!next.earlyFrom)
    return (
      <p className="notice is-warning" role="note">
        {link} has no early access, so nobody on this list can order before everyone else. In the pop-up, set when
        pre-orders open and the early access hours.
      </p>
    );
  return (
    <p className="notice" role="note">
      For {link}, everyone here can pre-order from {dateTime(next.earlyFrom)}. Everyone else from{" "}
      {dateTime(next.opensAt ?? next.earlyFrom)}.
    </p>
  );
}

function UsedPill({ entry }: { entry: Entry }) {
  if (!entry.usedBy) return null;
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
          {e.phone && e.email ? <span className="sep"> · </span> : null}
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

function Entries({ entries }: { entries: Entry[] }) {
  // The whole list is already here, so finding someone needs no trip to the server.
  const [query, setQuery] = useState("");
  const found = entries.filter((e) => matches(e, query));
  return (
    <>
      <div className="list-tools">
        <search className="search">
          <label className="sr-only" htmlFor="f-q">
            Find someone on the list
          </label>
          <Icon name="search" />
          <input
            type="search"
            id="f-q"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Name, phone, email or note"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </search>
        <p className="muted" role="status">
          {query.trim() ? `${found.length} of ${entries.length}` : ""}
        </p>
      </div>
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
      ) : (
        <Calm>Nobody matches “{query.trim()}”.</Calm>
      )}
    </>
  );
}

function PriorityList() {
  const v = Route.useLoaderData();
  const [adding, setAdding] = useState(false);
  return (
    <Page>
      <header className="page-head">
        <h1>Priority list {v.entries.length ? <span className="count">{v.entries.length}</span> : null}</h1>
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
      <p className="lede">
        They pre-order first at the next pop-up, once each, with the phone number or email here.
        {v.entries.length ? ` ${v.waiting} still to use it` : ""}
        {v.toCheck ? `, ${v.toCheck} with a note to check` : ""}
        {v.entries.length ? "." : ""}
      </p>
      <section id="add" className="add-panel" aria-label="Add someone" hidden={!adding}>
        {/* A new form after each one added, so the boxes are empty for the next person. */}
        <ActionForm action={addPriority} className="card stack" key={v.entries.map((e) => e.id).join()}>
          <EntryFields entry={{ name: "", phone: "", email: "", note: "" }} submit="Add to the list" />
        </ActionForm>
      </section>
      <EarlyNotice next={v.next} />
      {v.entries.length ? <Entries entries={v.entries} /> : <Calm>Nobody on the list yet.</Calm>}
    </Page>
  );
}
