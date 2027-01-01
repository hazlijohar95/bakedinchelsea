import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { loadRequest } from "../../../../worker/admin/requests.js";
import { CONFIRM_FIELD } from "../../../../worker/admin/shared/orders.js";
import { quoteKey } from "../../../../worker/admin/shared/requests.js";
import { ConfirmAlert } from "../../../components/confirm";
import { useDayHint } from "../../../components/day";
import { ActionForm, Field, FieldError, useFormError } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { StatePill } from "../../../components/requests";
import { A, Contact } from "../../../components/ui";
import { declineRequest, getRequest, quoteRequest } from "../../../server/requests";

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
  const { hint, check } = useDayHint(v.dayHint);
  /** What she sent last, and what she was then asked about. Sent back as her yes, for that price, day and time only. */
  const sent = useRef("");
  const [asked, setAsked] = useState("");
  return (
    <section className="card">
      <h2>{v.again ? "Resend quote" : "Send quote"}</h2>
      <p className="hint">The customer will receive an email with a payment link.</p>
      <ActionForm
        action={quoteRequest}
        hidden={{ id: v.request.id, ...(asked ? { [CONFIRM_FIELD]: asked } : {}) }}
        alert={false}
        onError={(error) => setAsked(error.field === CONFIRM_FIELD ? sent.current : "")}
        onEdit={(form) => {
          if (asked && quoteKey(new FormData(form)) !== asked) setAsked("");
        }}
        className="stack"
      >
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
              onChange={(e) => check(e.currentTarget.value)}
            />
          )}
        </Field>
        <SlotChoices slots={v.settings.slots} chosen={v.draft.pickupSlot} />
        <Field label="Description (shown on the quote)" name="description">
          {(c) => <input type="text" maxLength={200} required {...c} defaultValue={v.draft.description} />}
        </Field>
        <ConfirmAlert stale={!asked} />
        <button
          type="submit"
          className="btn primary big"
          // Enter in a field clicks this too, so what she typed is always read here before the form goes.
          onClick={(e) => {
            sent.current = e.currentTarget.form ? quoteKey(new FormData(e.currentTarget.form)) : "";
          }}
        >
          {asked ? "Confirm and send" : v.again ? "Resend quote" : "Send quote"}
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
        {v.state === "to_quote" ? null : <StatePill state={v.state} />}
      </header>
      <p className="lede">
        Requested for <strong>{v.wanted}</strong>
        {v.passed ? (
          <>
            {" "}
            <span className="date-passed">Date passed</span>
          </>
        ) : null}
      </p>
      <div className="split">
        <div className="split-main">
          <section className="card">
            <h2>Request details</h2>
            <p className="prewrap">{r.design || "No design notes."}</p>
            <dl className="facts">
              <Fact label="Servings" value={r.servings} />
              <Fact label="Flavour" value={r.flavour} />
              <Fact label="Budget" value={r.budget} />
              <Fact label="Submitted" value={v.sent} />
            </dl>
          </section>
          {v.quote ? (
            <section className="card stack">
              <h2>Quote</h2>
              <p>{v.quote.text}</p>
              {v.quote.what ? <p className="muted">{v.quote.what}</p> : null}
              <p>
                <Link className="tap" to="/orders/$id" params={{ id: v.quote.orderId }}>
                  View order
                </Link>
              </p>
            </section>
          ) : null}
          {v.decline ? (
            <section className="card stack">
              <h2>Notify customer</h2>
              <p className="hint">The customer hasn't been notified. Send this message:</p>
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
                data-confirm={`Decline request from ${r.name}? Their account will show it as declined. No email is sent: a message to send manually appears next.`}
              >
                Decline request
              </button>
            </ActionForm>
          ) : null}
        </div>
        <div className="split-side">
          <section className="panel" aria-labelledby="contact-h">
            <h2 id="contact-h">Contact</h2>
            <Contact phone={r.phone} email={r.email} person={r.id} />
          </section>
        </div>
      </div>
    </Page>
  );
}
