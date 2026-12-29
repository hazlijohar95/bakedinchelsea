import { createFileRoute, Link, useRouter, useRouterState } from "@tanstack/react-router";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { count } from "../../../../worker/admin/ui.js";
import { dateTime } from "../../../../worker/domain/dates.js";
import { SHOWS, type Show } from "../../../../worker/waitlist/admin.js";
import { ActionForm, Field } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { A, Calm, Help } from "../../../components/ui";
import { Bars, InviteOne, Known, type Pick, PickButtons, recordOf } from "../../../components/waitlist";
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
  return (
    <ul className="figures">
      <li>
        <strong>{s.joined}</strong> joined{s.today ? `, ${s.today} today` : ""}
      </li>
      <li>
        <strong>{s.confirmed}</strong> confirmed their email
      </li>
      <li>
        <strong>{s.bought}</strong> pre-ordered{s.invited ? ` of ${s.invited} invited` : ""}
      </li>
      <li>
        <strong>{v.demand.slices}</strong> slices wanted
      </li>
    </ul>
  );
}

/** How far the invitation emails have got, until they have all gone. */
function Sending({ v }: { v: Ready }) {
  const s = v.stats;
  if (s.inviteSent >= s.invited) return null;
  return (
    <p>
      {s.inviteSent} of {s.invited} invitation emails sent.{" "}
      {s.inviteFailed.length
        ? `We couldn't reach ${s.inviteFailed.slice(0, 5).join(", ")}${s.inviteFailed.length > 5 ? ` and ${s.inviteFailed.length - 5} more` : ""} yet, and keep trying. Check the address, or send their link by WhatsApp from their page.`
        : v.popup?.kept && !v.popup.poolLeft
          ? "The rest wait until there is a slice for them."
          : "The rest are on their way."}
    </p>
  );
}

function Plan({ v }: { v: Ready }) {
  const { plan, popup } = v;
  const back = href(v, {});
  const start = String(Math.max(1, Math.min(plan.suggestion || 10, plan.left)));
  const [size, setSize] = useState(start);
  // After a wave goes, the box offers the next suggestion.
  useEffect(() => setSize(start), [start]);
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
        <strong>{popup.opensAt ? dateTime(popup.opensAt) : "the cut-off"}</strong>. <strong>{popup.poolLeft}</strong>{" "}
        slices are left for them, up to {popup.perPersonMax} a person.
        {popup.kept ? ` Another ${popup.kept} are kept for the priority list until then.` : ""}
      </p>
      <p>
        <A className="tap" href={`/admin/popups/${popup.id}/emails`}>
          See the emails before they go
        </A>
      </p>
      <Sending v={v} />
      {plan.left ? (
        <>
          <ActionForm action={invite} hidden={{ waitlistId: v.waitlist.id, back }} className="stack" guard={false}>
            <Field
              label="People to invite"
              name="count"
              className="narrow"
              hint={plan.suggestion ? undefined : "The slices left are already covered by people invited."}
              help={
                <>
                  Invitations go in ranking order and skip anyone set aside or already on the priority list.{" "}
                  {plan.suggestion
                    ? `${plan.suggestion} would cover the ${plan.unclaimed} slices not yet spoken for. `
                    : ""}
                  Inviting a few more is safe: slices go to whoever pays first.
                </>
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
                  value={size}
                  onChange={(event) => setSize(event.target.value)}
                />
              )}
            </Field>
            <div>
              <button
                type="submit"
                className="btn primary"
                data-confirm={`Invite the next ${size === "1" ? "person" : `${size} people`} now? Each gets an email with their own link.`}
              >
                Invite the next {size || "…"}
              </button>
            </div>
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
  return (
    <details className="panel wl-more">
      <summary>
        <h2>What they want</h2>
        {top ? <span className="muted">{top.label} leads</span> : null}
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
      <Icon name="search" />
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
      </div>
      <div className="wl-row__body">
        <div className="wl-row__who">
          <A className="wl-row__name" href={`/admin/waitlist/${e.id}`}>
            {e.name}
          </A>
          <Known e={e} />
        </div>
        {e.why ? <blockquote className="wl-row__why">{e.why}</blockquote> : null}
        <p className="wl-row__meta spaced muted">
          <span>{e.been}</span>
          <span>{e.flavours.join(", ")}</span>
          <span>{e.slices === 4 ? "4 or more slices" : count(e.slices, "slice")}</span>
          {recordOf(e).map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </p>
      </div>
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
      <ol className="wl-rows" ref={list} onChange={recount}>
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
            <Icon name="star" />
            Shortlist
          </button>
          {v.plan.problem ? null : (
            <button
              type="submit"
              name="do"
              value="invite"
              className="btn"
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
            Page {v.page} of {v.pages}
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
            Emails the {waiting === 1 ? "one person" : `${waiting} people`} not invited, saying when any slices left go
            on sale. Finish inviting first.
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
      <header className="room is-blush">
        <h1>{v.waitlist.title} waitlist</h1>
        <p>
          <PhaseLine v={v} />
        </p>
        {v.stats.joined ? <Stats v={v} /> : null}
        <div className="row room-links">
          <Link className="btn small" to="/waitlist/settings" search={{ w: v.waitlist.id }}>
            Settings
          </Link>
          <a className="btn small quiet" href="/waitlist" target="_blank" rel="noopener">
            View on site
            <Icon name="external" />
          </a>
          {v.stats.joined ? (
            <a className="btn small quiet" href={`/admin/waitlist/${v.waitlist.id}/export.csv`} download>
              Download CSV
            </a>
          ) : null}
        </div>
      </header>
      {v.waitlists.length > 1 ? (
        <nav className="chips" aria-label="Which waitlist">
          {v.waitlists.map((w) => (
            <A key={w.id} href={`/admin/waitlist?w=${w.id}`} aria-current={w.id === v.waitlist.id ? "page" : undefined}>
              {w.title}
            </A>
          ))}
        </nav>
      ) : null}
      <div className="split">
        <div className="split-main">
          <Plan v={v} />
        </div>
        <div className="split-side">
          <Demand v={v} />
        </div>
      </div>
      {v.stats.joined ? (
        <>
          <div className="section-bar">
            <div className="with-help">
              <h2 id="people">People</h2>
              <Help id="help-people">
                Ranked by your shortlist, then their score, then who joined first. Open someone to see their score.
              </Help>
            </div>
            <SearchForm v={v} />
          </div>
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
