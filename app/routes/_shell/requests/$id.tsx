import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { loadRequest } from "../../../../worker/admin/requests.js";
import { isDate } from "../../../../worker/domain/dates.js";
import { ActionForm, Field, FieldError, useFormError } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { StatePill } from "../../../components/requests";
import { A, Contact } from "../../../components/ui";
import { declineRequest, getDayLoad, getRequest, quoteRequest } from "../../../server/requests";

export const Route = createFileRoute("/_shell/requests/$id")({
  staticData: { section: "requests" },
  loader: async ({ params }) => {
    const request = await getRequest({ data: { id: params.id } });
    if (!request) throw notFound();
    return request;
  },
  head: ({ loaderData }) => title(loaderData ? loaderData.request.name : "Not found"),
  component: RequestPage,
});

type RequestData = NonNullable<Awaited<ReturnType<typeof loadRequest>>>;

function Fact({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** The collection times as radio buttons, with the form's complaint about them. */
function SlotChoices({ slots, chosen }: { slots: RequestData["settings"]["slots"]; chosen: string }) {
  const bad = useFormError()?.field === "pickupSlot";
  return (
    <fieldset className="field" id="f-pickupSlot" aria-describedby={bad ? "e-pickupSlot" : undefined}>
      <legend>Collection time</legend>
      <div className="choices">
        {slots.map((s) => (
          <label className="choice" key={s.id}>
            <input type="radio" name="pickupSlot" value={s.id} required defaultChecked={s.id === chosen} />{" "}
            <span>{s.label}</span>
          </label>
        ))}
      </div>
      <FieldError name="pickupSlot" />
    </fieldset>
  );
}

/** The quote form. The date's hint says what that day already holds, and follows the date as she changes it. */
function QuoteForm({ v }: { v: RequestData }) {
  const [hint, setHint] = useState(v.dayHint);
  const asked = useRef(0);
  async function check(date: string) {
    const n = ++asked.current;
    if (!isDate(date)) {
      setHint(undefined);
      return;
    }
    try {
      const day = await getDayLoad({ data: { date } });
      if (n === asked.current) setHint(day.hint);
    } catch {
      if (n === asked.current) setHint(undefined);
    }
  }
  return (
    <section className="card">
      <h2>{v.again ? "Send the quote again" : "Send a quote"}</h2>
      <p className="hint">The customer gets an email with a payment link. Paying confirms the order.</p>
      <ActionForm action={quoteRequest} hidden={{ id: v.request.id }} className="stack">
        <Field label="Price" name="amount" className="narrow">
          {(c) => (
            <span className="money">
              <span aria-hidden="true">RM</span>
              <input type="text" inputMode="decimal" autoComplete="off" required {...c} defaultValue={v.draft.amount} />
            </span>
          )}
        </Field>
        <Field label="Collection date" name="pickupDate" className="narrow" hint={hint}>
          {(c) => (
            <input
              type="date"
              min={v.today}
              required
              {...c}
              defaultValue={v.draft.pickupDate}
              onChange={(e) => void check(e.currentTarget.value)}
            />
          )}
        </Field>
        <SlotChoices slots={v.settings.slots} chosen={v.draft.pickupSlot} />
        <Field label="What you're making" name="description" hint="One line. The customer sees it on the quote.">
          {(c) => <input type="text" maxLength={200} required {...c} defaultValue={v.draft.description} />}
        </Field>
        <button type="submit" className="btn primary big">
          {v.again ? "Send the quote again" : "Send quote"}
        </button>
      </ActionForm>
    </section>
  );
}

function RequestPage() {
  const v = Route.useLoaderData();
  const r = v.request;
  return (
    <Page>
      <p className="crumb">
        <A href="/admin/requests">Custom requests</A>
      </p>
      <header className="page-head is-named">
        <h1>{r.name}</h1>
        <StatePill state={v.state} />
      </header>
      <p className="lede">
        Wants a cake for <strong>{v.wanted}</strong>
        {v.passed ? (
          <>
            {" "}
            <span className="date-passed">That date has passed.</span>
          </>
        ) : null}
      </p>
      <div className="split">
        <div className="split-side">
          <section className="panel" aria-labelledby="contact-h">
            <h2 id="contact-h">Contact</h2>
            <Contact phone={r.phone} email={r.email} person={r.id} />
          </section>
        </div>
        <div className="split-main">
          <section className="card">
            <h2>What they asked for</h2>
            <p className="prewrap">{r.design || "No design notes."}</p>
            <dl className="facts">
              <Fact label="Servings" value={r.servings} />
              <Fact label="Flavour" value={r.flavour} />
              <Fact label="Budget" value={r.budget} />
              <Fact label="Sent" value={v.sent} />
            </dl>
          </section>
          {v.quote ? (
            <section className="card stack">
              <div className="row spread">
                <h2>Quote</h2>
                <StatePill state={v.state} />
              </div>
              <p>{v.quote.text}</p>
              {v.quote.what ? <p className="muted">{v.quote.what}</p> : null}
              <p>
                <Link className="tap" to="/orders/$id" params={{ id: v.quote.orderId }}>
                  Open the order
                </Link>
              </p>
            </section>
          ) : null}
          {v.decline ? (
            <section className="card stack">
              <h2>Let them know</h2>
              <p className="hint">Declining doesn't email them. Send this, or change it first.</p>
              <p className="quote-text">{v.decline.text}</p>
              <div className="contact">
                {v.decline.whatsapp ? (
                  <a className="btn wa" href={v.decline.whatsapp} target="_blank" rel="noopener">
                    <Icon name="whatsapp" />
                    WhatsApp
                  </a>
                ) : null}
                {v.decline.email ? (
                  <a className="btn" href={v.decline.email}>
                    <Icon name="mail" />
                    Email
                  </a>
                ) : null}
              </div>
            </section>
          ) : null}
          {v.canQuote ? <QuoteForm key={`${r.id}|${v.state}`} v={v} /> : null}
          {v.canDecline ? (
            <ActionForm action={declineRequest} hidden={{ id: r.id }} className="card other-actions">
              <button
                type="submit"
                className="btn small danger"
                data-confirm={`Decline ${r.name}'s request? You'll get a message to send them next.`}
              >
                Decline request
              </button>
            </ActionForm>
          ) : null}
        </div>
      </div>
    </Page>
  );
}
