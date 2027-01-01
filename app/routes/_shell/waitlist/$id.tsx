import { createFileRoute, Link } from "@tanstack/react-router";
import { dateTime } from "../../../../worker/domain/dates.js";
import { ActionForm, Field, useSaveOnLeave } from "../../../components/forms";
import { broughtText, FriendDots, SAME_NETWORK } from "../../../components/insights";
import { Page, title } from "../../../components/Page";
import { A, Contact } from "../../../components/ui";
import { InviteNow, InviteOne, Known, PickButtons, SendInvite } from "../../../components/waitlist";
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
      <Field label="Internal note" name="note">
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

/** Friends who joined by this person's link, each leading to their own page. */
function FriendNames({ label, friends }: { label: string; friends: { id: string; name: string }[] }) {
  if (!friends.length) return null;
  return (
    <p>
      <span className="muted">{label}:</span>{" "}
      {friends.map((f, i) => (
        <span key={f.id}>
          {i ? ", " : ""}
          <A href={`/admin/waitlist/${f.id}`}>{f.name}</A>
        </span>
      ))}
    </p>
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
        Rank {e.rank} of {v.of}. Joined {dateTime(e.createdAt)}.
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
                Payment pending: pass <A href={`/admin/orders/${e.pass.id}`}>{e.pass.id}</A>.
              </p>
            ) : null}
            {e.inviteId ? (
              <>
                <p>
                  Invited {e.invitedAt ? dateTime(e.invitedAt) : ""}.{" "}
                  {e.scheduled && v.emailsFrom
                    ? `${e.inviteSentAt ? "Early access opens" : "Email scheduled for"} ${dateTime(v.emailsFrom)}${e.inviteSentAt ? "" : ", when early access opens"}.`
                    : e.inviteSentAt
                      ? `Email sent ${dateTime(e.inviteSentAt)}.`
                      : "The email will be sent within a few minutes."}{" "}
                  {e.openedAt && v.emailsFrom && !e.passState ? "Can pre-order now, before early access opens." : null}
                </p>
                {e.canOpen && !v.inviteProblem ? (
                  <InviteNow
                    ids={[e.id]}
                    waitlistId={v.waitlist.id}
                    back={back}
                    label="Invite now"
                    ask="Invite now instead?"
                    who="This person"
                  />
                ) : null}
                {v.invite && !e.passState && !e.scheduled ? (
                  <SendInvite url={v.invite.url} message={v.invite.message} phone={e.phone} />
                ) : null}
                {e.passState ? null : (
                  <ActionForm action={revokeInvite} hidden={{ id: e.id }}>
                    <button
                      type="submit"
                      className="btn small danger"
                      data-confirm={`Revoke ${e.name}'s invitation? ${e.inviteSentAt ? "The email has already been sent. Its link will no longer grant early access." : ""}`}
                    >
                      Revoke invitation
                    </button>
                  </ActionForm>
                )}
              </>
            ) : e.canInvite ? (
              <>
                {e.declinedAt ? (
                  <p className="muted">
                    {e.declineSent
                      ? "“Not selected” email sent. You can still invite this person."
                      : "“Not selected” email scheduled. Inviting now cancels it."}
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
              <p className="muted">Excluded. Restore this entry to invite them.</p>
            ) : null}
          </section>

          <section className="panel stack" aria-labelledby="contact-h">
            <h2 id="contact-h">Contact</h2>
            <Contact phone={e.phone} email={e.email} person={e.id} />
            <p className="muted">
              {e.confirmedAt ? `Email confirmed ${dateTime(e.confirmedAt)}` : "Email not confirmed"}
            </p>
          </section>
        </div>
        <div className="split-main">
          <section className="card stack" aria-labelledby="answers-h">
            <h2 id="answers-h">Responses</h2>
            {e.why ? (
              <blockquote className="wl-why-big">{e.why}</blockquote>
            ) : (
              <p className="muted">No reason given.</p>
            )}
            <dl className="facts">
              {e.beenLabel ? (
                <div>
                  <dt>Previous customer</dt>
                  <dd>{e.beenLabel}</dd>
                </div>
              ) : null}
              <div>
                <dt>Flavour preferences</dt>
                <dd>{e.flavours.join(", ")}</dd>
              </div>
              <div>
                <dt>Slices requested</dt>
                <dd>{e.slices === 4 ? "4 or more" : e.slices}</dd>
              </div>
              <div>
                <dt>Source</dt>
                <dd>{e.sourceLabel || "Not provided"}</dd>
              </div>
              <div>
                <dt>Pop-up emails</dt>
                <dd>{e.updates ? "Subscribed" : "Not subscribed"}</dd>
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
            <h2 id="rank-h">Ranking</h2>
            {e.pick === 1 ? <p>Shortlisted: ranked above entries that aren't.</p> : null}
            {e.pick === -1 ? <p>Excluded: ranked below all other entries.</p> : null}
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
              <p className="muted">No score factors.</p>
            )}
            {e.hints.length ? (
              <p className="alert" role="note">
                {e.hints.join(". ")}. Matched by {e.confirmedAt ? "phone" : "phone or email"} only. Unverified, so not
                included in the score.
              </p>
            ) : null}
            {v.samePhone.length ? (
              <p className="alert" role="note">
                Duplicate phone number:{" "}
                {v.samePhone.map((x, i) => (
                  <span key={x.id}>
                    {i ? ", " : ""}
                    <A href={`/admin/waitlist/${x.id}`}>{x.name}</A>
                  </span>
                ))}
                . These entries share one per-person slice limit.
              </p>
            ) : null}
            {v.sameNetwork >= 5 ? (
              <p className="muted">
                {v.sameNetwork} signups from the same network. This may be a shared office or household.
              </p>
            ) : null}
          </section>

          {v.referrer || v.brought ? (
            <section className="card stack" aria-labelledby="referrals-h">
              <h2 id="referrals-h">Referrals</h2>
              {v.referrer ? (
                <p>
                  Referred by <A href={`/admin/waitlist/${v.referrer.id}`}>{v.referrer.name}</A>
                </p>
              ) : null}
              {v.brought ? (
                <>
                  <div>
                    <FriendDots brought={v.brought} />
                    <p>{broughtText(v.brought)}</p>
                  </div>
                  <FriendNames label="Confirmed" friends={v.friends.filter((f) => f.confirmed)} />
                  <FriendNames label="Not confirmed yet" friends={v.friends.filter((f) => !f.confirmed)} />
                  {v.brought.network >= SAME_NETWORK ? (
                    <p className="muted">
                      {v.brought.network} of them joined from the same network. This may be a shared office or
                      household.
                    </p>
                  ) : null}
                </>
              ) : null}
            </section>
          ) : null}

          {/* A form for each person: a friend's page is this same screen, and would keep what was typed about this one. */}
          <NoteForm key={e.id} id={e.id} waitlistId={v.waitlist.id} note={e.note} />
        </div>
      </div>
    </Page>
  );
}
