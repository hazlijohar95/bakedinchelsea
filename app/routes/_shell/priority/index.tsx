import { createFileRoute } from "@tanstack/react-router";
import { dateTime } from "../../../../worker/domain/dates.js";
import { ActionForm } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { EntryFields } from "../../../components/priority";
import { A } from "../../../components/ui";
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
      <p className="alert" role="note">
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

function PriorityList() {
  const v = Route.useLoaderData();
  return (
    <Page>
      <h1>Priority list {v.entries.length ? <span className="count">{v.entries.length}</span> : null}</h1>
      <p className="lede">
        People who asked to be served first. Each can pre-order once in the next pop-up's early access, with the phone
        number or email here, before pre-orders open to everyone.
      </p>
      <EarlyNotice next={v.next} />
      {v.entries.length ? (
        <>
          <p className="muted">
            {v.waiting} still to use their early access{v.toCheck ? `, ${v.toCheck} with a note to check` : ""}.
          </p>
          <ul className="rows card">
            {v.entries.map((e) => (
              <li key={e.id}>
                <A className="row-link" href={`/admin/priority/${e.id}`}>
                  <span className="row-text">
                    <strong>
                      {e.position}. {e.name}
                    </strong>
                    <span className="muted break">{[e.phone, e.email].filter(Boolean).join(" · ")}</span>
                    {e.note ? <span className="date-passed">{e.note}</span> : null}
                  </span>
                  <UsedPill entry={e} />
                  <Icon name="chevron" />
                </A>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="muted">Nobody on the list yet.</p>
      )}
      <h2 className="section-head" id="add">
        Add someone
      </h2>
      {/* A new form after each one added, so the boxes are empty for the next person. */}
      <ActionForm action={addPriority} className="card stack" key={v.entries.map((e) => e.id).join()}>
        <EntryFields entry={{ name: "", phone: "", email: "", note: "" }} submit="Add to the list" />
      </ActionForm>
    </Page>
  );
}
