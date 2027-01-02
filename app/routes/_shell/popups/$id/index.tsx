import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { type ReactNode, useRef, useState } from "react";
import type { FormError } from "../../../../../worker/admin/app.js";
import { count } from "../../../../../worker/admin/shared/ui.js";
import { dateTime } from "../../../../../worker/domain/dates.js";
import { rm } from "../../../../../worker/domain/money.js";
import { earlyFrom, earlyNow, earlyUntil, inviteOnly, slicesText } from "../../../../../worker/domain/popup.js";
import type { loadPopup, PassRow } from "../../../../../worker/popups/admin.js";
import { WhoWhen } from "../../../../components/early";
import { type Action, ActionForm, FormAlert } from "../../../../components/forms";
import { Icon } from "../../../../components/Icon";
import { Matching, SearchBox } from "../../../../components/list";
import { Page, title } from "../../../../components/Page";
// A type of its own import: read off useEditorGuard, it would put the editor in every screen's bundle.
import type { EditorGuard } from "../../../../components/popup-editor";
import { PopupEditor, useEditorGuard } from "../../../../components/popup-editor";
import { PassStatus, PhasePill, TableScroll } from "../../../../components/popups";
import { A, Calm, Contact, Help, headingOf, Meter } from "../../../../components/ui";
import {
  cancelPass,
  deletePopup,
  duplicatePopup,
  endPreorders,
  getPopup,
  markPassRefunded,
  publishPopup,
  refundPass,
  savePopup,
  unpublishPopup,
} from "../../../../server/popups";

export const Route = createFileRoute("/_shell/popups/$id/")({
  staticData: { section: "popups" },
  validateSearch: (search: Record<string, unknown>): { q?: string; show?: string } => ({
    ...search,
    q: typeof search.q === "string" ? search.q : undefined,
    show: typeof search.show === "string" ? search.show : undefined,
  }),
  loaderDeps: ({ search }) => ({ q: search.q ?? "", show: search.show ?? "" }),
  loader: async ({ params, deps }) => {
    const v = await getPopup({ data: { id: params.id, ...deps } });
    if (!v) throw notFound();
    return v;
  },
  head: ({ loaderData }) => title(loaderData?.popup.title ?? "Pop-ups"),
  component: PopupPage,
});

type View = NonNullable<Awaited<ReturnType<typeof loadPopup>>>;
/** Shows a refused action at the top of the page, where the old admin said it. */
type OnError = (error: FormError) => void;

/** A form that is only a button, acting on this pop-up. Its complaint goes to the top of the page. */
function Button({
  action,
  id,
  label,
  className,
  confirm,
  order,
  onError,
  guard,
}: {
  action: Action;
  id: string;
  label: string;
  className: string;
  confirm?: string;
  order?: string;
  onError: OnError;
  guard: EditorGuard;
}) {
  return (
    <ActionForm action={guard.sent(action)} hidden={order ? { id, order } : { id }} alert={false} onError={onError}>
      <button type="submit" className={`btn ${className}`} data-confirm={confirm}>
        {label}
      </button>
    </ActionForm>
  );
}

function Actions({ v, onError, guard, onEdit }: { v: View; onError: OnError; guard: EditorGuard; onEdit: () => void }) {
  const p = v.popup;
  return (
    <div className="row room-links">
      {v.doorOpen ? (
        <A className="btn primary" href={`/admin/popups/${p.id}/door`}>
          Check-in
        </A>
      ) : null}
      {p.status === "published" ? (
        <button type="button" className="btn quiet" onClick={onEdit}>
          Edit details
        </button>
      ) : null}
      {p.status !== "draft" ? (
        <a className="btn quiet" href={`/popups/${p.id}`} target="_blank" rel="noopener">
          View page
          <Icon name="external" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : null}
      {p.flavours.length && p.status === "published" && v.phase !== "done" ? (
        <Link className="btn quiet" to="/popups/$id/prep" params={{ id: p.id }}>
          Prep list
        </Link>
      ) : null}
      {p.status !== "cancelled" ? (
        <Link className="btn quiet" to="/popups/$id/emails" params={{ id: p.id }}>
          Emails
        </Link>
      ) : null}
      <Button action={duplicatePopup} id={p.id} label="Duplicate" className="quiet" onError={onError} guard={guard} />
    </div>
  );
}

/** How the day went, once it has started. */
function DayEnd({ id, day }: { id: string; day: NonNullable<View["dayEnd"]> }) {
  return (
    <section className="card stack">
      <h2>{day.over ? "Event summary" : "Live summary"}</h2>
      <dl className="facts">
        <div>
          <dt>Pre-orders collected</dt>
          <dd>
            {day.collectedPasses} of {day.paidPasses} passes, {slicesText(day.collectedSlices)}
          </dd>
        </div>
        <div>
          <dt>{day.over ? "No-shows" : "Not collected"}</dt>
          <dd>
            {day.waitingPasses} pass{day.waitingPasses === 1 ? "" : "es"}, {slicesText(day.waitingSlices)}
          </dd>
        </div>
        <div>
          <dt>Walk-ins</dt>
          <dd>
            {slicesText(day.walkins)} × {rm(day.priceSen)} = {rm(day.walkinSen)}
          </dd>
        </div>
        <div>
          <dt>Damaged slices replaced</dt>
          <dd>{slicesText(day.swaps)}</dd>
        </div>
        <div>
          <dt>Revenue</dt>
          <dd>
            <strong>{rm(day.preorderSen + day.walkinSen)}</strong>{" "}
            <span className="muted">
              ({rm(day.preorderSen)} pre-orders, {rm(day.walkinSen)} walk-ins)
            </span>
          </dd>
        </div>
      </dl>
      {day.waitingPasses ? (
        <p>
          <A className="tap" href={`/admin/popups/${id}?show=waiting#passes`}>
            View uncollected passes
          </A>
        </p>
      ) : null}
    </section>
  );
}

/** What has happened to a flavour's slices, in the few words that aren't zero. */
function flavourSays(f: NonNullable<View["sales"]>["flavours"][number]) {
  return [`${f.paid} of ${f.stock} paid`, f.held ? `${f.held} held` : "", f.tally ? `${f.tally} on-site` : ""]
    .filter(Boolean)
    .join(", ");
}

/** Each flavour as a bar that fills as it sells, with what is left at its end. */
function Sales({ v }: { v: View }) {
  const s = v.sales;
  if (!s) return null;
  const atTable = s.flavours.some((f) => f.tally);
  return (
    <section className="card stack">
      <div className="section-bar">
        <div className="with-help">
          <h2>Slices</h2>
          {s.heldSlices || atTable ? (
            <Help id="help-slices" about="the slices">
              {s.heldSlices ? "Held slices are in unpaid checkouts. They're released if payment isn't completed. " : ""}
              {atTable ? "On-site includes walk-ins and replacements for damaged slices." : ""}
            </Help>
          ) : null}
        </div>
        {s.heldSlices || atTable ? (
          <ul className="stock-key" aria-hidden="true">
            <li className="is-sold">Paid</li>
            {s.heldSlices ? <li className="is-held">Held</li> : null}
            {atTable ? <li className="is-table">On-site</li> : null}
          </ul>
        ) : null}
      </div>
      {s.flavours.length ? (
        <ul className="stock">
          {s.flavours.map((f) => (
            <li key={f.name}>
              <strong>{f.name}</strong>
              <span className={f.left > 0 ? "stock__left" : "stock__left is-out"}>
                {f.left > 0 ? `${f.left} left` : "Sold out"}
              </span>
              <Meter
                of={f.stock}
                parts={[
                  { n: f.paid, tone: "sold" },
                  { n: f.held, tone: "held" },
                  { n: f.tally, tone: "table" },
                ]}
              />
              <span className="muted">{flavourSays(f)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Walk-in only. No flavours listed.</p>
      )}
      {s.kept ? (
        <p>
          <strong>{s.kept.list}</strong> reserved for the priority list, <strong>{s.kept.others}</strong> for other
          early access customers
        </p>
      ) : null}
      {s.windows.length ? (
        <dl className="facts">
          {s.windows.map((w) => (
            <div key={w.label}>
              <dt>{w.label}</dt>
              <dd>
                {w.passes} of {s.capacity} passes
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

/** A count in a table, quiet when it is nothing. */
const Num = ({ n }: { n: number | null | undefined }) =>
  n ? <strong>{n}</strong> : <span className="muted">{n ?? "–"}</span>;

/** Each group from joining to collecting, so she can see who early access brought in. */
function Groups({ v }: { v: View }) {
  if (!v.groups.length) return null;
  return (
    <section className="card stack">
      <div className="with-help">
        <h2>Pre-orders by group</h2>
        <Help id="help-groups" about="pre-orders by group">
          Paid counts passes by the type of early access used. For the priority list, Invited means the link was
          emailed.
        </Help>
      </div>
      <TableScroll label="Pre-orders by group">
        <table className="popup-table">
          <thead>
            <tr>
              <th scope="col">Group</th>
              <th scope="col">Joined</th>
              <th scope="col">Invited</th>
              <th scope="col">Paid</th>
              <th scope="col">Collected</th>
            </tr>
          </thead>
          <tbody>
            {v.groups.map((g) => (
              <tr key={g.name}>
                <th scope="row">{g.name}</th>
                <td>
                  <Num n={g.joined} />
                </td>
                <td>
                  <Num n={g.invited} />
                </td>
                <td>
                  <Num n={g.paid} />
                </td>
                <td>
                  <Num n={g.collected} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      {v.phase === "upcoming" || v.phase === "early" ? (
        <WhoWhen
          from={earlyFrom(v.popup)}
          until={earlyUntil(v.popup)}
          inviteOnly={inviteOnly(v.popup)}
          kept={v.sales?.kept?.list ?? 0}
          listOpen={v.popup.listOpen}
          invitesOpen={v.popup.invitesOpen}
          now={v.now}
        />
      ) : null}
    </section>
  );
}

function Refunds({ v, onError, guard }: { v: View; onError: OnError; guard: EditorGuard }) {
  const r = v.refunds;
  if (!r) return null;
  const id = v.popup.id;
  const purchase = (x: PassRow) => (
    <>
      <code className="nowrap">{x.paymentId ?? ""}</code>
      {x.paidAfterCancel && !x.paidAt ? (
        <>
          <br />
          <span className="muted">Paid after cancellation</span>
        </>
      ) : null}
    </>
  );
  return (
    <section className="card stack" id="refunds">
      <div className="row spread">
        <h2>Pending refunds</h2>
        <strong>{rm(r.owedSen)}</strong>
      </div>
      {r.toDo.length ? (
        <>
          <p className="muted">
            Customers have been notified. If a refund was already issued in the CHIP portal, mark it as refunded.
          </p>
          <TableScroll label="Pending refunds">
            <table className="popup-table block-table">
              <thead>
                <tr>
                  <th scope="col">Pass</th>
                  <th scope="col">Name</th>
                  <th scope="col">CHIP purchase</th>
                  <th scope="col">Amount</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {r.toDo.map((x) => (
                  <tr key={x.id}>
                    <td className="nowrap">{x.id}</td>
                    <td>
                      {x.name}
                      <br />
                      <span className="muted nowrap">{x.phone}</span>
                    </td>
                    <td>{purchase(x)}</td>
                    <td className="nowrap">{rm(x.totalSen)}</td>
                    <td>
                      <div className="row refund-actions">
                        {x.paymentId ? (
                          <Button
                            action={refundPass}
                            id={id}
                            order={x.id}
                            label={`Refund ${rm(x.totalSen)}`}
                            className="small"
                            confirm={`Refund ${rm(x.totalSen)} to ${x.name} via CHIP? The refund goes to the original payment method.`}
                            onError={onError}
                            guard={guard}
                          />
                        ) : null}
                        <Button
                          action={markPassRefunded}
                          id={id}
                          order={x.id}
                          label="Mark as refunded"
                          className="small quiet"
                          confirm={`Mark as refunded? Use this only if ${rm(x.totalSen)} was already refunded to ${x.name}.`}
                          onError={onError}
                          guard={guard}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        </>
      ) : (
        <Calm check>No pending refunds.</Calm>
      )}
      {r.done.length ? (
        <details className="refunded">
          <summary>Refunded ({r.done.length})</summary>
          <TableScroll label="Refunded passes">
            <table className="popup-table">
              <thead>
                <tr>
                  <th scope="col">Pass</th>
                  <th scope="col">Name</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Refunded</th>
                </tr>
              </thead>
              <tbody>
                {r.done.map((x) => (
                  <tr key={x.id}>
                    <td className="nowrap">{x.id}</td>
                    <td>{x.name}</td>
                    <td className="nowrap">{rm(x.totalSen)}</td>
                    <td className="muted">{x.refundedAt ? dateTime(x.refundedAt) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        </details>
      ) : null}
    </section>
  );
}

/** Passes, with a search and "not collected yet". The search is the page's address, so it can be shared and kept. */
function Passes({ v, onError, guard }: { v: View; onError: OnError; guard: EditorGuard }) {
  const list = v.passes;
  if (!list) return null;
  const p = v.popup;
  const address = (show: string, q = "") => {
    const query = new URLSearchParams();
    if (q) query.set("q", q);
    if (show) query.set("show", show);
    return `/admin/popups/${p.id}${query.size ? `?${query}` : ""}`;
  };
  const shows = [
    { show: "", label: "All", on: !list.waitingOnly },
    { show: "waiting", label: "Not collected", on: list.waitingOnly },
  ];
  return (
    <section className="card stack" id="passes">
      <div className="section-bar">
        <h2>Passes</h2>
        <SearchBox
          label="Search passes"
          placeholder="Name, code or phone"
          query={list.q}
          href={(q) => address("", q)}
          onSearch={guard.going}
        />
      </div>
      {list.q ? (
        <Matching query={list.q} found={list.shown.length > 0} />
      ) : (
        <nav className="chips" aria-label="Pass filters">
          {shows.map((x) => (
            <A key={x.show} href={address(x.show)} stay aria-current={x.on ? "page" : undefined}>
              {x.label}
            </A>
          ))}
        </nav>
      )}
      {list.shown.length ? (
        <TableScroll label="Passes">
          <table className="popup-table block-table passes-table">
            <thead>
              <tr>
                <th scope="col">Pass</th>
                <th scope="col">Name</th>
                <th scope="col">Slices</th>
                {p.windowMinutes ? <th scope="col">Window</th> : null}
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.shown.map((x) => (
                <tr key={x.id}>
                  <td className="nowrap">
                    {x.id} <PassStatus pass={x} />
                  </td>
                  <td>
                    {x.phone || x.email ? (
                      <A className="tap" href={`/admin/customers/${x.id}`}>
                        {x.name}
                      </A>
                    ) : (
                      x.name || "Details removed"
                    )}
                    {list.waitingOnly ? (
                      <Contact phone={x.phone} email={x.email} />
                    ) : (
                      <>
                        <br />
                        <span className="muted nowrap">{x.phone}</span>
                      </>
                    )}
                  </td>
                  <td>{x.lines}</td>
                  {p.windowMinutes ? <td className="nowrap">{x.window ?? ""}</td> : null}
                  <td className="pass-actions">
                    <a className="tap" href={`/pass/${x.id}?k=${x.accessKey}`} target="_blank" rel="noopener">
                      View pass
                      <span className="sr-only"> for {x.name} (opens in a new tab)</span>
                    </a>
                    {list.cancellable && x.status === "paid" ? (
                      // One pass, usually because its holder asked: the slices go back on sale and the holder is
                      // emailed. Its refund then waits in "Pending refunds".
                      <ActionForm
                        action={guard.sent(cancelPass)}
                        hidden={{ id: p.id, order: x.id }}
                        alert={false}
                        onError={onError}
                        className="pass-cancel"
                      >
                        <button
                          type="submit"
                          className="btn small quiet"
                          data-confirm={`Cancel pass ${x.id} for ${x.name}? ${slicesText(x.slices)} will return to stock and the customer will be notified by email. Issue the refund under Pending refunds.`}
                        >
                          Cancel pass
                        </button>
                      </ActionForm>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      ) : list.q ? null : (
        <Calm check>All passes collected.</Calm>
      )}
    </section>
  );
}

/** What a cancelled pop-up was, in place of a form that can't be used. */
function CancelledDetails({ v }: { v: View }) {
  const p = v.popup;
  return (
    <section className="card stack">
      <h2>Details</h2>
      <dl className="facts">
        <div>
          <dt>Date and time</dt>
          <dd>{v.when}</dd>
        </div>
        <div>
          <dt>Venue</dt>
          <dd>
            {p.venue}, {p.area}
          </dd>
        </div>
        <div>
          <dt>Price per slice</dt>
          <dd>{rm(p.priceSen)}</dd>
        </div>
        {p.cancelledAt ? (
          <div>
            <dt>Cancelled</dt>
            <dd>{dateTime(p.cancelledAt)}</dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

/** The top of a pop-up's page: what and when, how it is selling, and the ways into it. */
function Banner({ v, name, children }: { v: View; name: string; children: ReactNode }) {
  const p = v.popup;
  const s = v.sales;
  return (
    <header className={`room is-blush${p.status === "published" ? "" : " is-quiet"}`}>
      <PhasePill phase={v.phase} />
      <h1>{headingOf(name)}</h1>
      <p className="spaced">
        <span>{v.when}</span>
        <span>{p.venue}</span>
      </p>
      {s ? (
        <ul className="figures">
          <li>
            <strong>{s.paid}</strong> {s.paid === 1 ? "pass" : "passes"} paid
          </li>
          <li>
            <strong>{s.collected}</strong> collected
          </li>
          <li>
            <strong>{s.paidSlices}</strong> of {s.preorderStock} slices paid
          </li>
          {s.heldSlices ? (
            <li>
              <strong>{s.heldSlices}</strong> held
            </li>
          ) : null}
          <li>
            <strong>{rm(s.takenSen)}</strong> revenue
          </li>
        </ul>
      ) : null}
      {children}
    </header>
  );
}

/** What ending pre-orders will do, asked before it does. */
function endQuestion(title: string, { paid, paying, unused }: NonNullable<View["ending"]>) {
  return [
    `End pre-orders for ${title} now? Nobody else can order, including anyone with an invitation.`,
    [
      paid ? `${count(paid, "paid pass", "paid passes")} ${paid === 1 ? "isn't" : "aren't"} affected.` : "",
      paying ? `${count(paying, "person", "people")} paying now can still finish.` : "",
      unused
        ? `${count(unused, "invited customer")} who ${unused === 1 ? "hasn't" : "haven't"} paid will miss out.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
    "This doesn't close the waitlist. To take pre-orders again, change “Pre-orders close” in Edit details.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The rarer, riskier buttons, at the foot of the page away from Publish. */
function OtherActions({ v, onError, guard }: { v: View; onError: OnError; guard: EditorGuard }) {
  const p = v.popup;
  const open = p.status === "published" && v.phase !== "done";
  const unpublish = open && !v.holding;
  const remove = p.status === "draft" && !v.hasPasses;
  if (!unpublish && !open && !remove) return null;
  return (
    <div className="card other-actions">
      {v.ending ? (
        <Button
          action={endPreorders}
          id={p.id}
          label="End pre-orders"
          className=""
          confirm={endQuestion(p.title, v.ending)}
          onError={onError}
          guard={guard}
        />
      ) : null}
      {unpublish ? (
        <Button
          action={unpublishPopup}
          id={p.id}
          label="Unpublish"
          className="quiet"
          confirm={`Unpublish ${p.title}? It will be removed from the website and returned to draft.`}
          onError={onError}
          guard={guard}
        />
      ) : null}
      {open ? (
        <Link className="btn danger" to="/popups/$id/cancel" params={{ id: p.id }}>
          Cancel pop-up
        </Link>
      ) : null}
      {remove ? (
        <Button
          action={deletePopup}
          id={p.id}
          label="Delete draft"
          className="danger"
          confirm={`Delete draft ${p.title}? This action can't be undone.`}
          onError={onError}
          guard={guard}
        />
      ) : null}
      {open && v.holding ? <p className="hint">Can't be unpublished because passes have been sold.</p> : null}
    </div>
  );
}

function PopupPage() {
  const v = Route.useLoaderData();
  const p = v.popup;
  /** A refused action, said at the top of the page; it goes as soon as another form is sent. */
  const [problem, setProblem] = useState<FormError>();
  const [editing, setEditing] = useState(false);
  const guard = useEditorGuard(v, () => setProblem(undefined));
  const details = useRef<HTMLDetailsElement>(null);
  /** The editor is below every pass, so opening it from the top of the page goes there. */
  const edit = () => {
    if (!details.current) return;
    details.current.open = true;
    details.current.querySelector("summary")?.focus({ preventScroll: true });
    details.current.scrollIntoView();
  };
  const refused: OnError = (error) => {
    guard.stayed();
    setProblem(error);
    if (error.field) setEditing(true);
  };
  // The editor starts again when the pop-up changes under it, but not for the versions its own autosave stored.
  const versions = useRef({ mine: new Set<string>(), key: p.updatedAt });
  if (versions.current.key !== p.updatedAt && !versions.current.mine.has(p.updatedAt))
    versions.current.key = p.updatedAt;
  const [heading, setHeading] = useState({ of: v, title: p.title });
  const editor = v.editor ? (
    <PopupEditor
      key={`${versions.current.key}:${p.status}:${guard.generation}`}
      action={p.status === "draft" ? publishPopup : savePopup}
      draft={v.editor.draft}
      covers={v.editor.covers}
      flavourNames={v.editor.flavourNames}
      onMenu={v.editor.onMenu}
      menu={v.editor.menu}
      saved={{
        id: p.id,
        title: p.title,
        updatedAt: p.updatedAt,
        published: p.status === "published",
        publishedAt: p.publishedAt,
        startsAt: p.startsAt,
        cutoffAt: p.cutoffAt,
        early: earlyNow(p),
      }}
      usage={v.editor.usage}
      waitlist={v.editor.waitlist}
      holders={v.editor.holders}
      now={v.now}
      outside={problem?.field ? problem : undefined}
      guard={guard}
      onError={() => setEditing(true)}
      onRestored={() => setEditing(true)}
      onStored={(updatedAt, title) => {
        versions.current.mine.add(updatedAt);
        setHeading({ of: v, title });
      }}
    />
  ) : null;
  return (
    <Page>
      {problem ? <FormAlert key={problem.error} error={problem} /> : null}
      <p className="crumb">
        <Link to="/popups" activeOptions={{ exact: true }}>
          Pop-ups
        </Link>
      </p>
      <Banner v={v} name={heading.of === v ? heading.title : p.title}>
        <Actions v={v} onError={refused} guard={guard} onEdit={edit} />
      </Banner>
      {v.clashes.map((o) => (
        <p className="notice" role="note" key={o.id}>
          Schedule conflict: <A href={`/admin/popups/${o.id}`}>{o.title}</A>
          {o.draft ? " (draft)" : ""}, {o.when}
        </p>
      ))}
      {v.waitlist && p.status !== "cancelled" ? (
        <p className="popup-waitlist">
          <A className="tap" href={`/admin/waitlist?w=${v.waitlist.id}`}>
            {v.waitlist.title} waitlist
          </A>{" "}
          <span className="muted">
            {count(v.waitlist.total, "entry", "entries")}, {v.waitlist.invited} invited
          </span>
        </p>
      ) : null}
      {v.dayEnd ? <DayEnd id={p.id} day={v.dayEnd} /> : null}
      <Sales v={v} />
      <Groups v={v} />
      <Refunds v={v} onError={refused} guard={guard} />
      <Passes v={v} onError={refused} guard={guard} />
      {p.status === "cancelled" ? (
        <CancelledDetails v={v} />
      ) : p.status === "published" ? (
        <details className="popup-edit" ref={details} open={editing} onToggle={(e) => setEditing(e.currentTarget.open)}>
          <summary className="btn">Edit details</summary>
          {editor}
        </details>
      ) : (
        editor
      )}
      {p.status === "published" && p.changedAt ? (
        <p className="muted">
          Time or venue last changed {dateTime(p.changedAt)}. Pass holders are notified about 10 minutes after the last
          edit.
        </p>
      ) : null}
      <OtherActions v={v} onError={refused} guard={guard} />
    </Page>
  );
}
