import { createFileRoute, Link, useRouter, useRouterState } from "@tanstack/react-router";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { dateTime } from "../../../../worker/domain/dates.js";
import { SHOWS, type Show } from "../../../../worker/waitlist/admin.js";
import { ActionForm, Field } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { A, Calm } from "../../../components/ui";
import { Bars, InviteOne, Known, type Pick, PickButtons } from "../../../components/waitlist";
import { actOnTicked, declineRest, getWaitlist, invite, pickEntry } from "../../../server/waitlist";

type Search = { w?: string; show?: string; q?: string; page?: string };
const word = (value: unknown) => (typeof value === "string" && value ? value : undefined);

export const Route = createFileRoute("/_shell/waitlist/")({
  staticData: { section: "waitlist" },
  validateSearch: (search: Record<string, unknown>): Search => ({
    w: word(search.w),
    show: word(search.show),
    q: word(search.q),
    page: word(search.page),
  }),
  loaderDeps: ({ search }) => ({ w: search.w, show: search.show, q: search.q, page: search.page }),
  loader: ({ deps }) => getWaitlist({ data: deps }),
  head: () => title("Waitlist"),
  component: Waitlist,
});

type View = Awaited<ReturnType<typeof getWaitlist>>;
type Ready = Extract<View, { phase: string }>;
type Row = Ready["rows"][number];

const SHOW_IDS = Object.keys(SHOWS) as Show[];

/** The list's own address with these changes, for chips, pages and landing back after a tap. */
function href(v: Ready, change: Partial<Search>) {
  const q = new URLSearchParams();
  const next: Search = { w: v.waitlist.id, show: v.show, q: v.query || undefined, page: String(v.page), ...change };
  for (const [k, val] of Object.entries(next)) if (val && !(k === "page" && val === "1")) q.set(k, val);
  if (next.show === "all") q.delete("show");
  const s = q.toString();
  return `/admin/waitlist${s ? `?${s}` : ""}`;
}

function PhaseLine({ v }: { v: Ready }) {
  const w = v.waitlist;
  if (v.phase === "before")
    return (
      <>
        Opens {dateTime(w.opensAt)}, closes {dateTime(w.closesAt)}.
      </>
    );
  if (v.phase === "open") return <>Open now. Closes {dateTime(w.closesAt)}.</>;
  return <>Closed {dateTime(w.closesAt)}.</>;
}

function Stats({ v }: { v: Ready }) {
  const s = v.stats;
  const pct = (n: number) => (s.joined ? `${Math.round((n / s.joined) * 100)}%` : "–");
  return (
    <dl className="wl-stats">
      <div>
        <dt>Joined</dt>
        <dd>
          {s.joined}
          {s.today ? <small> +{s.today} today</small> : null}
        </dd>
      </div>
      <div>
        <dt>Confirmed email</dt>
        <dd>
          {s.confirmed} <small>{pct(s.confirmed)}</small>
        </dd>
      </div>
      <div>
        <dt>Pre-ordered</dt>
        <dd>
          {s.bought}
          {s.invited ? <small> of {s.invited} invited</small> : null}
        </dd>
      </div>
      <div>
        <dt>Slices wanted</dt>
        <dd>{v.demand.slices}</dd>
      </div>
    </dl>
  );
}

/** How far the invitation emails have got, and how many invitees have paid. */
function Sending({ v }: { v: Ready }) {
  const s = v.stats;
  if (!s.invited) return null;
  return (
    <p className="wl-progress-line">
      <strong>
        {s.inviteSent} of {s.invited}
      </strong>{" "}
      invitation emails sent
      {s.inviteSent < s.invited ? `, the rest at ${v.plan.emailBatch} every 10 minutes` : ""}.{" "}
      <strong>{s.bought}</strong> pre-ordered
      {s.paying ? (
        <>
          , <strong>{s.paying}</strong> paying now
        </>
      ) : null}
      .
    </p>
  );
}

function Plan({ v }: { v: Ready }) {
  const { plan, popup } = v;
  const back = href(v, {});
  const start = String(Math.max(1, Math.min(plan.suggestion || 10, plan.left)));
  const [count, setCount] = useState(start);
  // After a wave goes, the box offers the next suggestion.
  useEffect(() => setCount(start), [start]);
  if (plan.problem)
    return (
      <section className="card stack" aria-labelledby="plan-h">
        <h2 id="plan-h">Invitations</h2>
        <p className="alert" role="note">
          {plan.problem}
        </p>
        <Sending v={v} />
        <p>
          {popup ? (
            <A className="tap" href={`/admin/popups/${popup.id}`}>
              Open {popup.title}
            </A>
          ) : null}{" "}
          <Link className="tap" to="/waitlist/settings" search={{ w: v.waitlist.id }}>
            Waitlist settings
          </Link>
        </p>
      </section>
    );
  if (!popup) return null;
  return (
    <section className="card stack" aria-labelledby="plan-h">
      <h2 id="plan-h">Invite to {popup.title}</h2>
      <p>
        Invitees can pre-order from <strong>{popup.earlyFrom ? dateTime(popup.earlyFrom) : "now"}</strong> until{" "}
        <strong>{popup.opensAt ? dateTime(popup.opensAt) : "the cut-off"}</strong>, when any slices left go on sale to
        everyone. <strong>{popup.poolLeft}</strong> slices are left to pre-order, up to {popup.perPersonMax} a person.
      </p>
      <Sending v={v} />
      {plan.outstanding ? (
        <p className="muted">
          {plan.outstanding} invited {plan.outstanding === 1 ? "hasn't" : "haven't"} pre-ordered yet, wanting about{" "}
          {plan.expectedOutstanding} slices between them.
        </p>
      ) : null}
      {plan.left ? (
        <>
          <ActionForm action={invite} hidden={{ waitlistId: v.waitlist.id, back }} className="stack">
            <Field
              label="How many of the next people to invite"
              name="count"
              className="narrow"
              hint={
                plan.suggestion
                  ? `${plan.suggestion} would cover the ${plan.unclaimed} slices not yet spoken for, by what each asked for.`
                  : "The slices left are already covered by people invited. Invite more if some don't buy."
              }
            >
              {(c) => (
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={plan.left}
                  required
                  {...c}
                  value={count}
                  onChange={(event) => setCount(event.target.value)}
                />
              )}
            </Field>
            <div>
              <button
                type="submit"
                className="btn primary"
                data-confirm={`Invite the next ${count === "1" ? "person" : `${count} people`} now? Each gets an email with their own link.`}
              >
                Invite the next {count || "…"}
              </button>
            </div>
            <p className="hint">
              In ranking order, skipping anyone set aside. Inviting a few more than the slices cover is safe: slices go
              to whoever pays first, and nobody can buy more than the limit.
            </p>
          </ActionForm>
          {plan.shortlisted ? (
            <ActionForm action={invite} hidden={{ waitlistId: v.waitlist.id, which: "shortlist", back }}>
              <button
                type="submit"
                className="btn"
                data-confirm={`Invite the ${plan.shortlisted} shortlisted now? Each gets an email with their own link.`}
              >
                Invite the shortlist ({plan.shortlisted})
              </button>
            </ActionForm>
          ) : null}
        </>
      ) : (
        <Calm check>Everyone is invited, set aside or has pre-ordered.</Calm>
      )}
    </section>
  );
}

function Demand({ v }: { v: Ready }) {
  if (!v.stats.joined) return null;
  const top = v.demand.flavours[0];
  const s = v.stats;
  return (
    <details className="card wl-more">
      <summary>
        <h2>What they want</h2>
        {top ? (
          <span className="muted">
            {top.label} leads, {top.share}%
          </span>
        ) : null}
      </summary>
      <div className="wl-demand">
        <div>
          <h3 className="wl-h3">Flavours</h3>
          <Bars items={v.demand.flavours} label="Flavours chosen" />
        </div>
        <div>
          <h3 className="wl-h3">Had our cake</h3>
          <Bars items={v.demand.been} label="Had our cake before" />
          <h3 className="wl-h3">Found us</h3>
          <Bars items={v.demand.sources} label="How they found us" />
        </div>
      </div>
      <p className="muted">
        {s.referred} came with a friend's link. {s.updates} want to hear about later pop-ups.
      </p>
    </details>
  );
}

function SearchForm({ v }: { v: Ready }) {
  const router = useRouter();
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = new FormData(event.currentTarget).get("q");
    const words = typeof q === "string" ? q.trim() : "";
    void router.navigate({ href: href(v, { q: words || undefined, show: "all", page: "1" }) });
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: the form itself is the search landmark admin.css styles as .search
    <form className="search" role="search" method="get" action="/admin/waitlist" onSubmit={search}>
      <label className="sr-only" htmlFor="f-q">
        Search the waitlist
      </label>
      <input
        key={v.query}
        type="search"
        id="f-q"
        name="q"
        defaultValue={v.query}
        placeholder="Name, email or phone"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="search"
      />
      <button type="submit" className="btn">
        Search
      </button>
    </form>
  );
}

/** What she just did to someone, who may have moved out of sight, with a way to undo it. */
type Picked = { id: string; name: string; was: Pick; now: Pick };
const PICKED = { "1": "is on your shortlist", "0": "is back in the list", "-1": "is set aside" } as const;

function PickedNote({ picked, v, clear }: { picked: Picked | null; v: Ready; clear: () => void }) {
  useEffect(() => {
    if (!picked) return;
    const timer = setTimeout(clear, 8000);
    return () => clearTimeout(timer);
  }, [picked, clear]);
  return (
    <div className={`wl-ticked${picked ? "" : " is-empty"}`}>
      <span className="wl-ticked__n" role="status">
        {picked ? (
          <>
            <strong>{picked.name}</strong> {PICKED[`${picked.now}`]}
          </>
        ) : null}
      </span>
      {picked ? (
        <ActionForm
          action={async (opts) => {
            const result = await pickEntry(opts);
            clear();
            return result;
          }}
          hidden={{ id: picked.id, waitlistId: v.waitlist.id, pick: String(picked.was), back: href(v, {}) }}
        >
          <button type="submit" className="btn small">
            Undo
          </button>
        </ActionForm>
      ) : null}
    </div>
  );
}

function EntryRow({ e, v, back, onPicked }: { e: Row; v: Ready; back: string; onPicked: (p: Picked) => void }) {
  return (
    <li className={`wl-row${e.pick === 1 ? " is-picked" : ""}${e.pick === -1 ? " is-passed" : ""}`}>
      <div className="wl-row__head">
        {e.canInvite ? (
          <input
            type="checkbox"
            name="ids"
            value={e.id}
            form="wl-ticked"
            className="wl-row__tick"
            aria-label={`Tick ${e.name}`}
          />
        ) : (
          <span className="wl-row__tick" aria-hidden="true" />
        )}
        <span className="wl-row__rank" title={`Score ${e.score}`}>
          {e.rank}
        </span>
        <A className="wl-row__name" href={`/admin/waitlist/${e.id}`}>
          {e.name}
          <Icon name="chevron" />
        </A>
      </div>
      <Known e={e} />
      {e.why ? <blockquote className="wl-row__why">{e.why}</blockquote> : null}
      <p className="wl-row__meta muted">
        {e.been} · {e.flavours.join(", ")} · {e.slices === 4 ? "4+" : e.slices} slice{e.slices === 1 ? "" : "s"}
      </p>
      <div className="wl-row__actions">
        <PickButtons
          id={e.id}
          waitlistId={v.waitlist.id}
          pick={e.pick}
          back={back}
          name={e.name}
          invited={e.invited}
          onPicked={(now) => onPicked({ id: e.id, name: e.name, was: e.pick, now })}
        />
        {e.canInvite && !v.plan.problem ? <InviteOne id={e.id} waitlistId={v.waitlist.id} back={back} /> : null}
      </div>
    </li>
  );
}

function Entries({ v, onPicked, onTick }: { v: Ready; onPicked: (p: Picked) => void; onTick: () => void }) {
  const back = href(v, {});
  const list = useRef<HTMLOListElement>(null);
  const [ticked, setTicked] = useState(0);
  const recount = () => {
    setTicked(list.current?.querySelectorAll("input[name=ids]:checked").length ?? 0);
    onTick();
  };
  // Fresh rows (after shortlisting or inviting, or another page) start with nothing ticked, so the bar never acts on
  // people from before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the effect runs because the rows changed, not to read them
  useEffect(() => {
    for (const box of list.current?.querySelectorAll<HTMLInputElement>("input[name=ids]") ?? []) box.checked = false;
    setTicked(0);
  }, [v.rows]);
  if (!v.rows.length) return <Calm>{v.query ? `Nobody matches “${v.query}”.` : "Nobody here right now."}</Calm>;
  const tickable = v.rows.some((r) => r.canInvite);
  return (
    <>
      <ol className="wl-rows card" ref={list} onChange={recount}>
        {v.rows.map((e) => (
          <EntryRow key={e.id} e={e} v={v} back={back} onPicked={onPicked} />
        ))}
      </ol>
      {tickable ? (
        <ActionForm
          action={actOnTicked}
          hidden={{ waitlistId: v.waitlist.id, back }}
          id="wl-ticked"
          className={`wl-ticked${ticked ? "" : " is-empty"}`}
        >
          <span className="wl-ticked__n">{ticked} ticked</span>
          <button type="submit" name="do" value="shortlist" className="btn" disabled={!ticked}>
            ☆ Shortlist
          </button>
          {v.plan.problem ? null : (
            <button
              type="submit"
              name="do"
              value="invite"
              className="btn primary"
              disabled={!ticked}
              data-confirm={`Invite the ${ticked} ticked? Each gets an email with their own link.`}
            >
              Invite
            </button>
          )}
        </ActionForm>
      ) : null}
      {v.pages > 1 ? (
        <nav className="wl-pages" aria-label="Pages">
          {v.page > 1 ? (
            <A className="btn" href={href(v, { page: String(v.page - 1) })}>
              Previous
            </A>
          ) : null}
          <span className="muted">
            Page {v.page} of {v.pages} · {v.total} people
          </span>
          {v.page < v.pages ? (
            <A className="btn" href={href(v, { page: String(v.page + 1) })}>
              Next
            </A>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}

function Decline({ v }: { v: Ready }) {
  const waiting = v.stats.undecided;
  if (v.phase !== "closed" || !v.stats.invited) return null;
  return (
    <section className="card stack" aria-labelledby="decline-h">
      <h2 id="decline-h">Tell everyone else</h2>
      {v.stats.declined ? (
        <p>
          {v.stats.declineSent} of {v.stats.declined} “not this time” emails sent.
        </p>
      ) : null}
      {waiting > 0 ? (
        <ActionForm action={declineRest} hidden={{ waitlistId: v.waitlist.id }}>
          <p className="hint">
            Sends a kind “not this time” email to the {waiting === 1 ? "one person" : `${waiting} people`} not invited,
            saying when any slices left go on sale to everyone. Send it once you've finished inviting.
          </p>
          <div>
            <button
              type="submit"
              className="btn"
              data-confirm={`Email “not this time” to ${waiting === 1 ? "one person" : `${waiting} people`}? You can still invite any of them afterwards.`}
            >
              Send “not this time”
            </button>
          </div>
        </ActionForm>
      ) : null}
    </section>
  );
}

function Waitlist() {
  const v = Route.useLoaderData();
  const [picked, setPicked] = useState<Picked | null>(null);
  const clear = useCallback(() => setPicked(null), []);
  // Read so the list re-renders when only the query string changes.
  useRouterState({ select: (s) => s.location.searchStr });
  if (!("phase" in v) || !v.waitlist)
    return (
      <Page>
        <h1>Waitlist</h1>
        <p className="lede">No waitlist yet.</p>
        <Link className="btn primary" to="/waitlist/settings">
          Start a waitlist
        </Link>
      </Page>
    );
  return (
    <Page>
      <header className="page-head">
        <h1>
          {v.waitlist.title} waitlist {v.stats.joined ? <span className="count">{v.stats.joined}</span> : null}
        </h1>
        <Link className="btn" to="/waitlist/settings" search={{ w: v.waitlist.id }}>
          Settings
        </Link>
      </header>
      <p className="lede">
        <PhaseLine v={v} />{" "}
        <a href="/waitlist" target="_blank" rel="noopener">
          Open the page
        </a>
        {v.stats.joined ? (
          <>
            {" "}
            ·{" "}
            <a href={`/admin/waitlist/${v.waitlist.id}/export.csv`} download>
              Download everyone (CSV)
            </a>
          </>
        ) : null}
      </p>
      {v.waitlists.length > 1 ? (
        <nav className="chips" aria-label="Which waitlist">
          {v.waitlists.map((w) => (
            <A key={w.id} href={`/admin/waitlist?w=${w.id}`} aria-current={w.id === v.waitlist.id ? "page" : undefined}>
              {w.title}
            </A>
          ))}
        </nav>
      ) : null}
      {v.stats.joined ? <Stats v={v} /> : null}
      <Plan v={v} />
      <Demand v={v} />
      {v.stats.joined ? (
        <>
          <h2 className="section-head" id="people">
            People, best first
          </h2>
          <p className="muted">Your shortlist, then the score, then who joined first. Tap a name for the reasons.</p>
          <SearchForm v={v} />
          {v.query ? null : (
            <nav className="chips" aria-label="Which people">
              {SHOW_IDS.map((id) => (
                <A key={id} href={href(v, { show: id, page: "1" })} aria-current={id === v.show ? "page" : undefined}>
                  {SHOWS[id]}
                  {v.counts[id] ? (
                    <>
                      {" "}
                      <span className="count">{v.counts[id]}</span>
                    </>
                  ) : null}
                </A>
              ))}
            </nav>
          )}
          <Entries v={v} onPicked={setPicked} onTick={clear} />
          <PickedNote picked={picked} v={v} clear={clear} />
        </>
      ) : (
        <Calm>Nobody has joined yet. People show here, ranked, as they do.</Calm>
      )}
      <Decline v={v} />
    </Page>
  );
}
