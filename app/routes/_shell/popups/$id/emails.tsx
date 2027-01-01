import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActionForm, Field } from "../../../../components/forms";
import { Page, title } from "../../../../components/Page";
import { Help } from "../../../../components/ui";
import { getPopupEmails, saveEmailNote, sendPopupNews, sendTestEmail } from "../../../../server/popups";

// The pop-up's emails to the priority list, to waitlist invitees and to everyone who asked to hear about later pop-ups,
// as they will be sent: to read, add to and test before anything goes. The first two are sent from the Priority list and
// Waitlist pages, the last from here.

export const Route = createFileRoute("/_shell/popups/$id/emails")({
  staticData: { section: "popups" },
  loader: async ({ params }) => {
    const v = await getPopupEmails({ data: { id: params.id } });
    if (!v) throw notFound();
    return v;
  },
  head: ({ loaderData }) => title(loaderData ? `Emails · ${loaderData.popup.title}` : "Emails"),
  component: Emails,
});

type View = NonNullable<Awaited<ReturnType<typeof getPopupEmails>>>;
type Email = View["emails"][number];
type OnToggle = (kind: string, open: boolean) => void;

const AUDIENCES = [
  {
    audience: "list",
    heading: "To the priority list",
    words: "Your own words to the priority list",
    help: "They go near the top of the first email, not the last call.",
    sent: { to: "/priority", label: "Priority list" },
  },
  {
    audience: "waitlist",
    heading: "To people invited from the waitlist",
    words: "Your own words to people you invite",
    help: "They go near the top of the invitation, not the last call.",
    sent: { to: "/waitlist", label: "Waitlist" },
  },
  {
    audience: "news",
    heading: "To everyone who asked to hear about pop-ups",
    words: "Your own words to everyone who asked",
    help: "They go near the top. Say what's new this time: a flavour, the place, why you're doing it.",
    sent: null,
  },
] as const;

/**
 * The email itself, as tall as it needs. It is only a picture of one: the frame runs no scripts, and its links can't be
 * pressed. The admin's content policy drops the email's own style block, so it is put back as a sheet the page made.
 */
function EmailFrame({ email }: { email: Email }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(600);
  const draw = useCallback(() => {
    const doc = frame.current?.contentDocument;
    const view = doc?.defaultView;
    if (!doc?.body || !view) return;
    const sheet = new view.CSSStyleSheet();
    sheet.replaceSync([...doc.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n"));
    doc.adoptedStyleSheets = [sheet];
    const fit = () => setHeight(Math.ceil(doc.body.getBoundingClientRect().height));
    fit();
    void doc.fonts.ready.then(fit);
  }, []);
  // On a page the server drew, the email can finish loading before this script runs, and `onLoad` never comes.
  useEffect(() => {
    if (frame.current?.contentDocument?.readyState === "complete") draw();
  }, [draw]);
  return (
    <iframe
      ref={frame}
      className="email-frame"
      title={`${email.name}, as it will be sent`}
      srcDoc={email.html}
      sandbox="allow-same-origin"
      tabIndex={-1}
      style={{ height }}
      onLoad={draw}
    />
  );
}

/** One email, folded to what it is and when it goes. It is drawn only while open: a hidden frame has no height to fit. */
function EmailCard({ email, v, open, onToggle }: { email: Email; v: View; open: boolean; onToggle: OnToggle }) {
  return (
    <details className="card fold email-card" open={open} onToggle={(e) => onToggle(email.kind, e.currentTarget.open)}>
      <summary>
        <span>
          <strong>{email.name}</strong>
          <span className="muted">{email.when}</span>
        </span>
      </summary>
      {open ? (
        <div className="stack">
          <p>
            Subject: <strong>{email.subject}</strong>
          </p>
          <EmailFrame email={email} key={email.html} />
          <ActionForm action={sendTestEmail} hidden={{ id: v.popup.id, kind: email.kind }}>
            <button type="submit" className="btn">
              Send me a test<span className="sr-only"> of “{email.name}”</span>
            </button>
          </ActionForm>
        </div>
      ) : null}
    </details>
  );
}

const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);

/** The email to everyone who asked: the button that sends it, then how far it has got. */
function SendNews({ v }: { v: View }) {
  const { started, sent, waiting, failed, blocked } = v.news;
  return (
    <div className="card stack">
      {started ? (
        <p>
          Sent to <strong>{people(sent)}</strong>
          {waiting && !blocked ? `, and ${waiting} still to go. They leave in batches, every ten minutes.` : "."}
          {failed ? ` ${people(failed)} couldn't be reached so far. Those are tried again.` : ""}
        </p>
      ) : null}
      {blocked ? (
        <p>
          {blocked.why}
          {blocked.settings ? (
            <>
              {" "}
              <Link className="tap" to="/settings">
                Your business details, in Settings
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      {started || blocked ? null : (
        <>
          <p>
            Goes to <strong>{people(waiting)}</strong> who ticked “Email me about future pop-ups”. Anyone with a pass,
            on this pop-up's waitlist or with early access is left out, since they already know. Each email has a link
            to stop them.
          </p>
          <ActionForm action={sendPopupNews} hidden={{ id: v.popup.id }}>
            <button
              type="submit"
              className="btn primary"
              data-confirm={`Email ${people(waiting)} about ${v.popup.title}? It can't be taken back.`}
            >
              Email {people(waiting)}
            </button>
          </ActionForm>
        </>
      )}
    </div>
  );
}

function Emails() {
  const v = Route.useLoaderData();
  const [opened, setOpened] = useState<string[]>([]);
  const toggle: OnToggle = (kind, open) =>
    setOpened((was) => (open ? [...new Set([...was, kind])] : was.filter((k) => k !== kind)));
  // Her words saved, the first email that carries them opens, to see them in place.
  const { notes } = v;
  const seen = useRef(notes);
  useEffect(() => {
    const changed = AUDIENCES.find(({ audience }) => notes[audience] !== seen.current[audience]);
    seen.current = notes;
    const first = changed && notes[changed.audience] && v.emails.find((e) => e.audience === changed.audience);
    if (first) setOpened((was) => [...new Set([...was, first.kind])]);
  }, [notes, v.emails]);
  return (
    <Page>
      <p className="crumb">
        <Link to="/popups/$id" params={{ id: v.popup.id }} activeOptions={{ exact: true }}>
          {v.popup.title}
        </Link>
      </p>
      <header className="page-head">
        <div className="with-help">
          <h1>Emails</h1>
          <Help id="help-emails" about="these emails">
            “Aisha” stands in for the customer's name. Emails to the priority list and to people you invite have the
            customer's own link, which lets them order early. Tests go to {v.you}, and their button opens the pop-up's
            page as anyone sees it.
          </Help>
        </div>
      </header>
      <p className="lede">Read each one, and send yourself a test, before it goes.</p>
      {AUDIENCES.map(({ audience, heading, words, help, sent }) => {
        const emails = v.emails.filter((e) => e.audience === audience);
        if (!emails.length) return null;
        return (
          <div className="stack email-group" key={audience}>
            <h2>{heading}</h2>
            <ActionForm action={saveEmailNote} hidden={{ id: v.popup.id, audience }} className="card stack">
              <Field label={words} name={`note_${audience}`} help={help}>
                {(c) => (
                  <textarea
                    {...c}
                    rows={3}
                    maxLength={v.noteMax}
                    defaultValue={v.notes[audience]}
                    key={v.notes[audience]}
                  />
                )}
              </Field>
              <div>
                <button type="submit" className="btn">
                  Save and see it<span className="sr-only"> in the email</span>
                </button>
              </div>
            </ActionForm>
            {emails.map((email) => (
              <EmailCard key={email.kind} email={email} v={v} open={opened.includes(email.kind)} onToggle={toggle} />
            ))}
            {sent ? (
              <p>
                Ready?{" "}
                <Link className="tap" to={sent.to}>
                  Send them from {sent.label}
                </Link>
              </p>
            ) : (
              <SendNews v={v} />
            )}
          </div>
        );
      })}
    </Page>
  );
}
