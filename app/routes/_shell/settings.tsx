import { createFileRoute } from "@tanstack/react-router";
import { createContext, type MouseEvent, type ReactNode, useContext, useEffect, useState } from "react";
import type { FormError } from "../../../worker/admin/app.js";
import type { SettingsError } from "../../../worker/admin/settings.js";
import {
  editDraft,
  type SettingsDraft,
  type SlotRow,
  settingsDraftFromForm,
  settingsVersion,
  WEEK,
} from "../../../worker/admin/shared/settings.js";
import { count } from "../../../worker/admin/shared/ui.js";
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
      name: "Pop-up only",
      icon: "popups",
      what: popup ?? "No published pop-up",
      ask: "Switch the website to pop-up only? Cakes, custom cake requests and the cart are hidden until you switch back. No data is deleted.",
    },
    {
      value: "shop",
      name: "Full shop",
      icon: "menu",
      what: "Cakes and pop-ups",
      ask: "Switch the website to the full shop? Cakes become visible immediately.",
    },
  ] as const;
  return (
    <section className="panel setup-site" aria-labelledby="setup-site">
      <div className="setup-site__head">
        <h2 id="setup-site">Website mode</h2>
        <a className="tap" href="/" target="_blank" rel="noopener">
          View website<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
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
                <Icon name={c.icon} />
                <strong>{c.name}</strong>
                <span>{c.what}</span>
              </button>
            </ActionForm>
          );
        })}
      </div>
      {shows === "popup" && !popup ? (
        <p className="setup-site__note">No published pop-up. Visitors see the full shop until one is published.</p>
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
      aria-label="Order status"
    >
      <p className="setup-state">
        {!open ? (
          <>
            <strong>All orders paused.</strong> Checkout is disabled.
          </>
        ) : putAway ? (
          <>
            <strong>Accepting pop-up orders only.</strong> Cakes are hidden.
          </>
        ) : soon ? (
          <>
            <strong>Cake orders: coming soon.</strong> Customers can browse but not order. Pop-up orders are open.
          </>
        ) : (
          <>
            <strong>Accepting orders</strong> for cakes and pop-ups.
          </>
        )}
      </p>
      <div className="row">
        {open && !putAway ? (
          <ActionForm action={andThen(setCakeOrders, done)} hidden={{ cakes: soon ? "open" : "soon" }}>
            <button
              type="submit"
              className="btn"
              data-confirm={soon ? "Open cake orders? Customers can order and pay immediately." : undefined}
            >
              {soon ? "Open cake orders" : "Set to coming soon"}
            </button>
          </ActionForm>
        ) : null}
        <ActionForm action={andThen(setOrdersOpen, done)} hidden={{ open: open ? "0" : "1" }}>
          <button
            type="submit"
            className="btn"
            data-confirm={
              open
                ? "Pause all orders? Checkout is disabled until you resume. Existing orders aren't affected."
                : undefined
            }
          >
            {open ? "Pause all orders" : "Resume orders"}
          </button>
        </ActionForm>
      </div>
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
    setQuiet(!("to" in result));
    if ("to" in result) {
      setUnsaved(false);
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
        hidden={{ base: settingsVersion(d) }}
        className="stack"
        alert={false}
        onEdit={() => setUnsaved(true)}
        onError={(e) => {
          if (!isSettingsError(e) || !e.errors.length) setFailure(e);
        }}
      >
        <section className="card stack">
          <h2>Capacity</h2>
          <div className="row top">
            <NumberField
              label="Daily capacity (cakes)"
              name="dailyCapacity"
              help="Override individual days in the Calendar."
              draft={d}
            />
            <NumberField
              label="Minimum notice (days)"
              name="leadDays"
              help="Days between ordering and the earliest collection date."
              draft={d}
            />
          </div>
        </section>
        <section className="card stack">
          <h2>Collection schedule</h2>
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
              Time slots{" "}
              <Help id="help-times" about="time slots">
                Labels appear to customers exactly as entered. Removed time slots are deleted when you save. Re-enter a
                label to keep the slot.
              </Help>
            </legend>
            <ol className="setup-slots">
              {times.slots.map((s, i) => {
                const name = `slot-${i}`;
                const error = errorFor(name);
                const booked = s.id ? (upcoming[s.id] ?? 0) : 0;
                const label = s.label || `time slot ${i + 1}`;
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
                      aria-label={`Time slot ${i + 1}`}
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
                      <span className="pill" id={`h-${name}`}>
                        {count(booked, "order")}
                        <span className="sr-only"> upcoming in this time slot</span>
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
                      aria-label="New time slot"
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
              Add time slot
            </button>
          </fieldset>
        </section>
        <section className="card stack">
          <h2>Collection address</h2>
          <SettingsField label="Area (shown before payment)" name="pickupArea">
            {(control) => <input type="text" maxLength={80} required {...control} defaultValue={d.pickupArea} />}
          </SettingsField>
          <SettingsField label="Full address (sent after payment)" name="pickupAddress">
            {(control) => <textarea rows={3} maxLength={300} {...control} defaultValue={d.pickupAddress} />}
          </SettingsField>
        </section>
        <section className="card stack">
          <h2>Receipts</h2>
          <SettingsField
            label="Business details"
            name="receiptDetails"
            help="Shown at the top of receipts: registered name, SSM number and address. If blank, receipts show only Baked in Chelsea."
          >
            {(control) => <textarea rows={3} maxLength={300} {...control} defaultValue={d.receiptDetails} />}
          </SettingsField>
        </section>
        <section className="card stack">
          <h2>Chocolate plaque</h2>
          <SettingsField label="Price" name="plaquePrice" className="narrow" help="Enter 0 for free.">
            {(control) => <MoneyInput control={control} defaultValue={d.plaquePrice} />}
          </SettingsField>
        </section>
        <details className="card fold" open={advancedError || undefined}>
          <summary>Advanced</summary>
          <div className="stack">
            <NumberField
              label="Booking window (days)"
              name="windowDays"
              help="How far in advance customers can book."
              draft={d}
            />
            <NumberField
              label="Checkout hold (minutes)"
              name="holdMinutes"
              help="How long an unpaid checkout reserves capacity."
              draft={d}
            />
            <NumberField
              label="Quote validity (days)"
              name="quoteDays"
              help="Quotes expire after this period or on the collection date, whichever is earlier."
              draft={d}
            />
          </div>
        </details>
        <div className="save-bar">
          <p className="save-line">{unsaved ? "Unsaved changes" : ""}</p>
          {/* The server checks every field and lists every problem at once, so the browser doesn't stop at one. */}
          <button type="submit" className="btn primary" formNoValidate>
            Save changes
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
      <SettingsForm key={settingsVersion(v.draft)} draft={v.draft} upcoming={v.upcoming} setQuiet={setQuiet} />
      <SignOut all className="after" button="btn small" />
    </Page>
  );
}
