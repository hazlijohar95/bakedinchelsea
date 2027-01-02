import { createFileRoute, Link } from "@tanstack/react-router";
import { dateTime } from "../../../../worker/domain/dates.js";
import { ActionForm, Field } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { A, headingOf } from "../../../components/ui";
import { createWaitlist, getWaitlistSettings, saveWaitlist } from "../../../server/waitlist";

type Search = { w?: string };

export const Route = createFileRoute("/_shell/waitlist/settings")({
  staticData: { section: "waitlist" },
  validateSearch: (search: Record<string, unknown>): Search => ({
    w: typeof search.w === "string" && search.w ? search.w : undefined,
  }),
  loaderDeps: ({ search }) => ({ w: search.w }),
  loader: ({ deps }) => getWaitlistSettings({ data: deps }),
  head: () => title("Waitlist settings"),
  component: WaitlistSettings,
});

type View = Awaited<ReturnType<typeof getWaitlistSettings>>;
type Values = {
  title: string;
  opens: { date: string; time: string };
  closes: { date: string; time: string };
  limit: string;
  popupId: string;
  flavours: string;
};

/** The fields a waitlist is made of, for editing one or starting the next. */
function WaitlistFields({ v, values, submit }: { v: View; values: Values; submit: string }) {
  return (
    <>
      <Field label="Name" name="title">
        {(c) => (
          <input
            type="text"
            maxLength={60}
            required
            autoComplete="off"
            placeholder="Pop-up No. 2"
            {...c}
            defaultValue={values.title}
          />
        )}
      </Field>
      <fieldset className="field">
        <legend>Opens</legend>
        <div className="popup-datetime">
          <Field label="Date" name="opensDate">
            {(c) => <input type="date" required {...c} defaultValue={values.opens.date} />}
          </Field>
          <Field label="Time" name="opensTime">
            {(c) => <input type="time" required {...c} defaultValue={values.opens.time} />}
          </Field>
        </div>
      </fieldset>
      <fieldset className="field">
        <legend>Closes</legend>
        <div className="popup-datetime">
          <Field label="Date" name="closesDate">
            {(c) => <input type="date" required {...c} defaultValue={values.closes.date} />}
          </Field>
          <Field label="Time" name="closesTime">
            {(c) => <input type="time" required {...c} defaultValue={values.closes.time} />}
          </Field>
        </div>
      </fieldset>
      <Field
        label="Limit"
        name="limit"
        className="narrow"
        help="The waitlist closes itself once this many people have joined, even before its closing time. Leave blank for no limit."
      >
        {(c) => <input type="number" inputMode="numeric" min={1} {...c} defaultValue={values.limit} />}
      </Field>
      <Field
        label="Linked pop-up"
        name="popupId"
        help="Invited customers pre-order from this pop-up. Choose who can order, and from when, in its details."
      >
        {(c) => (
          <select {...c} defaultValue={values.popupId}>
            <option value="">None selected</option>
            {v.popups.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}, {dateTime(p.startsAt)}
                {p.status === "draft" ? " (draft)" : ""}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field
        label="Flavour options"
        name="flavours"
        help={`One per line, up to 20. Leave blank to use ${v.offeredAt ? `the flavours from ${v.offeredAt}` : "the menu, or the pop-up's flavours once it's published"}: ${v.offered.join(", ")}. “Surprise me” is always included.`}
      >
        {(c) => <textarea rows={5} {...c} defaultValue={values.flavours} />}
      </Field>
      <div>
        <button type="submit" className="btn primary">
          {submit}
        </button>
      </div>
    </>
  );
}

function WaitlistSettings() {
  const v = Route.useLoaderData();
  const w = v.waitlist;
  const blank: Values = {
    title: "",
    opens: { date: "", time: "00:00" },
    closes: { date: "", time: "23:59" },
    limit: "",
    popupId: "",
    flavours: "",
  };
  const create = (
    <ActionForm action={createWaitlist} className="card stack" noValidate ids="next-">
      <WaitlistFields v={v} values={blank} submit="Create waitlist" />
    </ActionForm>
  );
  return (
    <Page>
      <p className="crumb">
        <Link to="/waitlist" search={w ? { w: w.id } : {}} activeOptions={{ exact: true }}>
          Waitlist
        </Link>
      </p>
      <h1>{w ? `${headingOf(w.title)} waitlist settings` : "Create waitlist"}</h1>
      {w ? (
        // Each waitlist has a form of its own, or opening another from the list below would leave this one's values in it.
        <ActionForm key={w.id} action={saveWaitlist} hidden={{ waitlistId: w.id }} className="card stack" noValidate>
          <WaitlistFields v={v} values={w} submit="Save" />
        </ActionForm>
      ) : null}
      {w ? (
        // Folded away: she is here to change this one, and two of the same form in a row are easy to mix up.
        <details className="wl-next">
          <summary className="btn">Create next waitlist</summary>
          <p className="muted">The current waitlist stays live until the new one opens.</p>
          {create}
        </details>
      ) : (
        create
      )}
      {v.waitlists.length > 1 ? (
        <>
          <h2 className="section-head">All waitlists</h2>
          <ul className="rows">
            {v.waitlists.map((x) => (
              <li key={x.id}>
                <A className="row-link" href={`/admin/waitlist/settings?w=${x.id}`}>
                  <span className="row-text">
                    <strong>{x.title}</strong>
                    <span className="muted">
                      {dateTime(x.opensAt)} to {dateTime(x.closesAt)}
                    </span>
                  </span>
                  <Icon name="chevron" />
                </A>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Page>
  );
}
