// A customer's account, on their page: whether they use it, and what Marina can put right in it.

import type { loadAccount } from "../../worker/admin/accounts.js";
import { count } from "../../worker/admin/ui.js";
import { saveCustomerDetails, signOutCustomer, stopCustomerUpdates } from "../server/customers";
import { ActionForm, Field } from "./forms";

type Account = NonNullable<Awaited<ReturnType<typeof loadAccount>>>;

export function AccountPanel({
  id,
  name,
  phone,
  updates,
  account: a,
}: {
  id: string;
  name: string;
  phone: string;
  updates: boolean;
  account: Account;
}) {
  return (
    <section className="panel" aria-labelledby="account-h">
      <h2 id="account-h">Account</h2>
      {a.lastSeen ? (
        <>
          <p>
            Last here <strong>{a.lastSeen}</strong>,{" "}
            {a.devices ? `signed in on ${count(a.devices, "device")}` : "signed out now"}.
          </p>
          {a.firstSeen === a.lastSeen ? null : <p className="muted">First signed in {a.firstSeen}.</p>}
        </>
      ) : (
        <p>Hasn't signed in yet.</p>
      )}
      {a.code ? <p>{a.code}</p> : null}
      <p className="muted">{updates ? "Wants" : "Hasn't asked for"} emails about future pop-ups.</p>
      {a.dates.length ? (
        <details className="fold">
          <summary>Dates to remember</summary>
          <ul className="rows">
            {a.dates.map((d) => (
              <li key={`${d.day}${d.label}`}>
                <span className="row-text">
                  <strong className="break">{d.label}</strong>
                  <span className="muted">{d.day}</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <details className="fold">
        <summary>Change their name or phone</summary>
        <ActionForm action={saveCustomerDetails} hidden={{ id }} className="stack" ids="account-" noValidate>
          <Field label="Name" name="name">
            {(control) => <input type="text" maxLength={100} autoComplete="off" defaultValue={name} {...control} />}
          </Field>
          <Field label="Phone" name="phone" hint="Fills in their next order. Orders already placed keep theirs.">
            {(control) => <input type="tel" maxLength={30} autoComplete="off" defaultValue={phone} {...control} />}
          </Field>
          {a.saved ? <p className="muted break">{a.saved}</p> : null}
          <div className="row">
            <button type="submit" className="btn small">
              Save
            </button>
          </div>
        </ActionForm>
      </details>
      {updates || a.devices ? (
        <div className="other-actions">
          {updates ? (
            <ActionForm action={stopCustomerUpdates} hidden={{ id }}>
              <button
                type="submit"
                className="btn small"
                data-confirm="Stop emails about future pop-ups? Only they can turn them back on."
              >
                Stop pop-up emails
              </button>
            </ActionForm>
          ) : null}
          {a.devices ? (
            <ActionForm action={signOutCustomer} hidden={{ id }}>
              <button
                type="submit"
                className="btn small"
                data-confirm="Sign them out on every device? They need a new code to sign in again."
              >
                Sign out everywhere
              </button>
            </ActionForm>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
