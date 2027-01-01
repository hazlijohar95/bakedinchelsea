// The priority list's entry form, shared by the add form and an entry's page.

import type { PriorityFields } from "../../worker/db/priority.js";
import { Field } from "./forms";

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
        <Field label="Email" name="email" help={emailed}>
          {(c) => <input type="email" maxLength={254} autoComplete="off" {...c} defaultValue={entry.email} />}
        </Field>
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
