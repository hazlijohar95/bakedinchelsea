import { createFileRoute, Link } from "@tanstack/react-router";
import { dateTime } from "../../../../worker/domain/dates.js";
import { ActionForm, Field, useSaveOnLeave } from "../../../components/forms";
import { Page, title } from "../../../components/Page";
import { A, Contact } from "../../../components/ui";
import { InviteOne, Known, PickButtons, SendInvite } from "../../../components/waitlist";
import { getWaitlistEntry, revokeInvite, saveEntryNote } from "../../../server/waitlist";

export const Route = createFileRoute("/_shell/waitlist/$id")({
  staticData: { section: "waitlist" },
  loader: ({ params }) => getWaitlistEntry({ data: { id: params.id } }),
  head: ({ loaderData }) => title(loaderData?.entry.name ?? "Waitlist"),
  component: WaitlistEntry,
});

function NoteForm({ id, waitlistId, note }: { id: string; waitlistId: string; note: string }) {
  const hidden = { id, waitlistId };
  const leaving = useSaveOnLeave(saveEntryNote, hidden);
  return (
    <ActionForm action={saveEntryNote} hidden={hidden} className="card stack" {...leaving}>
      <Field label="Private note" name="note">
        {(c) => <input type="text" maxLength={300} autoComplete="off" {...c} key={note} defaultValue={note} />}
      </Field>
      <div>
        <button type="submit" className="btn small">
          Save note
        </button>
      </div>
    </ActionForm>
  );
}

function WaitlistEntry() {
  const v = Route.useLoaderData();
  const e = v.entry;
  const back = `/admin/waitlist/${e.id}`;
  const known = {
    ...e,
    confirmed: e.confirmedAt !== null,
    invited: e.inviteId !== null,
    inviteSent: e.inviteSentAt !== null,
    declined: e.declinedAt !== null,
    pass: e.pass ? { id: e.pass.id, state: e.passState } : null,
  };
  return (
    <Page>
      <p className="crumb">
        <Link to="/waitlist" search={{ w: v.waitlist.id }} activeOptions={{ exact: true }}>
          {v.waitlist.title} waitlist
        </Link>
      </p>
      <header className="page-head is-named">
        <h1>{e.name}</h1>
        <Known e={known} />
      </header>
      <p className="lede">
        Number {e.rank} of {v.of}. Joined {dateTime(e.createdAt)}.
      </p>

      <div className="split">
        <div className="split-side">
          <section className="panel stack" aria-labelledby="invite-h">
            <h2 id="invite-h">Invitation</h2>
            {e.passState === "bought" && e.pass ? (
              <p>
                Pre-ordered: pass <A href={`/admin/orders/${e.pass.id}`}>{e.pass.id}</A>.
              </p>
            ) : e.passState === "paying" && e.pass ? (
              <p>
                Paying now: pass <A href={`/admin/orders/${e.pass.id}`}>{e.pass.id}</A>.
              </p>
            ) : null}
            {e.inviteId ? (
              <>
                <p>
                  Invited {e.invitedAt ? dateTime(e.invitedAt) : ""}.{" "}
                  {e.inviteSentAt
                    ? "Email sent."
                    : v.emailsFrom
                      ? `The email goes out ${dateTime(v.emailsFrom)}, when early access opens.`
                      : "The email goes out within a few minutes."}
                </p>
                {v.invite && !e.passState && !v.emailsFrom ? (
                  <SendInvite url={v.invite.url} message={v.invite.message} phone={e.phone} />
                ) : null}
                {e.passState ? null : (
                  <ActionForm action={revokeInvite} hidden={{ id: e.id }}>
                    <button
                      type="submit"
                      className="btn small danger"
                      data-confirm={`Take back ${e.name}'s invitation? ${e.inviteSentAt ? "They already have the email; their link will stop letting them in early." : ""}`}
                    >
                      Take back the invitation
                    </button>
                  </ActionForm>
                )}
              </>
            ) : e.canInvite ? (
              <>
                {e.declinedAt ? (
                  <p className="muted">
                    {e.declineSent
                      ? "Told “not this time” by email. You can still invite them."
                      : "The “not this time” email goes out soon. Invite them now and it won't."}
                  </p>
                ) : null}
                {v.inviteProblem ? (
                  <p className="alert" role="note">
                    {v.inviteProblem}
                  </p>
                ) : (
                  <InviteOne id={e.id} waitlistId={v.waitlist.id} back={back} emailsFrom={v.emailsFrom} />
                )}
              </>
            ) : e.pick === -1 ? (
              <p className="muted">Set aside. Bring them back to invite them.</p>
            ) : null}
          </section>

          <section className="panel stack" aria-labelledby="contact-h">
            <h2 id="contact-h">Contact</h2>
            <Contact phone={e.phone} email={e.email} person={e.id} />
            <p className="muted">
              {e.confirmedAt
                ? `Confirmed their email ${dateTime(e.confirmedAt)}.`
                : "Hasn't confirmed their email yet."}
            </p>
          </section>
        </div>
        <div className="split-main">
          <section className="card stack" aria-labelledby="answers-h">
            <h2 id="answers-h">Their answers</h2>
            {e.why ? (
              <blockquote className="wl-why-big">{e.why}</blockquote>
            ) : (
              <p className="muted">No answer to why.</p>
            )}
            <dl className="facts">
              {e.beenLabel ? (
                <div>
                  <dt>Had our cake</dt>
                  <dd>{e.beenLabel}</dd>
                </div>
              ) : null}
              <div>
                <dt>Would come for</dt>
                <dd>{e.flavours.join(", ")}</dd>
              </div>
              <div>
                <dt>Slices wanted</dt>
                <dd>{e.slices === 4 ? "4 or more" : e.slices}</dd>
              </div>
              <div>
                <dt>Found us</dt>
                <dd>{e.sourceLabel || "Didn't say"}</dd>
              </div>
              <div>
                <dt>Future pop-ups</dt>
                <dd>{e.updates ? "Yes, email them" : "Not asked for"}</dd>
              </div>
            </dl>
            <div className="row">
              <PickButtons
                id={e.id}
                waitlistId={v.waitlist.id}
                pick={e.pick}
                back={back}
                name={e.name}
                invited={known.invited}
              />
            </div>
          </section>

          <section className="card stack" aria-labelledby="rank-h">
            <h2 id="rank-h">Why number {e.rank}</h2>
            {e.pick === 1 ? <p>You shortlisted them, so they come before everyone you haven't.</p> : null}
            {e.pick === -1 ? <p>You set them aside, so they come after everyone else.</p> : null}
            {e.parts.length ? (
              <ul className="wl-parts">
                {e.parts.map((p) => (
                  <li key={p.label}>
                    <span>{p.label}</span>
                    <strong>+{p.points}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Nothing adds to their score yet.</p>
            )}
            {e.hints.length ? (
              <p className="alert" role="note">
                {e.hints.join(". ")}. Their {e.confirmedAt ? "phone matches" : "phone or email matches"}, which isn't
                proof it's them, so it doesn't add to their score.
              </p>
            ) : null}
            {v.referrer ? (
              <p>
                Joined with <A href={`/admin/waitlist/${v.referrer.id}`}>{v.referrer.name}</A>'s link.
              </p>
            ) : null}
            {v.friends.length ? (
              <p>
                Brought:{" "}
                {v.friends.map((f, i) => (
                  <span key={f.id}>
                    {i ? ", " : ""}
                    <A href={`/admin/waitlist/${f.id}`}>{f.name}</A>
                    {f.confirmed ? "" : " (not confirmed, doesn't count yet)"}
                  </span>
                ))}
              </p>
            ) : null}
            {v.samePhone.length ? (
              <p className="alert" role="note">
                Same phone as{" "}
                {v.samePhone.map((x, i) => (
                  <span key={x.id}>
                    {i ? ", " : ""}
                    <A href={`/admin/waitlist/${x.id}`}>{x.name}</A>
                  </span>
                ))}
                . A family sharing a phone, or one person twice. At the pop-up their slices share one person's limit.
              </p>
            ) : null}
            {v.sameNetwork >= 5 ? (
              <p className="muted">
                {v.sameNetwork} signups came from the same network. That can be an office or a household.
              </p>
            ) : null}
          </section>

          {/* A form for each person: a friend's page is this same screen, and would keep what was typed about this one. */}
          <NoteForm key={e.id} id={e.id} waitlistId={v.waitlist.id} note={e.note} />
        </div>
      </div>
    </Page>
  );
}
