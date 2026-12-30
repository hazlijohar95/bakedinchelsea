import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActionForm, Field } from "../../../../components/forms";
import { Page, title } from "../../../../components/Page";
import { Calm, Help } from "../../../../components/ui";
import { getPopupEmails, saveEmailNote, sendTestEmail } from "../../../../server/popups";

// The pop-up's emails to the priority list and to waitlist invitees, as they will be sent: to read, add to and test
// before anything goes. They are sent from the Priority list and Waitlist pages.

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
    sent: { to: "/priority", label: "Priority list" },
  },
  {
    audience: "waitlist",
    heading: "To people invited from the waitlist",
    words: "Your own words to people you invite",
    sent: { to: "/waitlist", label: "Waitlist" },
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
          {v.emails.length ? (
            <Help id="help-emails" about="these emails">
              Each email has the customer's own link: they choose, pay online, and that reserves it. “Aisha” stands in
              for their name. Tests go to {v.you}, and their button opens the pop-up's page as anyone sees it.
            </Help>
          ) : null}
        </div>
      </header>
      {v.emails.length ? (
        <p className="lede">A preview. Nothing is sent to customers from here.</p>
      ) : (
        <Calm>This pop-up has no early access, so there is nobody to tell first.</Calm>
      )}
      {AUDIENCES.map(({ audience, heading, words, sent }) => {
        const emails = v.emails.filter((e) => e.audience === audience);
        if (!emails.length) return null;
        return (
          <div className="stack email-group" key={audience}>
            <h2>{heading}</h2>
            <ActionForm action={saveEmailNote} hidden={{ id: v.popup.id, audience }} className="card stack">
              <Field
                label={words}
                name={`note_${audience}`}
                help={
                  audience === "list"
                    ? "They go near the top of both emails."
                    : "They go near the top of the invitation, not the last call."
                }
              >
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
            <p>
              Ready?{" "}
              <Link className="tap" to={sent.to}>
                Send them from {sent.label}
              </Link>
            </p>
          </div>
        );
      })}
    </Page>
  );
}
