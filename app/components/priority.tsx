// The priority list's entry form, shared by the add form and an entry's page.

import type { PriorityFields } from "../../worker/popups/store.js";
import { Field } from "./forms";

/** Name, phone, email and a note to herself. Either a phone or an email is enough. */
export function EntryFields({ entry, submit }: { entry: PriorityFields; submit: string }) {
  return (
    <>
      <Field label="Name" name="name">
        {(c) => <input type="text" maxLength={100} required autoComplete="off" {...c} defaultValue={entry.name} />}
      </Field>
      <div className="popup-pair">
        <Field label="Phone" name="phone">
          {(c) => <input type="tel" maxLength={30} autoComplete="off" {...c} defaultValue={entry.phone} />}
        </Field>
        <Field label="Email" name="email">
          {(c) => <input type="email" maxLength={254} autoComplete="off" {...c} defaultValue={entry.email} />}
        </Field>
      </div>
      <Field label="Note" name="note" hint="Only you see this. Clear it once you've checked the details.">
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
