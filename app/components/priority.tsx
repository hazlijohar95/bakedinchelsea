// The priority list's entry form, shared by the add form and an entry's page.

import { useLayoutEffect, useRef, useState } from "react";
import { suggestEmail } from "../../site/js/shop/email-hint.js";
import { KEEP_EMAIL } from "../../worker/admin/ui.js";
import type { PriorityFields } from "../../worker/db/priority.js";
import { Field, useFormError } from "./forms";

/**
 * The email box. When the server asks whether an address is a slip, one tap takes what it suggests; pressing the form's
 * button again sends the address back as the one to keep.
 */
function EmailField({ value, help }: { value: string; help?: string }) {
  const error = useFormError();
  const input = useRef<HTMLInputElement>(null);
  const [asked, setAsked] = useState("");
  // What was typed when the answer came, not what is typed after it.
  useLayoutEffect(() => setAsked(error?.field === "email" ? (input.current?.value.trim() ?? "") : ""), [error]);
  const meant = asked ? suggestEmail(asked) : null;
  function take() {
    if (!input.current || !meant) return;
    input.current.value = meant;
    input.current.focus();
    setAsked("");
  }
  return (
    <div className="stack">
      <Field label="Email" name="email" help={help}>
        {(c) => <input ref={input} type="email" maxLength={254} autoComplete="off" {...c} defaultValue={value} />}
      </Field>
      {meant ? (
        <>
          <input type="hidden" name={KEEP_EMAIL} value={asked} />
          <div>
            <button type="button" className="btn small" onClick={take}>
              Use {meant}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** Name, phone, email and a note to herself. Either a phone or an email is enough. `emailed`: when saving emails them. */
export function EntryFields({ entry, submit, emailed }: { entry: PriorityFields; submit: string; emailed?: string }) {
  return (
    <>
      <Field label="Name" name="name">
        {(c) => <input type="text" maxLength={100} required autoComplete="off" {...c} defaultValue={entry.name} />}
      </Field>
      <div className="popup-pair">
        <Field
          label="Phone"
          name="phone"
          help="Their pre-order has to use every detail written here, so leave out one you can't read."
        >
          {(c) => <input type="tel" maxLength={30} autoComplete="off" {...c} defaultValue={entry.phone} />}
        </Field>
        <EmailField value={entry.email} help={emailed} />
      </div>
      <Field label="Private note" name="note">
        {(c) => <input type="text" maxLength={200} autoComplete="off" {...c} defaultValue={entry.note} />}
      </Field>
      <div>
        <button type="submit" className="btn primary">
          {submit}
        </button>
      </div>
    </>
  );
}
