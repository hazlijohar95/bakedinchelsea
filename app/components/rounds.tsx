// Automatic invitations on the Waitlist page: what starting them would do, with the real numbers and times, and then
// how they stand. The rules are worker/domain/rounds.js's; this only says them.

import { useState } from "react";
import { count } from "../../worker/admin/shared/ui.js";
import { shortMoment } from "../../worker/domain/dates.js";
import { releaseSize } from "../../worker/domain/rounds.js";
import type { getWaitlist } from "../server/waitlist";
import { openToEveryone, startAutomatic, stopAutomatic } from "../server/waitlist";
import { ActionForm, Field } from "./forms";
import { A, Help } from "./ui";

type Ready = Extract<Awaited<ReturnType<typeof getWaitlist>>, { phase: string }>;
type Rounds = NonNullable<Ready["rounds"]>;
type Props = { v: Ready; rounds: Rounds; popup: NonNullable<Ready["popup"]> };

const people = (n: number) => count(n, "person", "people");

/** What pressing Start does, in order. `keep`: what she has typed. */
function stepsOf({ v, rounds, popup }: Props, keep: number) {
  const opens = Math.max(0, rounds.kept - keep);
  const invited = v.counts.invited;
  const ends = shortMoment(rounds.listUntil);
  const open = popup.poolLeft + opens;
  const first = rounds.resting ? shortMoment(rounds.resting) : "Now";
  return [
    ...(opens
      ? [
          {
            when: first,
            what: `${people(rounds.list.waiting)} on the priority list who ${rounds.list.waiting === 1 ? "hasn't" : "haven't"} ordered ${rounds.list.waiting === 1 ? "is" : "are"} emailed that their turn ends ${ends}, and reminded once after 12 hours.`,
          },
          {
            when: ends,
            what: `${keep ? `${count(keep, "slice")} stay reserved for the priority list, and ` : ""}${opens} open to the waitlist.${invited ? ` ${people(invited)} already invited ${invited === 1 ? "is" : "are"} emailed first.` : ""}`,
          },
        ]
      : []),
    {
      when: opens ? "Right after" : first,
      what: `More people are invited in ranking order, enough to sell the ${count(open, "slice")} left${invited ? " without waiting for those already invited" : ""}. Each has a day, with one reminder after 12 hours, before the next people are invited.`,
    },
  ];
}

function Start(props: Props) {
  const { v, rounds, popup } = props;
  const [typed, setTyped] = useState(String(rounds.keep));
  const keep = Math.min(rounds.kept, Math.max(0, Math.trunc(Number(typed)) || 0));
  const steps = stepsOf(props, keep);
  return (
    <>
      <p>Offers unsold slices to the next people, so nobody waits on someone who isn't buying.</p>
      <ActionForm
        action={startAutomatic}
        hidden={{
          waitlistId: v.waitlist.id,
          listUntil: rounds.listUntil,
          ...(rounds.kept ? {} : { keep: "0" }),
        }}
        className="stack"
        guard={false}
      >
        {rounds.kept ? (
          <Field
            label="Keep for the priority list after its turn"
            name="keep"
            className="narrow"
            hint={`${count(rounds.kept, "slice")} reserved for it now.`}
          >
            {(c) => (
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={rounds.kept}
                required
                {...c}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
              />
            )}
          </Field>
        ) : null}
        <ol className="who-when" aria-label="What happens">
          {steps.map((s) => (
            <li key={s.when}>
              <span className="who-when__who">
                <strong>{s.when}</strong>
              </span>
              <span className="who-when__detail">{s.what}</span>
            </li>
          ))}
        </ol>
        <div className="row">
          <button
            type="submit"
            className="btn primary"
            data-confirm={`Start automatic invitations for ${popup.title}?\n\n${steps.map((s) => `${s.when}: ${s.what}`).join("\n\n")}\n\nYou can stop them at any time. Emails already sent can't be undone.`}
          >
            Start automatic invitations
          </button>
          <A className="tap" href={`/admin/popups/${popup.id}/emails`}>
            Preview emails
          </A>
        </div>
      </ActionForm>
    </>
  );
}

type Release = NonNullable<Rounds["release"]>;

/** What opening `each` of every cake to everyone at once means, with the real numbers. */
function everyoneAtOnce({ rounds }: Props, { people: n, stock }: Release, each: number) {
  const open = releaseSize({ inv: stock }, each);
  const rest = stock.poolLeft - open;
  return `${people(n)} on the waitlist without a pass ${n === 1 ? "is" : "are"} emailed at once, including those already invited. Up to ${count(each, "slice")} of every cake, ${open} in all, go to whoever pays first.${rest ? ` The other ${rest} stay for people you invited${rounds.keep ? " and the priority list" : ""}.` : ""}`;
}

/** Instead of inviting people in order: some of every cake, to everyone, at the same moment. */
function Everyone(props: Props & { release: Release }) {
  const { v, rounds, release } = props;
  const [typed, setTyped] = useState(String(release.each ?? release.suggested));
  const each = Math.max(1, Math.trunc(Number(typed)) || 1);
  const when = rounds.openedAt ? "Within 10 minutes" : shortMoment(rounds.listUntil);
  const what = everyoneAtOnce(props, release, each);
  return (
    <>
      <ActionForm action={openToEveryone} hidden={{ waitlistId: v.waitlist.id }} className="stack" guard={false}>
        <Field
          label={release.each ? "Slices of every cake" : "Or email everyone at once: slices of every cake"}
          name="each"
          className="narrow"
          hint={each === release.each ? undefined : `${when}: ${what}`}
        >
          {(c) => (
            <input
              type="number"
              inputMode="numeric"
              min={1}
              required
              {...c}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          )}
        </Field>
        <div className="row">
          <button
            type="submit"
            className="btn"
            data-confirm={`${release.each ? "Change how many slices are open to everyone" : "Email everyone at once"}?\n\n${when}: ${what}${release.each ? "" : "\n\nNobody else is invited in ranking order."}`}
          >
            {release.each ? "Save" : "Email everyone at once"}
          </button>
        </div>
      </ActionForm>
      {release.each && !rounds.openedAt ? (
        <ActionForm action={openToEveryone} hidden={{ waitlistId: v.waitlist.id, each: "" }}>
          <button type="submit" className="btn">
            Invite in ranking order instead
          </button>
        </ActionForm>
      ) : null}
    </>
  );
}

/** How the slices open to everyone stand, before and after they open. */
function standingForAll(props: Props, release: Release, each: number) {
  const { rounds } = props;
  if (!rounds.openedAt)
    return `Priority list's turn until ${shortMoment(rounds.listUntil)}. Then ${everyoneAtOnce(props, release, each)}`;
  const taken = release.stock.flavours.reduce((n, f) => n + f.released, 0);
  const left = releaseSize({ inv: release.stock }, each);
  return `Open to the whole waitlist. ${people(release.told)} emailed, ${count(taken, "slice")} taken and ${left} left. Another ${release.stock.poolLeft - left} are for people you invited and the priority list.`;
}

/** What they are doing now, and what comes next. */
function standing(props: Props) {
  const { v, rounds, popup } = props;
  if (rounds.problem) return rounds.problem;
  if (rounds.release?.each) return standingForAll(props, rounds.release, rounds.release.each);
  if (!rounds.openedAt)
    return `Priority list's turn until ${shortMoment(rounds.listUntil)}. ${people(rounds.list.waiting)} invited ${rounds.list.waiting === 1 ? "hasn't" : "haven't"} ordered. Then ${rounds.keep ? `${count(Math.min(rounds.keep, rounds.kept), "slice")} stay reserved for it and ` : ""}${rounds.opens} open to the waitlist.`;
  const kept = rounds.kept ? `, and ${rounds.kept} reserved for the priority list` : "";
  const now = `${count(popup.poolLeft, "slice")} open to the waitlist${kept}. ${people(rounds.answering)} invited in the last day, expected to take about ${Math.min(rounds.expected, popup.poolLeft)}.`;
  if (!popup.poolLeft) return now;
  if (rounds.inviting) return `${now} ${count(rounds.inviting, "more invitation")} sent within 10 minutes.`;
  if (!v.plan.left) return `${now} No entries left to invite.`;
  return rounds.resting
    ? `${now} Invitations go on ${shortMoment(rounds.resting)}.`
    : `${now} More people are invited if they don't.`;
}

export function AutomaticInvitations({ v }: { v: Ready }) {
  const { rounds, popup } = v;
  if (!rounds || !popup || (rounds.problem && !rounds.on)) return null;
  const { unreached } = rounds.list;
  return (
    <section className="card stack" aria-labelledby="auto-h">
      <div className="with-help">
        <h2 id="auto-h">Automatic invitations</h2>
        {rounds.on ? <span className="pill ready">On</span> : null}
        <Help id="help-auto" about="automatic invitations">
          Slices go to whoever pays first, so more people are invited than there are slices, going by how many invited
          people have bought so far. Invitations stay valid after that day while slices last. Emails are sent from 9am
          to 11pm. Excluded entries are never invited.
        </Help>
      </div>
      {rounds.on ? (
        <>
          <p>{standing({ v, rounds, popup })}</p>
          {rounds.release && !rounds.problem ? (
            <Everyone v={v} rounds={rounds} popup={popup} release={rounds.release} key={rounds.release.each} />
          ) : null}
          <div className="row">
            <ActionForm action={stopAutomatic} hidden={{ waitlistId: v.waitlist.id }}>
              <button
                type="submit"
                className="btn"
                data-confirm="Stop automatic invitations? Nobody new is invited or reminded. Invitations already sent still work, and reserved slices stay as they are now. Links emailed to the whole waitlist at once stop working."
              >
                Stop
              </button>
            </ActionForm>
            <A className="tap" href={`/admin/popups/${popup.id}/emails`}>
              Preview emails
            </A>
          </div>
        </>
      ) : (
        <Start v={v} rounds={rounds} popup={popup} key={rounds.kept} />
      )}
      {unreached ? (
        <p className="alert" role="note">
          <span>
            {people(unreached)} on the priority list {unreached === 1 ? "hasn't" : "haven't"} been reached by email.{" "}
            <A href="/admin/priority">Contact them via WhatsApp</A>
          </span>
        </p>
      ) : null}
    </section>
  );
}
