// A customer's account, on their page: whether they use it, and what Marina can put right in it.

import type { loadAccount } from "../../worker/admin/accounts.js";
import { count } from "../../worker/admin/shared/ui.js";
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
            Last active <strong>{a.lastSeen}</strong>.{" "}
            {a.devices ? `Signed in on ${count(a.devices, "device")}` : "Signed out"}
          </p>
          {a.firstSeen === a.lastSeen ? null : <p className="muted">First sign-in {a.firstSeen}</p>}
        </>
      ) : (
        <p>Never signed in</p>
      )}
      {a.code ? <p>{a.code}</p> : null}
      <p className="muted">Pop-up emails: {updates ? "subscribed" : "not subscribed"}</p>
      {a.dates.length ? (
        <details className="fold">
          <summary>Saved dates</summary>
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
        <summary>Edit name or phone</summary>
        <ActionForm action={saveCustomerDetails} hidden={{ id }} className="stack" ids="account-" noValidate>
          <Field label="Name" name="name">
            {(control) => <input type="text" maxLength={100} autoComplete="off" defaultValue={name} {...control} />}
          </Field>
          <Field label="Phone" name="phone" hint="Pre-fills future orders. Existing orders don't change.">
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
                data-confirm="Unsubscribe this customer from pop-up emails? Only the customer can resubscribe."
              >
                Unsubscribe from pop-up emails
              </button>
            </ActionForm>
          ) : null}
          {a.devices ? (
            <ActionForm action={signOutCustomer} hidden={{ id }}>
              <button
                type="submit"
                className="btn small"
                data-confirm="Sign this customer out of all devices? They'll need a new code to sign in."
              >
                Sign out of all devices
              </button>
            </ActionForm>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
