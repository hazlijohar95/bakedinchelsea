import { createFileRoute, Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { count } from "../../../../worker/admin/shared/ui.js";
import { PAGE_SIZE, SHOWS, type Show } from "../../../../worker/admin/shared/waitlist.js";
import { dateTime } from "../../../../worker/domain/dates.js";
import { BEEN } from "../../../../worker/domain/waitlist.js";
import type { Brought } from "../../../../worker/waitlist/insights.js";
import { WhoWhen } from "../../../components/early";
import { ActionForm, Field } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { broughtText, FriendDots, SAME_NETWORK } from "../../../components/insights";
import { Matching, Pager, rowId, SearchBox, usePlace } from "../../../components/list";
import { Page, title } from "../../../components/Page";
import { AutomaticInvitations } from "../../../components/rounds";
import { A, Calm, Help, headingOf, Meter } from "../../../components/ui";
import { InviteButtons, Invitees, InviteNow, Known, recordOf } from "../../../components/waitlist";
import { actOnTicked, closeWaitlist, declineRest, getWaitlist, invite } from "../../../server/waitlist";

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
/** Tabs that only show once someone is in them. */
const QUIET = new Set<Show>(["referrers", "scheduled"]);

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
  const limit = w.limit ? `, or at ${w.limit.toLocaleString("en-GB")} people` : "";
  if (v.phase === "before")
    return (
      <>
        <span className="pill">Scheduled</span> {dateTime(w.opensAt)} to {dateTime(w.closesAt)}
        {limit}
      </>
    );
  if (v.phase === "open")
    return (
      <>
        <span className="pill ready">Open</span> until {dateTime(w.closesAt)}
        {limit && `${limit} (${v.stats.joined.toLocaleString("en-GB")} so far)`}
      </>
    );
  return (
    <>
      <span className="pill off">Closed</span> {dateTime(w.closesAt)}
    </>
  );
}

/** The invitations waiting for early access to open, and the way to send them now instead. */
function Scheduled({ v }: { v: Ready }) {
  const { emailsFrom, scheduled, problem } = v.plan;
  if (!v.stats.scheduled || !emailsFrom) return null;
  const people = count(scheduled.length, "person", "people");
  return (
    <div className="notice sending" role="note">
      <p>
        <strong>{count(v.stats.scheduled, "invitation")}</strong> scheduled for {dateTime(emailsFrom)}, when early
        access opens. Invitations can be revoked until then.
      </p>
      {scheduled.length && !problem ? (
        <InviteNow
          ids={scheduled}
          waitlistId={v.waitlist.id}
          back={href(v, {})}
          label={scheduled.length === 1 ? "Invite now" : `Invite all ${scheduled.length} now`}
          ask={`Invite ${people} now instead?`}
        />
      ) : null}
    </div>
  );
}

/** How far the invitation emails have got, until they have all gone. */
function Sending({ v }: { v: Ready }) {
  const s = v.stats;
  const due = s.invited - s.scheduled;
  if (s.inviteSent >= due) return null;
  const stuck = s.inviteFailed.length
    ? `Delivery failed for ${s.inviteFailed.slice(0, 5).join(", ")}${s.inviteFailed.length > 5 ? ` and ${s.inviteFailed.length - 5} more` : ""}. Retrying automatically. Check the address, or share the link via WhatsApp from their entry.`
    : v.popup?.kept && !v.popup.poolLeft
      ? "Remaining emails are sent as slices become available."
      : "";
  return (
    <div className="notice sending" role="note">
      <p>
        <strong>
          {s.inviteSent} of {due}
        </strong>{" "}
        invitation emails sent
      </p>
      <Meter of={due} parts={[{ n: s.inviteSent, tone: "sold" }]} />
      {stuck ? <p>{stuck}</p> : null}
    </div>
  );
}

/** The most the invite box starts at. */
const BATCH = 10;

/** Who the next `size` invitations go to, by name, and how many of them haven't confirmed their address. */
function whoIsNext({ ids, names, unconfirmed, left }: Ready["plan"], size: number) {
  const n = Math.min(Math.max(0, Math.trunc(size) || 0), left);
  if (!n) return null;
  const said = names.slice(0, n);
  const more = n - said.length;
  const list = more
    ? `${said.join(", ")} and ${more} more`
    : said.length > 1
      ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`
      : said[0];
  const unsure = unconfirmed.filter((i) => i < n).length;
  return {
    ids: ids.slice(0, n),
    list,
    unsure: unsure ? `Unconfirmed emails: ${unsure} of ${n}.` : "",
  };
}

/** Whether anyone can be invited now, so the page has its Invite people button. */
const canInvite = (v: Ready) => Boolean(v.popup && !v.plan.problem && v.plan.left);

/** What stands between her and inviting, in one line under the heading, with where to put it right. */
function Standing({ v }: { v: Ready }) {
  const { plan, popup } = v;
  if (plan.problem)
    return (
      <p className="notice" role="note">
        {plan.problem}{" "}
        {popup ? (
          <A href={`/admin/popups/${popup.id}`}>Open {popup.title}</A>
        ) : (
          <Link to="/waitlist/settings" search={{ w: v.waitlist.id }}>
            Waitlist settings
          </Link>
        )}
      </p>
    );
  return v.stats.joined && !plan.left ? <Calm check>No entries left to invite.</Calm> : null;
}

function Plan({ v }: { v: Ready }) {
  const { plan, popup } = v;
  const back = href(v, {});
  // A few at a time, however many slices are left: an invitation can't be unsent.
  const start = String(Math.max(1, Math.min(plan.suggestion || BATCH, BATCH, plan.left)));
  const [size, setSize] = useState(start);
  // After a wave goes, the box offers the next one.
  useEffect(() => setSize(start), [start]);
  if (!popup) return null;
  const next = whoIsNext(plan, Number(size));
  return (
    <div className="panel stack">
      <h2>Invite to {headingOf(popup.title)}</h2>
      <p>
        <strong>{count(popup.poolLeft, "slice")}</strong> available, maximum {popup.perPersonMax} per person
      </p>
      <ActionForm
        action={invite}
        hidden={{ waitlistId: v.waitlist.id, which: "next", back }}
        className="stack"
        guard={false}
      >
        <Invitees ids={next?.ids ?? []} />
        <Field
          label="Number of invitations"
          name="count"
          className="narrow"
          hint={
            v.rounds?.on
              ? "Automatic invitations are on. Anyone you invite here counts towards them."
              : plan.spare
                ? `Enough slices for all ${plan.left} remaining entries.`
                : plan.suggestion
                  ? `Recommended: ${plan.suggestion} (${count(plan.unclaimed, "slice")} unallocated).`
                  : "Pending invitations cover the remaining slices."
          }
          help={
            <>
              Invitations are sent in ranking order and skip excluded and priority list entries. Slices are first come,
              first served, so you can invite more people than there are slices. An invitation counts towards allocation
              for 24 hours after its email, and stays valid after that. To choose people manually, select them in the
              list, then select Invite.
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
        {next ? (
          <p className="hint break">
            Recipients: {next.list}. {next.unsure}
          </p>
        ) : null}
        <div className="row">
          <InviteButtons
            from={plan.emailsFrom}
            label={`Invite next ${size || "…"}`}
            ask={`Send ${size === "1" ? "1 invitation" : `${size} invitations`}?`}
            note={next?.unsure}
            primary
          />
          <A className="tap" href={`/admin/popups/${popup.id}/emails`}>
            Preview email
          </A>
        </div>
      </ActionForm>
      {plan.shortlist.length ? (
        <ActionForm action={invite} hidden={{ waitlistId: v.waitlist.id, which: "next", back }} className="row">
          <Invitees ids={plan.shortlist} />
          <InviteButtons
            from={plan.emailsFrom}
            label={`Invite shortlisted (${plan.shortlist.length})`}
            ask={`Invite all shortlisted (${plan.shortlist.length})?`}
          />
        </ActionForm>
      ) : null}
      <WhoWhen
        from={popup.earlyFrom}
        until={popup.earlyUntil}
        inviteOnly={popup.inviteOnly}
        kept={popup.kept}
        listOpen={popup.listOpen}
        invitesOpen={popup.invitesOpen}
        now={v.now}
      />
    </div>
  );
}

/** The way to what everyone adds up to, with what is new. */
function InsightsLink({ v }: { v: Ready }) {
  const { joined, today, byLink } = v.stats;
  return (
    <ul className="rows wl-insights">
      <li>
        <A className="row-link" href={`/admin/waitlist/insights?w=${v.waitlist.id}`}>
          <span className="row-text">
            <strong>Insights</strong>
            <span className="muted">
              {v.phase === "open" ? `${count(today, "signup")} in the last 24 hours` : count(joined, "signup")}
              {byLink ? `, ${count(byLink, "friend")} referred in total` : ""}
            </span>
          </span>
          <Icon name="chevron" />
        </A>
      </li>
    </ul>
  );
}

/** What someone's link has brought, in place of their answers on the tab about that. */
function Referrer({ e, brought }: { e: Row; brought: Brought }) {
  return (
    <>
      <FriendDots brought={brought} />
      <span className="wl-row__meta spaced muted">
        <span>{broughtText(brought)}</span>
        <span>Waitlist rank {e.rank}</span>
        {brought.network >= SAME_NETWORK ? <span>{brought.network} on the same network</span> : null}
      </span>
    </>
  );
}

/** `place`: the number in front, their rank unless the tab has an order of its own. `last`: she just came back from them. */
function EntryRow({ e, place, last }: { e: Row; place: number; last: boolean }) {
  const look = [e.pick === 1 && "is-picked", e.pick === -1 && "is-passed", last && "is-last"].filter(Boolean);
  return (
    <li id={rowId(e.id)} className={["wl-row", ...look].join(" ")}>
      {e.canInvite || e.canOpen ? (
        <label className="wl-row__tick">
          <input
            type="checkbox"
            name="ids"
            value={e.id}
            form="wl-ticked"
            aria-label={`Select ${e.name}`}
            data-invited={e.canInvite ? undefined : ""}
          />
        </label>
      ) : (
        <span className="wl-row__tick" />
      )}
      <A className="wl-row__open" href={`/admin/waitlist/${e.id}`}>
        <span className="wl-row__rank" title={`Score ${e.score}`}>
          {place}
        </span>
        <span className="wl-row__body">
          <span className="wl-row__who">
            <strong>{e.name}</strong>
            {e.pick === 1 ? <span className="pill warm">Shortlisted</span> : null}
            <Known e={e} />
            {e.been && e.been !== BEEN.new ? <span className="pill">Previous customer</span> : null}
          </span>
          {e.brought ? (
            <Referrer e={e} brought={e.brought} />
          ) : (
            <>
              {e.why ? <span className={e.whyFound ? "wl-row__why is-found" : "wl-row__why"}>{e.why}</span> : null}
              <span className="wl-row__meta spaced muted">
                <span>
                  {e.slices === 4 ? "4 or more slices" : count(e.slices, "slice")}, {e.flavours.join(", ")}
                </span>
                {recordOf(e).map((fact) => (
                  <span key={fact}>{fact}</span>
                ))}
              </span>
            </>
          )}
        </span>
        <Icon name="chevron" />
      </A>
    </li>
  );
}

function Entries({ v }: { v: Ready }) {
  const back = href(v, {});
  const last = usePlace(
    "waitlist",
    back,
    v.rows.map((e) => e.id),
    PAGE_SIZE,
  );
  const list = useRef<HTMLOListElement>(null);
  const [ticked, setTicked] = useState(0);
  /** Those of them not invited yet. The others are invited for when early access opens, and can only be invited now. */
  const [fresh, setFresh] = useState(0);
  const recount = () => {
    const boxes = [...(list.current?.querySelectorAll<HTMLInputElement>("input[name=ids]:checked") ?? [])];
    setTicked(boxes.length);
    setFresh(boxes.filter((box) => box.dataset.invited === undefined).length);
  };
  // Fresh rows (after shortlisting or inviting, or another page) start with nothing ticked, so the bar never acts on
  // people from before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the effect runs because the rows changed, not to read them
  useEffect(() => {
    for (const box of list.current?.querySelectorAll<HTMLInputElement>("input[name=ids]") ?? []) box.checked = false;
    setTicked(0);
    setFresh(0);
  }, [v.rows]);
  if (!v.rows.length) return v.query ? null : <Calm>No entries.</Calm>;
  // Referrers are in order of the friends they brought, so they are numbered by that.
  const placeOf = (e: Row, i: number) => (e.brought ? (v.page - 1) * PAGE_SIZE + i + 1 : e.rank);
  const tickable = v.rows.some((r) => r.canInvite || r.canOpen);
  const pager = (label: string) => (
    <Pager
      label={label}
      page={v.page}
      pages={v.pages}
      href={(page) => href(v, { page: String(page) })}
      top="people"
      rangeOf={(page) => `${(page - 1) * PAGE_SIZE + 1} to ${Math.min(page * PAGE_SIZE, v.total)}`}
    />
  );
  return (
    <>
      {pager("Pages")}
      <ol className="wl-rows" ref={list} onChange={recount}>
        {v.rows.map((e, i) => (
          <EntryRow key={e.id} e={e} place={placeOf(e, i)} last={e.id === last} />
        ))}
      </ol>
      {tickable ? (
        <ActionForm
          action={actOnTicked}
          hidden={{ waitlistId: v.waitlist.id, back }}
          id="wl-ticked"
          className={`wl-ticked${ticked ? "" : " is-empty"}`}
        >
          <span className="wl-ticked__n">{ticked} selected</span>
          <button type="submit" name="do" value="shortlist" className="btn" disabled={!ticked}>
            <Icon name="star" />
            Shortlist
          </button>
          <button type="submit" name="do" value="pass" className="btn" disabled={!fresh}>
            Exclude
          </button>
          {v.plan.problem ? null : (
            <InviteButtons
              from={v.plan.emailsFrom}
              ask="Invite the selected entries?"
              disabled={!ticked}
              later={fresh > 0}
            />
          )}
        </ActionForm>
      ) : null}
      {pager("Pages, below the list")}
    </>
  );
}

function Decline({ v }: { v: Ready }) {
  const waiting = v.stats.undecided;
  // Automatic invitations may still reach any of them.
  if (v.phase !== "closed" || !v.stats.invited || v.rounds?.on) return null;
  return (
    <section className="card stack" aria-labelledby="decline-h">
      <h2 id="decline-h">Notify remaining entries</h2>
      {v.stats.declined ? (
        <p>
          {v.stats.declineSent} of {v.stats.declined} “not selected” emails sent
        </p>
      ) : null}
      {waiting > 0 ? (
        <ActionForm action={declineRest} hidden={{ waitlistId: v.waitlist.id }}>
          <p className="hint">
            Notifies the {count(waiting, "person", "people")} not invited, and offers to email them about the next
            pop-up. It mentions slices on sale only if there are any. Finish sending invitations first.
          </p>
          <div>
            <button
              type="submit"
              className="btn"
              data-confirm={`Send the “not selected” email to ${count(waiting, "person", "people")}? You can still invite them later.`}
            >
              Send “not selected” email
            </button>
          </div>
        </ActionForm>
      ) : null}
    </section>
  );
}

/** Stops anyone else joining, and nothing more. */
function CloseWaitlist({ v }: { v: Ready }) {
  const { title, id } = v.waitlist;
  const { joined } = v.stats;
  const kept = joined
    ? `${joined === 1 ? "The 1 person" : `All ${joined.toLocaleString("en-GB")} people`} on it and their answers are kept, and you can still invite them. `
    : "";
  return (
    <ActionForm action={closeWaitlist} hidden={{ waitlistId: id }}>
      <button
        type="submit"
        className="btn"
        data-confirm={`Close the ${title} waitlist now? Nobody else can join.\n\n${kept}Pre-orders aren't affected.\n\nTo open it again, change its closing time in Settings.`}
      >
        Close waitlist
      </button>
    </ActionForm>
  );
}

function Waitlist() {
  const v = Route.useLoaderData();
  // Read so the list re-renders when only the query string changes.
  useRouterState({ select: (s) => s.location.searchStr });
  const [inviting, setInviting] = useState(false);
  if (!("phase" in v) || !v.waitlist)
    return (
      <Page>
        <h1>Waitlist</h1>
        <p className="lede">No waitlist yet.</p>
        <Link className="btn primary" to="/waitlist/settings">
          Create waitlist
        </Link>
      </Page>
    );
  return (
    <Page>
      <header className="page-head">
        <h1>{headingOf(v.waitlist.title)} waitlist</h1>
        <div className="row">
          {canInvite(v) ? (
            <button
              type="button"
              className={inviting ? "btn" : "btn primary"}
              aria-expanded={inviting}
              aria-controls="invite"
              onClick={() => setInviting(!inviting)}
            >
              {inviting ? "Close" : "Send invitations"}
            </button>
          ) : null}
          {v.phase === "open" ? <CloseWaitlist v={v} /> : null}
          <Link className="btn" to="/waitlist/settings" search={{ w: v.waitlist.id }}>
            Settings
          </Link>
        </div>
      </header>
      <p className="lede">
        <PhaseLine v={v} />{" "}
        <a href="/waitlist" target="_blank" rel="noopener">
          View page
        </a>
      </p>
      {v.waitlists.length > 1 ? (
        <nav className="chips" aria-label="Waitlists">
          {v.waitlists.map((w) => (
            <A
              key={w.id}
              href={`/admin/waitlist?w=${w.id}`}
              stay
              aria-current={w.id === v.waitlist.id ? "page" : undefined}
            >
              {w.title}
            </A>
          ))}
        </nav>
      ) : null}
      {/* Slices kept for the priority list are what automatic invitations open, so their card says it instead. */}
      {v.rounds?.on || (v.plan.problem && v.rounds && !v.rounds.problem) ? null : <Standing v={v} />}
      <AutomaticInvitations v={v} />
      <Scheduled v={v} />
      <Sending v={v} />
      {canInvite(v) ? (
        <section id="invite" className="wl-invite" aria-label="Send invitations" hidden={!inviting}>
          <Plan v={v} key={v.waitlist.id} />
        </section>
      ) : null}
      <Decline v={v} />
      {v.stats.joined ? (
        <>
          <InsightsLink v={v} />
          <section className="wl-people" aria-labelledby="people">
            <div className="section-bar">
              <div className="with-help">
                <h2 id="people">Entries</h2>
                <Help id="help-people" about="ranking">
                  Ranked by shortlist, then score, then join date. Referrers are sorted by confirmed friends instead.
                  Open an entry to view its score, or select several to shortlist, exclude or invite in bulk.
                </Help>
              </div>
              <SearchBox
                label="Search the waitlist"
                placeholder="Name, email, phone or answer"
                query={v.query}
                href={(q) => href(v, { q: q || undefined, show: "all", page: "1" })}
              />
            </div>
            {v.query ? (
              <Matching query={v.query} found={v.rows.length > 0} />
            ) : (
              <nav className="chips" aria-label="Entry filters">
                {SHOW_IDS.filter((id) => !QUIET.has(id) || v.counts[id] || id === v.show).map((id) => (
                  <A
                    key={id}
                    href={href(v, { show: id, page: "1" })}
                    stay
                    aria-current={id === v.show ? "page" : undefined}
                  >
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
            {v.show === "referrers" && !v.query ? (
              <p className="wl-key is-dots">
                <span className="is-in">Friend confirmed their email</span>
                <span>Not confirmed yet</span>
              </p>
            ) : null}
            <Entries v={v} />
          </section>
        </>
      ) : (
        <Calm>No signups yet.</Calm>
      )}
    </Page>
  );
}
