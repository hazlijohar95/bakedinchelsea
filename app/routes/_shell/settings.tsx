import { createFileRoute } from "@tanstack/react-router";
import { createContext, type MouseEvent, type ReactNode, useContext, useEffect, useState } from "react";
import type { FormError } from "../../../worker/admin/app.js";
import {
  editDraft,
  type SettingsDraft,
  type SettingsError,
  type SlotRow,
  settingsDraftFromForm,
  WEEK,
} from "../../../worker/admin/settings.js";
import { count } from "../../../worker/admin/ui.js";
import { BOUNDS } from "../../../worker/domain/settings.js";
import {
  type Action,
  ActionForm,
  type ControlProps,
  ErrorSummary,
  FieldLabel,
  FormAlert,
  MoneyInput,
} from "../../components/forms";
import { Icon } from "../../components/Icon";
import { Page, title } from "../../components/Page";
import { SignOut } from "../../components/sign-out";
import { Help } from "../../components/ui";
import { getSettings, saveSettings, setCakeOrders, setOrdersOpen, setWebsite } from "../../server/settings";

export const Route = createFileRoute("/_shell/settings")({
  staticData: { section: "settings" },
  loader: () => getSettings(),
  head: () => title("Settings"),
  component: Settings,
});

const ADVANCED = ["windowDays", "holdMinutes", "quoteDays"];

/** Every problem the last save found. A field shows its own, so several can show at once. */
const ErrorsContext = createContext<FormError[]>([]);

const isSettingsError = (error: FormError): error is SettingsError => "errors" in error;

/** A labelled control with its help and, out of all the problems, its own. */
function SettingsField({
  label,
  name,
  help,
  className = "",
  children,
}: {
  label: string;
  name: string;
  help?: string;
  className?: string;
  children: (control: ControlProps) => ReactNode;
}) {
  const error = useContext(ErrorsContext).find((e) => e.field === name);
  const describedBy = [help ? `help-${name}` : "", error ? `e-${name}` : ""].filter(Boolean).join(" ");
  return (
    <div className={`field ${className}`.trim()}>
      <FieldLabel label={label} name={name} help={help} />
      {children({
        id: `f-${name}`,
        name,
        "aria-describedby": describedBy || undefined,
        ...(error ? { "aria-invalid": true } : {}),
      })}
      {error ? (
        <p className="field-error" id={`e-${name}`}>
          {error.error}
        </p>
      ) : null}
    </div>
  );
}

function NumberField({
  label,
  name,
  help,
  draft,
}: {
  label: string;
  name: keyof typeof BOUNDS;
  help: string;
  draft: SettingsDraft;
}) {
  return (
    <SettingsField label={label} name={name} help={help} className="narrow">
      {(control) => (
        <input
          type="number"
          min={BOUNDS[name].min}
          max={BOUNDS[name].max}
          inputMode="numeric"
          required
          {...control}
          defaultValue={draft[name]}
        />
      )}
    </SettingsField>
  );
}

/** The action, then `done`. */
const andThen =
  (action: Action, done: () => void): Action =>
  async (opts) => {
    const result = await action(opts);
    done();
    return result;
  };

type Website = Awaited<ReturnType<typeof getSettings>>["website"];

/** What visitors find: the whole shop, or just the pop-up. Both choices show, with the one that's on marked. */
function WebsiteSwitch({ website: { shows, popup }, done }: { website: Website; done: () => void }) {
  const choices = [
    {
      value: "popup",
      name: "Just the pop-up",
      what: popup ? `The home page is ${popup}. The cakes are put away.` : "Publish a pop-up first.",
      ask: `Show just the pop-up? Visitors won't see the cakes, custom cakes or the box until you switch back. Nothing is deleted.`,
    },
    {
      value: "shop",
      name: "The whole shop",
      what: "Cakes, custom cakes, pop-ups and the story.",
      ask: "Bring the whole shop back? Visitors will see the cakes straight away.",
    },
  ] as const;
  return (
    <section className="panel setup-site" aria-labelledby="setup-site">
      <div className="setup-site__head">
        <h2 id="setup-site">The website shows</h2>
        <a className="tap" href="/" target="_blank" rel="noopener">
          See it
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
      <p className="hint">This changes straight away, without Save.</p>
      <div className="setup-site__choices">
        {choices.map((c) => {
          const on = shows === c.value;
          return (
            <ActionForm key={c.value} action={andThen(setWebsite, done)} hidden={{ website: c.value }}>
              <button
                type="submit"
                className="setup-site__choice"
                aria-pressed={on}
                disabled={!on && c.value === "popup" && !popup}
                data-confirm={on ? undefined : c.ask}
                onClick={(e) => {
                  if (on) e.preventDefault();
                }}
              >
                <strong>{c.name}</strong>
                <span>{c.what}</span>
              </button>
            </ActionForm>
          );
        })}
      </div>
      {shows === "popup" && !popup ? (
        <p className="setup-site__note">No pop-up is published, so visitors see the whole shop until one is.</p>
      ) : null}
    </section>
  );
}

/** What customers can pay for right now, and the taps that change it, apart from the long form. */
function OrdersSwitch({
  open,
  cakes,
  putAway,
  done,
}: {
  open: boolean;
  cakes: "soon" | "open";
  /** The website shows just the pop-up, so nobody can reach the cakes. */
  putAway: boolean;
  done: () => void;
}) {
  const soon = cakes === "soon";
  return (
    <section
      className={`panel setup-switch ${!open ? "is-paused" : soon && !putAway ? "is-soon" : "is-open"}`}
      aria-label="Taking orders"
    >
      <p className="setup-state">
        {!open ? (
          <>
            <strong>Everything is paused.</strong> Nobody can pay for cakes or pop-up slices.
          </>
        ) : putAway ? (
          <>
            <strong>Pop-up slices only.</strong> The cakes are put away while the website shows just the pop-up.
          </>
        ) : soon ? (
          <>
            <strong>Cake orders open soon.</strong> Customers can fill a box but not pay. Pop-up slices sell as normal.
          </>
        ) : (
          <>
            <strong>Taking orders.</strong> Customers can pay for cakes and pop-up slices.
          </>
        )}
      </p>
      <div className="row">
        {open && !putAway ? (
          <ActionForm action={andThen(setCakeOrders, done)} hidden={{ cakes: soon ? "open" : "soon" }}>
            <button
              type="submit"
              className="btn"
              data-confirm={soon ? "Open cake orders now? Customers can pay straight away." : undefined}
            >
              {soon ? "Open cake orders" : "Back to opening soon"}
            </button>
          </ActionForm>
        ) : null}
        <ActionForm action={andThen(setOrdersOpen, done)} hidden={{ open: open ? "0" : "1" }}>
          <button
            type="submit"
            className="btn"
            data-confirm={open ? "Pause everything? Customers can't pay for anything until you resume." : undefined}
          >
            {open ? "Pause everything" : "Resume"}
          </button>
        </ActionForm>
      </div>
      <p className="hint">
        {open
          ? "Pausing stops all new payments straight away. Orders already paid for aren't changed."
          : "Resuming lets customers pay again straight away."}
      </p>
    </section>
  );
}

/** The list of times: the times as they stand, then the empty boxes for new ones. */
type Times = { slots: SlotRow[]; blankRows: number };

/** The two arrows beside time `i`, once it is drawn. */
const arrow = (i: number, which: "up" | "down") => () =>
  document
    .getElementById(`f-slot-${i}`)
    ?.closest("li")
    ?.querySelectorAll<HTMLButtonElement>(".setup-moves button")
    .item(which === "up" ? 0 : 1) ?? null;

/**
 * The long form. Adding a box and moving a time change only this page, through the same rules the server reads the
 * form with, so a save sends exactly the times as they show.
 */
function SettingsForm({
  draft: d,
  upcoming,
  setQuiet,
}: {
  draft: SettingsDraft;
  upcoming: Record<string, number>;
  /** Silences the address's message while the page shows a change she hasn't saved. */
  setQuiet: (quiet: boolean) => void;
}) {
  const [times, setTimes] = useState<Times>({ slots: d.slots, blankRows: d.blankRows });
  // Bumped whenever the times are redrawn from data, so their boxes start again from it.
  const [drawn, setDrawn] = useState(0);
  const [unsaved, setUnsaved] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const [failure, setFailure] = useState<FormError | null>(null);
  const [focus, setFocus] = useState<{ find: () => HTMLElement | null } | null>(null);
  useEffect(() => focus?.find()?.focus(), [focus]);

  const redraw = (next: Times) => {
    setTimes({ slots: next.slots, blankRows: next.blankRows });
    setDrawn((n) => n + 1);
  };

  const submit: Action = async (opts) => {
    setFailure(null);
    const result = await saveSettings(opts);
    setUnsaved(false);
    setQuiet(!("to" in result));
    if ("to" in result) {
      // A save that leaves the settings as they were keeps this form, so its times start again from them here.
      redraw(d);
      setErrors([]);
      return result;
    }
    // The problems name times by their place among the times she sent, so the list is redrawn as she sent it.
    redraw(settingsDraftFromForm(opts.data));
    setErrors(result.errors);
    const first = result.field;
    if (first) setFocus({ find: () => document.getElementById(`f-${first}`) });
    return result;
  };

  /** "Add another time", an arrow or Remove. Nothing is saved; the leave guard hears about it like typing. */
  function change(event: MouseEvent<HTMLButtonElement>, edit: string) {
    const form = event.currentTarget.form;
    if (!form) return;
    const next = editDraft(settingsDraftFromForm(new FormData(form)), edit);
    if (!next) return;
    redraw(next);
    setErrors([]);
    setUnsaved(true);
    setQuiet(true);
    form.dispatchEvent(new Event("input", { bubbles: true }));
    const last = next.slots.length - 1;
    const [, dir, at] = /^(up|down):(\d+)$/.exec(edit) ?? [];
    if (dir === "up") {
      // Focus follows the time she moved, onto the other arrow once it reaches an end.
      const i = Number(at) - 1;
      setFocus({ find: arrow(i, i > 0 ? "up" : "down") });
    } else if (dir === "down") {
      const i = Number(at) + 1;
      setFocus({ find: arrow(i, i < last ? "down" : "up") });
    } else if (edit.startsWith("remove:")) {
      const box = Number(edit.slice("remove:".length));
      setFocus({ find: () => document.getElementById(`f-slot-${box}`) });
    } else {
      const box = next.slots.length + Math.max(1, next.blankRows) - 1;
      setFocus({ find: () => document.getElementById(`f-slot-${box}`) });
    }
  }

  const errorFor = (name: string) => errors.find((e) => e.field === name);
  const advancedError = errors.some((e) => ADVANCED.includes(e.field ?? ""));
  const last = times.slots.length - 1;

  return (
    <ErrorsContext.Provider value={errors}>
      {failure ? <FormAlert error={failure} /> : null}
      {errors.length ? <ErrorSummary errors={errors} /> : null}
      <ActionForm
        action={submit}
        className="stack"
        alert={false}
        onError={(e) => {
          if (!isSettingsError(e)) setFailure(e);
        }}
      >
        <section className="card stack">
          <h2>How much you take on</h2>
          <div className="row top">
            <NumberField
              label="Cakes a day"
              name="dailyCapacity"
              help="Change a single day in the Calendar."
              draft={d}
            />
            <NumberField label="Days' notice" name="leadDays" help="The soonest a customer can collect." draft={d} />
          </div>
        </section>
        <section className="card stack">
          <h2>When customers collect</h2>
          <fieldset className="field">
            <legend>Days</legend>
            <div className="choices">
              {WEEK.map(([n, label]) => (
                <label className="choice" key={n}>
                  <input type="checkbox" name="weekday" value={n} defaultChecked={d.pickupWeekdays.includes(n)} />{" "}
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="field" id="times">
            <legend className="with-help">
              Times{" "}
              <Help id="help-times" about="collection times">
                Customers see these as you type them. A time you remove goes when you save. Type one in its box to keep
                it.
              </Help>
            </legend>
            <ol className="setup-slots">
              {times.slots.map((s, i) => {
                const name = `slot-${i}`;
                const error = errorFor(name);
                const booked = s.id ? (upcoming[s.id] ?? 0) : 0;
                const label = s.label || `Time ${i + 1}`;
                const describedBy = [booked ? `h-${name}` : "", error ? `e-${name}` : ""].filter(Boolean).join(" ");
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a box is its place in the list, redrawn whole on a change
                  <li className="setup-slot" key={`${drawn}-${i}`}>
                    <input type="hidden" name="slotId" value={s.id} />
                    <input
                      type="text"
                      name="slotLabel"
                      id={`f-${name}`}
                      maxLength={40}
                      aria-label={`Collection time ${i + 1}`}
                      aria-describedby={describedBy || undefined}
                      aria-invalid={error ? true : undefined}
                      placeholder={s.id && !s.label ? "Removed" : ""}
                      defaultValue={s.label}
                    />
                    <span className="setup-moves">
                      <button
                        type="button"
                        className="btn small"
                        aria-label={`Move ${label} earlier`}
                        disabled={i === 0}
                        onClick={(e) => change(e, `up:${i}`)}
                      >
                        <Icon name="up" />
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        aria-label={`Move ${label} later`}
                        disabled={i === last}
                        onClick={(e) => change(e, `down:${i}`)}
                      >
                        <Icon name="down" />
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        aria-label={`Remove ${label}`}
                        disabled={!s.label}
                        onClick={(e) => change(e, `remove:${i}`)}
                      >
                        <Icon name="close" />
                      </button>
                    </span>
                    {booked ? (
                      <span className="hint" id={`h-${name}`}>
                        {count(booked, "upcoming order")} at this time.
                      </span>
                    ) : null}
                    {error ? (
                      <p className="field-error" id={`e-${name}`}>
                        {error.error}
                      </p>
                    ) : null}
                  </li>
                );
              })}
              {Array.from({ length: Math.max(1, times.blankRows) }, (_, n) => {
                const name = `slot-${times.slots.length + n}`;
                const error = errorFor(name);
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the empty boxes are alike and redrawn whole on a change
                  <li className="setup-slot" key={`${drawn}-new-${n}`}>
                    <input type="hidden" name="slotId" value="" />
                    <input
                      type="text"
                      name="slotLabel"
                      id={`f-${name}`}
                      maxLength={40}
                      aria-label="New collection time"
                      placeholder="e.g. 6–8pm"
                      defaultValue=""
                      aria-invalid={error ? true : undefined}
                      aria-describedby={error ? `e-${name}` : undefined}
                    />
                    {error ? (
                      <p className="field-error" id={`e-${name}`}>
                        {error.error}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ol>
            <button type="button" className="btn small setup-add" onClick={(e) => change(e, "add")}>
              Add another time
            </button>
          </fieldset>
        </section>
        <section className="card stack">
          <h2>Where customers collect</h2>
          <SettingsField label="Area shown before paying" name="pickupArea">
            {(control) => <input type="text" maxLength={80} required {...control} defaultValue={d.pickupArea} />}
          </SettingsField>
          <SettingsField label="Full address sent after paying" name="pickupAddress">
            {(control) => <textarea rows={3} maxLength={300} {...control} defaultValue={d.pickupAddress} />}
          </SettingsField>
        </section>
        <section className="card stack">
          <h2>Receipts</h2>
          <SettingsField
            label="Your business details"
            name="receiptDetails"
            help="At the top of every receipt: the registered name, the SSM number and the address. Empty shows only Baked in Chelsea."
          >
            {(control) => <textarea rows={3} maxLength={300} {...control} defaultValue={d.receiptDetails} />}
          </SettingsField>
        </section>
        <section className="card stack">
          <h2>Chocolate plaque</h2>
          <SettingsField label="Price" name="plaquePrice" className="narrow" help="Use 0 to make it free.">
            {(control) => <MoneyInput control={control} defaultValue={d.plaquePrice} />}
          </SettingsField>
        </section>
        <details className="card fold" open={advancedError || undefined}>
          <summary>Advanced</summary>
          <div className="stack">
            <NumberField
              label="Booking window, in days"
              name="windowDays"
              help="How far ahead customers can book."
              draft={d}
            />
            <NumberField
              label="Checkout hold, in minutes"
              name="holdMinutes"
              help="How long an unpaid checkout keeps its cakes counted against the day."
              draft={d}
            />
            <NumberField
              label="Quote lasts, in days"
              name="quoteDays"
              help="How long a custom-cake quote stays payable."
              draft={d}
            />
          </div>
        </details>
        <div className="save-bar">
          <p className="save-line">{unsaved ? "Not saved yet." : ""}</p>
          {/* The server checks every field and lists every problem at once, so the browser doesn't stop at one. */}
          <button type="submit" className="btn primary" formNoValidate>
            Save settings
          </button>
        </div>
      </ActionForm>
    </ErrorsContext.Provider>
  );
}

function Settings() {
  const v = Route.useLoaderData();
  const [quiet, setQuiet] = useState(false);
  return (
    <Page flash={quiet ? null : undefined}>
      <header className="page-head">
        <h1>Settings</h1>
      </header>
      <WebsiteSwitch website={v.website} done={() => setQuiet(false)} />
      <OrdersSwitch
        open={v.ordersOpen}
        cakes={v.cakeOrders}
        putAway={v.website.shows === "popup" && v.website.popup !== null}
        done={() => setQuiet(false)}
      />
      {v.notices.map((n) => (
        <p className="notice" key={n}>
          {n}
        </p>
      ))}
      {/* Drawn afresh from what was saved, so new times carry the codes the save gave them. */}
      <SettingsForm key={JSON.stringify(v.draft)} draft={v.draft} upcoming={v.upcoming} setQuiet={setQuiet} />
      <SignOut all className="after" button="btn small" />
    </Page>
  );
}
