// The pop-up screens' shared pieces: phase and pass pills, and the editor with its live summaries, folding rows, cover
// picker, preview, saving as she types and unsaved-changes guard. The editor's logic without React is in
// app/lib/popup-form.js.

import { useBlocker, useRouter } from "@tanstack/react-router";
import {
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { FormError } from "../../worker/admin/app.js";
import { photoLabel } from "../../worker/admin/ui.js";
import type { Status } from "../../worker/domain/order.js";
import { ICONS, type Icon, mytParts, type Phase, type Usage } from "../../worker/domain/popup.js";
import { forget, keep, readKept } from "../lib/kept.js";
import {
  beforePublishing,
  type FlavourRow,
  foldRows,
  isEmptyRow,
  keptDraft,
  movesTheDay,
  type NoteRow,
  type PartnerRow,
  type PopupDraft,
  revealRow,
  type Scalar,
  sameDraft,
  summarise,
  valuesOfDraft,
  withRows,
} from "../lib/popup-form.js";
import { autosavePopup } from "../server/popups";
import { SaveLine, useAutosave } from "./autosave";
import { type Action, ActionForm, type ControlProps } from "./forms";
import { WithPreview } from "./preview";

// ---- Pills ----

const PHASES: Record<Phase, { label: string; tone: string }> = {
  draft: { label: "Draft", tone: "wait" },
  upcoming: { label: "Published, pre-orders not open", tone: "go" },
  early: { label: "Early access ordering", tone: "go" },
  open: { label: "Pre-orders open", tone: "go" },
  sold_out: { label: "Sold out", tone: "ready" },
  closed: { label: "Pre-orders closed", tone: "ready" },
  live: { label: "On now", tone: "warm" },
  done: { label: "Done", tone: "done" },
  cancelled: { label: "Cancelled", tone: "off" },
};

export function PhasePill({ phase }: { phase: Phase }) {
  return <span className={`pill ${PHASES[phase].tone}`}>{PHASES[phase].label}</span>;
}

/** Where a pass stands. Two hand-overs means two phones handed it over offline. */
export function PassStatus({ pass }: { pass: { status: Status; handovers: number } }) {
  if (pass.status === "collected")
    return pass.handovers > 1 ? (
      <span className="pill off">Handed over twice</span>
    ) : (
      <span className="pill done">Collected</span>
    );
  if (pass.status === "paid") return <span className="pill go">Paid</span>;
  if (pass.status === "pending_payment") return <span className="pill wait">Paying</span>;
  return <span className="pill off">Cancelled</span>;
}

/** A wide table that scrolls sideways on a phone, and takes focus so it can scroll by keyboard. */
export function TableScroll({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: the scrolling box admin.css styles; a region so it can be reached.
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so it takes focus to scroll by keyboard.
    <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
      {children}
    </div>
  );
}

// ---- Unsaved changes ----

const LEAVE = "You have changes that aren't saved. Leave without saving them?";
const GO_ON = "Your changes to the details aren't saved. Go on without them?";

/**
 * Keeps typing in the editor from being lost. Leaving the page asks first. Another form on the page (Publish, a pass's
 * Cancel) asks before it is sent; if she goes on and the action goes through, the editor starts again from what is
 * saved once the page has fresh data. The editor's own save leaves without asking.
 *
 * Her "go on" only lets go of the typing once the form is really sent: an app form asks its own question after this
 * one, so its action is wrapped with `sent`, and a refusal hands the typing back with `stayed`.
 *
 * A draft saves as she types, so there is usually nothing to ask: the editor puts its save in `flush`, and leaving or
 * pressing another button saves first. Only typing that can't be saved yet is asked about.
 * @param loaded  The page's loader data: a new value means an action went through.
 * @param onSubmit  Called as any form on the page is sent.
 */
export function useEditorGuard(loaded: unknown, onSubmit?: () => void) {
  const dirty = useRef(false);
  const sending = useRef(false);
  /** She said to go on without her changes, and the form she pressed hasn't gone yet. */
  const asked = useRef(false);
  /** Her changes are let go: the editor starts again with the next data. */
  const discard = useRef(false);
  /** A draft's save, run before leaving; null for an editor that saves only when she says. */
  const flush = useRef<(() => Promise<boolean>) | null>(null);
  /** Set by the editor: forgets the typing kept on this device, once she has said to let it go. */
  const letGo = useRef<(() => void) | null>(null);
  const submitted = useRef(onSubmit);
  submitted.current = onSubmit;
  const [unsaved, setUnsaved] = useState(false);
  const [generation, setGeneration] = useState(0);

  useBlocker({
    shouldBlockFn: async () => {
      if (!dirty.current || sending.current) return false;
      if (await flush.current?.()) return false;
      if (!window.confirm(LEAVE)) return true;
      letGo.current?.();
      return false;
    },
    enableBeforeUnload: () => dirty.current && !sending.current,
    disabled: !unsaved,
  });

  const settle = useCallback((value: boolean) => {
    dirty.current = value;
    setUnsaved(value);
  }, []);

  /** The form she said to go on with is on its way. */
  const going = useCallback(() => {
    if (!asked.current) return;
    asked.current = false;
    discard.current = true;
    settle(false);
  }, [settle]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each new value of the page's data.
  useEffect(() => {
    if (sending.current) {
      sending.current = false;
      settle(false);
    }
    if (discard.current) {
      discard.current = false;
      letGo.current?.();
      setGeneration((g) => g + 1);
    }
  }, [loaded]);

  // Capture on the document runs before the app's own submit handler, so a "no" stops the form being sent at all.
  // A form the app doesn't handle (signing out) goes as soon as she says yes.
  useEffect(() => {
    const ask = (event: SubmitEvent) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      asked.current = false;
      if (!form.classList.contains("popup-editor") && dirty.current && !flush.current) {
        if (!window.confirm(GO_ON)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        asked.current = true;
      }
      submitted.current?.();
    };
    const native = (event: SubmitEvent) => {
      if (event.defaultPrevented) return;
      if (asked.current) letGo.current?.();
      going();
    };
    document.addEventListener("submit", ask, true);
    window.addEventListener("submit", native);
    return () => {
      document.removeEventListener("submit", ask, true);
      window.removeEventListener("submit", native);
    };
  }, [going]);

  const typed = useCallback(() => {
    if (!dirty.current) settle(true);
  }, [settle]);
  /** The editor's own save is on its way: leaving with it doesn't ask. */
  const saving = useCallback(() => {
    sending.current = true;
  }, []);
  /** The editor's save was refused: still unsaved. */
  const refused = useCallback(() => {
    sending.current = false;
  }, []);
  /** Another form's action was refused or didn't go through: her changes are still there, and still unsaved. */
  const stayed = useCallback(() => {
    if (!discard.current) return;
    discard.current = false;
    settle(true);
  }, [settle]);
  /** The editor is back to what it started with. */
  const clean = useCallback(() => settle(false), [settle]);
  /** An action that lets go of her changes once it is really sent. */
  const sent = useCallback(
    (action: Action): Action =>
      async (opts) => {
        if (dirty.current && flush.current && !(await flush.current())) {
          if (!window.confirm(GO_ON))
            return { error: "Your changes to the details aren't saved yet. Check them below." };
          asked.current = true;
        }
        going();
        const result = await action(opts);
        // It may have led to another page, such as the list once a draft is deleted.
        if ("to" in result && discard.current) letGo.current?.();
        return result;
      },
    [going],
  );
  /** `generation` changes when the editor should start again from the saved pop-up. */
  return { generation, typed, saving, refused, stayed, clean, sent, going, flush, letGo };
}

// ---- The editor ----

/** Icon names as Marina reads them. */
const ICON_LABELS: Record<Icon, string> = {
  slice: "Slice",
  calendar: "Calendar",
  clock: "Clock",
  pin: "Pin",
  coffee: "Coffee",
  gelato: "Gelato",
};

const WINDOW_CHOICES = [
  ["0", "None, any time"],
  ["15", "Every 15 minutes"],
  ["20", "Every 20 minutes"],
] as const;

const keptAt = (id: string | undefined) => `popup-editor:${id ?? "new"}`;

type Errors = Record<string, string>;
/** Fields whose complaint goes by another name. */
const ABOUT: Partial<Record<Scalar, string>> = {
  date: "start",
  opensDate: "opens",
  opensTime: "opens",
  cutoffDate: "cutoff",
  cutoffTime: "cutoff",
};
type Group = "flavours" | "notes" | "partners";
type Shown = Record<Group, { shown: boolean[]; full: boolean }>;

/** A refused save's complaints, field by field: the editor's whole list, or the one field another form named. */
function errorsOf(e: FormError): Errors {
  if ("errors" in e && typeof e.errors === "object" && e.errors !== null) {
    return Object.fromEntries(
      Object.entries(e.errors).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  }
  return e.field ? { [e.field]: e.error } : {};
}

const folded = (d: PopupDraft): Shown => ({
  flavours: { shown: foldRows(d.flavours), full: false },
  notes: { shown: foldRows(d.notes), full: false },
  partners: { shown: foldRows(d.partners), full: false },
});

/** The attributes that tie a control to its hint and its error. */
function controlOf(name: string, errors: Errors, hint: boolean): ControlProps {
  const describedBy = [hint ? `h-${name}` : "", errors[name] ? `e-${name}` : ""].filter(Boolean).join(" ");
  return {
    id: `f-${name}`,
    name,
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
    ...(errors[name] ? { "aria-invalid": true } : {}),
  };
}

function ErrorText({ name, errors }: { name: string; errors: Errors }) {
  return errors[name] ? (
    <p className="field-error" id={`e-${name}`}>
      {errors[name]}
    </p>
  ) : null;
}

/** A labelled field with its hint and its own complaint, which may be one of several. */
function EditorField({
  label,
  name,
  hint,
  className = "",
  errors,
  children,
}: {
  label: string;
  name: string;
  hint?: string;
  className?: string;
  errors: Errors;
  children: (control: ControlProps) => ReactNode;
}) {
  return (
    <div className={`field ${className}`.trim()}>
      <label htmlFor={`f-${name}`}>{label}</label>
      {hint ? (
        <p className="hint" id={`h-${name}`}>
          {hint}
        </p>
      ) : null}
      {children(controlOf(name, errors, Boolean(hint)))}
      <ErrorText name={name} errors={errors} />
    </div>
  );
}

/** A line worked out from what is typed, hidden while empty. `status` makes it a live region, there from the start. */
function Live({
  out,
  text,
  className = "",
  status = className === "popup-live--warn",
}: {
  out: string;
  text: string | null;
  className?: string;
  status?: boolean;
}) {
  return (
    <p className={`popup-live ${className}`} data-out={out} role={status ? "status" : undefined} hidden={!text}>
      {text ?? ""}
    </p>
  );
}

function IconSelect({
  name,
  value,
  label,
  onChange,
}: {
  name: string;
  value: string;
  label: string;
  onChange: (value: string) => void;
}) {
  return (
    <select name={name} aria-label={label} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
      {ICONS.map((i) => (
        <option key={i} value={i}>
          {ICON_LABELS[i]}
        </option>
      ))}
    </select>
  );
}

/** Repeating rows: the empty ones but one wait behind Add. */
function Rows({
  state,
  add,
  onAdd,
  children,
}: {
  state: { shown: boolean[]; full: boolean };
  add: string;
  onAdd: (group: HTMLDivElement | null) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="popup-rows" data-rows ref={ref}>
      {children}
      <button
        type="button"
        className="btn quiet popup-add"
        data-add
        hidden={!state.shown.includes(false)}
        onClick={() => onAdd(ref.current)}
      >
        {add}
      </button>
      <p className="hint" data-full hidden={!state.full}>
        That's as many as there's room for.
      </p>
    </div>
  );
}

function Thumb({ stem }: { stem: string }) {
  return stem ? (
    <img src={`/assets/img/${stem}_s.webp`} alt="" width="48" height="60" decoding="async" />
  ) : (
    <span>No photo</span>
  );
}

/** The pop-up an editor works on, as stored. */
export type Stored = { id: string; updatedAt: string; startsAt: string; cutoffAt: string | null };

export type EditorProps = {
  /** Creates a new pop-up, publishes a draft, or saves a published one. */
  action: Action;
  draft: PopupDraft;
  covers: string[];
  flavourNames: string[];
  onMenu: string[];
  /** The pop-up as stored; null for a new one. */
  saved: (Stored & { published: boolean; publishedAt: string | null; title: string }) | null;
  /** What passes and the table hold, for what the preview shows left. */
  usage?: Usage;
  /** People with a paid pass, who are emailed when the time or place changes. */
  holders?: number;
  /** The loader's clock, so the first summaries are the same on the server and in the browser. */
  now: string;
  /** A complaint from another form about one of the editor's fields. */
  outside?: FormError;
  /** From useEditorGuard. */
  guard: ReturnType<typeof useEditorGuard>;
  /** Called with a refused save, after the editor shows it. */
  onError?: () => void;
  /** Called as a draft is stored, with its new version and title. */
  onStored?: (updatedAt: string, title: string) => void;
  /** Called when typing from before is put back, so it can be shown. */
  onRestored?: () => void;
};

/** What a save is over: the version she edited, its times as the editor knows them, and which open editor this is. */
function setBase(form: FormData, stored: Stored, editor: string) {
  form.set("base", stored.updatedAt);
  form.set("wasStartsAt", stored.startsAt);
  form.set("wasCutoffAt", stored.cutoffAt ?? "");
  form.set("editor", editor);
}

/** A draft pop-up's editor as the server takes it. */
function formOf(d: PopupDraft, stored: Stored, editor: string): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(d)) if (typeof value === "string") form.set(key, value);
  form.set("id", stored.id);
  setBase(form, stored, editor);
  for (const f of d.flavours) {
    form.append("flavourSlug", f.slug);
    form.append("flavourName", f.name);
    form.append("flavourStock", f.stock);
  }
  for (const n of d.notes) {
    form.append("noteIcon", n.icon);
    form.append("noteText", n.text);
  }
  for (const p of d.partners) {
    form.append("partnerIcon", p.icon);
    form.append("partnerLabel", p.label);
    form.append("partnerHandle", p.handle);
    form.append("partnerUrl", p.url);
  }
  return form;
}

/**
 * The pop-up editor, with its page's preview beside it. What she types is the editor's state; the summaries under each
 * section follow it, the empty repeating rows fold away behind Add, the cover thumbnail follows her pick, and "Passes
 * per window" shows only with windows.
 *
 * A draft saves as she types and its button publishes it. A published pop-up is on the website and its pass holders
 * hear about changes, so that saves only when she says. Either way, and for a new one, typing not stored yet is kept
 * on this device.
 */
export function PopupEditor(props: EditorProps) {
  const { saved } = props;
  const isNew = !saved;
  const published = saved?.published ?? false;
  const isDraft = Boolean(saved) && !published;
  const [d, setD] = useState(() => withRows(props.draft));
  const [shown, setShown] = useState<Shown>(() => folded(withRows(props.draft)));
  const [clock, setClock] = useState(() => new Date(props.now));
  const [own, setOwn] = useState<Errors>({});
  /** Typing from before was put back; "behind" when the pop-up has been saved somewhere else since. */
  const [restored, setRestored] = useState<false | "current" | "behind">(false);
  const [coverOpen, setCoverOpen] = useState(false);
  /** The version her typing is over: the loader's, then each one an autosave stores. */
  const [stored, setStored] = useState<Stored | null>(saved);
  const coverSummary = useRef<HTMLElement>(null);
  const errors: Errors = { ...(props.outside ? errorsOf(props.outside) : {}), ...own };
  const { typed, clean, flush, letGo } = props.guard;
  const router = useRouter();
  const latest = useRef({ d, stored });
  latest.current = { d, stored };
  const key = keptAt(saved?.id);
  const editor = useRef(crypto.randomUUID());

  // Pages kept from before the last save would show the draft as it was.
  const forgetPages = useCallback(
    () => router.clearCache({ filter: (m) => m.routeId.startsWith("/_shell/popups") }),
    [router],
  );
  const auto = useAutosave(
    isDraft,
    async () => {
      const { d, stored } = latest.current;
      if (!stored) throw new Error("Only a draft that exists saves as she types.");
      return autosavePopup({ data: formOf(d, stored, editor.current) });
    },
    (now: { updatedAt: string; title: string; startsAt: string; cutoffAt: string | null }) => {
      const before = latest.current.stored;
      if (!before) return;
      const next = { ...before, updatedAt: now.updatedAt, startsAt: now.startsAt, cutoffAt: now.cutoffAt };
      latest.current.stored = next;
      setStored(next);
      // The server moves a default cut-off with the date. The boxes follow, unless she has typed in them since.
      const was = before.cutoffAt ? mytParts(before.cutoffAt) : null;
      const is = now.cutoffAt ? mytParts(now.cutoffAt) : { date: "", time: "" };
      // Into `latest` at once, since Publish may be waiting for this save to send what the boxes say.
      const { d } = latest.current;
      if (was && d.cutoffDate === was.date && d.cutoffTime === was.time && now.cutoffAt !== before.cutoffAt) {
        latest.current.d = { ...d, cutoffDate: is.date, cutoffTime: is.time };
        setD(latest.current.d);
      }
      forgetPages();
      props.onStored?.(now.updatedAt, now.title);
    },
  );
  const { state, touch, settle, resume } = auto;

  // Stored, with nothing typed since: nothing to keep, and nothing to ask about when she leaves.
  useEffect(() => {
    if (state.is !== "saved") return;
    forget(key);
    setRestored(false);
    clean();
  }, [state, key, clean]);

  useEffect(() => {
    if (!isDraft) return;
    flush.current = auto.flush;
    return () => {
      flush.current = null;
      forgetPages();
    };
  }, [isDraft, flush, auto.flush, forgetPages]);

  useEffect(() => {
    letGo.current = () => forget(key);
    return () => {
      letGo.current = null;
    };
  }, [letGo, key]);

  // Typing from before that never got stored is put back once the page is in the browser. A draft stores it straight
  // away, unless the pop-up has been saved since: then it waits for her to look.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for the pop-up the editor opened with.
  useEffect(() => {
    const kept = readKept(key, keptDraft);
    if (!kept) return;
    const rows = withRows(kept.draft);
    if (sameDraft(rows, d)) return forget(key);
    setD(rows);
    setShown(folded(rows));
    latest.current.d = rows;
    const current = isNew || kept.base === saved?.updatedAt;
    setRestored(current ? "current" : "behind");
    if (isNew) return;
    props.onRestored?.();
    typed();
    if (current) touch();
  }, []);

  const sum = summarise(
    valuesOfDraft(d, {
      isNew,
      published,
      saved: stored && { startsAt: stored.startsAt, cutoffAt: stored.cutoffAt },
    }),
    clock,
  );

  function change(next: PopupDraft) {
    latest.current.d = next;
    setD(next);
    setClock(new Date());
    keep(key, stored?.updatedAt ?? "", next);
    // A new pop-up is kept on this device until it's created, so there's nothing to lose by leaving.
    if (!isNew) typed();
    touch();
  }
  function startAgain() {
    forget(key);
    const fresh = withRows(props.draft);
    setD(fresh);
    setShown(folded(fresh));
    setRestored(false);
    setOwn({});
    clean();
  }
  /** A tap on a cake from the menu fills the first empty row, and puts her in its slices. */
  function addFromMenu(name: string) {
    const i = d.flavours.findIndex((f) => isEmptyRow(f));
    const rows = i === -1 ? [...d.flavours, { slug: "", name, stock: "" }] : d.flavours;
    const at = i === -1 ? rows.length - 1 : i;
    const next = withRows({ ...d, flavours: rows.map((f, j) => (j === at ? { ...f, name } : f)) });
    flushSync(() => {
      change(next);
      setShown((s) => ({
        ...s,
        flavours: { shown: next.flavours.map((_, j) => j <= at || (s.flavours.shown[j] ?? false)), full: false },
      }));
    });
    document.getElementById(`f-flavour-${at}-stock`)?.focus();
  }
  /** A complaint goes as soon as she changes what it is about. */
  const answered = (about: string) => setOwn(({ [about]: _, ...rest }) => rest);
  const set = (field: Scalar) => (value: string) => {
    answered(ABOUT[field] ?? field);
    change({ ...d, [field]: value });
  };
  function setRow(group: Group, i: number, patch: Partial<FlavourRow & NoteRow & PartnerRow>) {
    answered(group === "flavours" ? `flavour-${i}` : group);
    const at = <T,>(rows: T[]) => rows.map((row, j) => (j === i ? { ...row, ...patch } : row));
    if (group === "flavours") change({ ...d, flavours: at(d.flavours) });
    if (group === "notes") change({ ...d, notes: at(d.notes) });
    if (group === "partners") change({ ...d, partners: at(d.partners) });
  }
  function add(group: Group, el: HTMLDivElement | null) {
    const next = shown[group].shown.indexOf(false);
    flushSync(() => setShown({ ...shown, [group]: revealRow(shown[group].shown) }));
    const row = el?.querySelectorAll(":scope > [data-row]")[next];
    const input = row?.querySelector('input:not([type="hidden"])');
    if (input instanceof HTMLElement) input.focus();
  }
  function pickCover(stem: string, input: HTMLInputElement) {
    change({ ...d, cover: stem });
    // A tap picks and folds the photos away. Arrow keys step through them, so the keyboard keeps them open.
    if (!input.matches(":focus-visible")) {
      setCoverOpen(false);
      coverSummary.current?.focus();
    }
  }

  const text = (key: Scalar, label: string, extra: InputHTMLAttributes<HTMLInputElement>, hint?: string) => (
    <EditorField label={label} name={key} hint={hint} errors={errors}>
      {(c) => <input type="text" {...c} {...extra} value={d[key]} onChange={(e) => set(key)(e.currentTarget.value)} />}
    </EditorField>
  );
  const number = (key: Scalar, label: string, min: number, max: number, disabled = false) => (
    <EditorField label={label} name={key} errors={errors}>
      {(c) => (
        <input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          required
          disabled={disabled}
          {...c}
          value={d[key]}
          onChange={(e) => set(key)(e.currentTarget.value)}
        />
      )}
    </EditorField>
  );
  const moment = (key: "opens" | "cutoff", label: string, hint: string) => {
    const date = key === "opens" ? "opensDate" : "cutoffDate";
    const time = key === "opens" ? "opensTime" : "cutoffTime";
    return (
      <div className="field">
        <label htmlFor={`f-${key}`}>{label}</label>
        <p className="hint" id={`h-${key}`}>
          {hint}
        </p>
        <span className="popup-datetime">
          <input
            type="date"
            id={`f-${key}`}
            name={date}
            value={d[date]}
            onChange={(e) => set(date)(e.currentTarget.value)}
            aria-describedby={`h-${key}${errors[key] ? ` e-${key}` : ""}`}
            aria-invalid={errors[key] ? true : undefined}
          />
          <input
            type="time"
            name={time}
            value={d[time]}
            onChange={(e) => set(time)(e.currentTarget.value)}
            aria-label={`${label} time`}
          />
        </span>
        <ErrorText name={key} errors={errors} />
      </div>
    );
  };
  const invalid = (key: string) =>
    errors[key] ? { "aria-describedby": `e-${key}`, "aria-invalid": true as const } : {};
  const noWindows = d.windowMinutes === "0";

  const listed = new Set(d.flavours.map((f) => f.name.trim().toLowerCase()));
  const toAdd = props.onMenu.filter((name) => !listed.has(name.toLowerCase()));
  const todo = isDraft ? beforePublishing(d, sum) : [];
  const blocked = todo.find((t) => t.must);
  const tells = published && props.holders && saved ? movesTheDay(props.draft, d) : false;

  const send: Action = async (opts) => {
    props.guard.saving();
    await settle();
    // The save that just landed may have moved the cut-off, so a draft sends the boxes as they are now.
    const { d, stored } = latest.current;
    const data = isDraft && stored ? formOf(d, stored, editor.current) : opts.data;
    if (stored) setBase(data, stored, editor.current);
    let went = false;
    try {
      const result = await props.action({ data });
      went = "to" in result;
      if (went) forget(key);
      return result;
    } finally {
      if (!went) resume();
    }
  };
  /** Enter in a box is a habit, not a decision to publish. */
  function onKeyDown(event: KeyboardEvent) {
    if (isDraft && event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      void auto.flush();
    }
  }

  const form = (open: ReactNode) => (
    <ActionForm
      action={send}
      hidden={saved ? { id: saved.id } : undefined}
      className="stack popup-editor"
      noValidate
      onKeyDown={onKeyDown}
      onError={(e) => {
        setOwn(errorsOf(e));
        props.guard.refused();
        props.onError?.();
      }}
    >
      {restored ? (
        <p className="notice popup-kept" role="status">
          {restored === "behind"
            ? "This is what you typed before, kept on this device. The pop-up has been saved somewhere else since, so check it first."
            : "This is what you typed before, kept on this device."}{" "}
          {isDraft && restored === "behind" ? (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setRestored("current");
                touch();
              }}
            >
              Use this
            </button>
          ) : null}{" "}
          <button type="button" className="btn quiet small" onClick={startAgain}>
            {isNew ? "Start again" : "Go back to what's saved"}
          </button>
        </p>
      ) : null}
      <fieldset className="card stack">
        <legend className="popup-legend">Name and place</legend>
        {text("title", "Title", { required: true, maxLength: 80, placeholder: "Pop-up No. 2" })}
        {text("venue", "Venue", { required: true, maxLength: 120, placeholder: "Paolo Paolo @ The Five" })}
        {text("area", "Area", { required: true, maxLength: 120, placeholder: "Bangsar, Kuala Lumpur" })}
        <details className="popup-more" open={Boolean(errors.id || errors.mapsQuery) || undefined}>
          <summary>{isNew ? "Web address and map search" : "Map search"}</summary>
          <div className="stack">
            {isNew ? (
              <>
                {text(
                  "id",
                  "Web address",
                  {
                    pattern: "[a-z0-9][a-z0-9-]{1,39}",
                    autoCapitalize: "off",
                    spellCheck: false,
                    placeholder: "made from the title",
                  },
                  "It can't change later. Leave it empty to make one from the title.",
                )}
                <Live out="address" text={sum.address} className="popup-live--note" />
              </>
            ) : null}
            {text(
              "mapsQuery",
              "What to search on Google Maps",
              { maxLength: 200 },
              "Leave it empty to search for the venue and area.",
            )}
          </div>
        </details>
      </fieldset>

      <fieldset className="card stack">
        <legend className="popup-legend">Date and time</legend>
        <div className="popup-when">
          <EditorField label="Date" name="date" className="popup-when__date" errors={errors}>
            {(c) => (
              <input type="date" required {...c} value={d.date} onChange={(e) => set("date")(e.currentTarget.value)} />
            )}
          </EditorField>
          <EditorField label="Starts" name="start" errors={errors}>
            {(c) => (
              <input
                type="time"
                required
                {...c}
                value={d.start}
                onChange={(e) => set("start")(e.currentTarget.value)}
              />
            )}
          </EditorField>
          <EditorField label="Ends" name="end" errors={errors}>
            {(c) => (
              <input type="time" required {...c} value={d.end} onChange={(e) => set("end")(e.currentTarget.value)} />
            )}
          </EditorField>
        </div>
        <Live out="when" text={sum.when} />
        <Live out="passed" text={sum.passed} className="popup-live--warn" />
        <Live out="overnight" text={sum.overnight} className="popup-live--note" />
        <p className="hint">Malaysia time. An end time earlier than the start means it ends after midnight.</p>
      </fieldset>

      <fieldset className="card stack">
        <legend className="popup-legend">
          On its page <span className="muted">(optional)</span>
        </legend>
        <details
          className="cover-pick"
          id="f-cover"
          open={coverOpen || Boolean(errors.cover)}
          onToggle={(e) => setCoverOpen(e.currentTarget.open)}
        >
          <summary ref={coverSummary}>
            <span className="cover-pick__now" data-out="cover">
              <Thumb stem={d.cover} />
            </span>
            <span className="cover-pick__text">
              <strong>Cover photo</strong>
              <span className="muted">{d.cover ? photoLabel(d.cover) : "None: the page shows the date"}</span>
            </span>
            <span className="btn quiet cover-pick__change" aria-hidden="true">
              Change
            </span>
          </summary>
          <fieldset className="covers-set" {...invalid("cover")}>
            <legend className="sr-only">Cover photo</legend>
            <div className="covers">
              <label className="cover-card cover-card--none">
                <input
                  type="radio"
                  name="cover"
                  value=""
                  checked={!d.cover}
                  onChange={(e) => pickCover("", e.currentTarget)}
                />
                <span>No photo</span>
              </label>
              {props.covers.map((s) => (
                <label className="cover-card" key={s}>
                  <input
                    type="radio"
                    name="cover"
                    value={s}
                    checked={s === d.cover}
                    onChange={(e) => pickCover(s, e.currentTarget)}
                  />
                  <img
                    src={`/assets/img/${s}_s.webp`}
                    alt={photoLabel(s)}
                    width="80"
                    height="100"
                    loading="lazy"
                    decoding="async"
                  />
                </label>
              ))}
            </div>
          </fieldset>
          <ErrorText name="cover" errors={errors} />
        </details>
        <fieldset className="field">
          <legend>Notes</legend>
          <p className="hint">Short lines with an icon, like “Slices only, no whole cakes”.</p>
          <Rows state={shown.notes} add="Add a note" onAdd={(el) => add("notes", el)}>
            {d.notes.map((n: NoteRow, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows are fixed in number and posted in this order.
              <div className="popup-note" data-row hidden={!shown.notes.shown[i]} key={i}>
                <IconSelect
                  name="noteIcon"
                  value={n.icon || "slice"}
                  label={`Note ${i + 1} icon`}
                  onChange={(icon) => setRow("notes", i, { icon })}
                />
                <input
                  type="text"
                  name="noteText"
                  maxLength={80}
                  value={n.text}
                  onChange={(e) => setRow("notes", i, { text: e.currentTarget.value })}
                  aria-label={`Note ${i + 1}`}
                  placeholder={i === 0 ? "Slices only, no whole cakes" : undefined}
                />
              </div>
            ))}
          </Rows>
        </fieldset>
        <fieldset className="field" id="f-partners" {...invalid("partners")}>
          <legend>Partners</legend>
          <p className="hint" id="h-partners">
            Who's there with you: what they bring, their Instagram handle, and a link if you like.
          </p>
          <Rows state={shown.partners} add="Add a partner" onAdd={(el) => add("partners", el)}>
            {d.partners.map((x: PartnerRow, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows are fixed in number and posted in this order.
              <div className="popup-partner" data-row hidden={!shown.partners.shown[i]} key={i}>
                <IconSelect
                  name="partnerIcon"
                  value={x.icon || "coffee"}
                  label={`Partner ${i + 1} icon`}
                  onChange={(icon) => setRow("partners", i, { icon })}
                />
                <input
                  type="text"
                  name="partnerLabel"
                  maxLength={30}
                  placeholder="Coffee by"
                  value={x.label}
                  onChange={(e) => setRow("partners", i, { label: e.currentTarget.value })}
                  aria-label={`Partner ${i + 1}: what they bring`}
                  aria-describedby="h-partners"
                />
                <input
                  type="text"
                  name="partnerHandle"
                  maxLength={40}
                  placeholder="@handle"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={x.handle}
                  onChange={(e) => setRow("partners", i, { handle: e.currentTarget.value })}
                  aria-label={`Partner ${i + 1}: Instagram handle`}
                />
                <input
                  type="text"
                  inputMode="url"
                  autoCapitalize="off"
                  spellCheck={false}
                  name="partnerUrl"
                  maxLength={200}
                  placeholder="https://… (optional)"
                  value={x.url}
                  onChange={(e) => setRow("partners", i, { url: e.currentTarget.value })}
                  aria-label={`Partner ${i + 1}: link`}
                />
              </div>
            ))}
          </Rows>
          <ErrorText name="partners" errors={errors} />
        </fieldset>
      </fieldset>

      <fieldset className="card stack">
        <legend className="popup-legend">Slices</legend>
        <p className="hint">
          The slices you'll cut of each flavour. Leave them all empty for a walk-in-only pop-up. A flavour with slices
          sold keeps its name.
        </p>
        <div className="popup-flavours">
          <div className="popup-flavour popup-flavour--head" aria-hidden="true">
            <span>Flavour</span>
            <span>Slices</span>
          </div>
          <Rows state={shown.flavours} add="Add a flavour" onAdd={(el) => add("flavours", el)}>
            {d.flavours.map((f: FlavourRow, i) => {
              const key = `flavour-${i}`;
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows are fixed in number and posted in this order.
                <div className="popup-flavour" data-row hidden={!shown.flavours.shown[i]} key={i}>
                  <input type="hidden" name="flavourSlug" value={f.slug} />
                  <input
                    type="text"
                    name="flavourName"
                    id={`f-${key}`}
                    list="flavour-names"
                    maxLength={60}
                    value={f.name}
                    onChange={(e) => setRow("flavours", i, { name: e.currentTarget.value })}
                    aria-label={`Flavour ${i + 1}`}
                    placeholder={i === 0 ? "Black Forest" : undefined}
                    {...invalid(key)}
                  />
                  <input
                    type="number"
                    name="flavourStock"
                    min={0}
                    max={2000}
                    inputMode="numeric"
                    value={f.stock}
                    onChange={(e) => setRow("flavours", i, { stock: e.currentTarget.value })}
                    id={`f-${key}-stock`}
                    aria-label={`Slices of ${f.name.trim() || `flavour ${i + 1}`}`}
                    placeholder={i === 0 ? "12" : undefined}
                    {...invalid(key)}
                  />
                  {errors[key] ? (
                    <p className="field-error popup-flavour__error" id={`e-${key}`}>
                      {errors[key]}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </Rows>
        </div>
        {toAdd.length ? (
          <fieldset className="flavour-chips">
            <legend className="muted">Add from the menu</legend>
            {toAdd.map((name) => (
              <button type="button" className="btn small" key={name} onClick={() => addFromMenu(name)}>
                + {name}
              </button>
            ))}
          </fieldset>
        ) : null}
        <datalist id="flavour-names">
          {props.flavourNames.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <div className="popup-grid popup-grid--money">
          <EditorField label="Price a slice" name="price" errors={errors}>
            {(c) => (
              <span className="money">
                <span aria-hidden="true">RM</span>
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  {...c}
                  required
                  value={d.price}
                  onChange={(e) => set("price")(e.currentTarget.value)}
                />
              </span>
            )}
          </EditorField>
          {number("perPersonMax", "Most per person", 1, 20)}
          {number("walkinReserve", "Keep for walk-ins", 0, 2000)}
        </div>
        <Live out="slices" text={sum.slices.text} className={sum.slices.warn ? "popup-live--warn" : ""} status />
      </fieldset>

      <fieldset className="card stack">
        <legend className="popup-legend">Ordering</legend>
        <div className="popup-pair">
          {moment("opens", "Pre-orders open", "Leave empty to open them when you publish.")}
          {moment(
            "cutoff",
            "Pre-orders close",
            published
              ? "Leave empty to close them at the start."
              : "Leave empty to close them at 8pm the evening before.",
          )}
        </div>
        <EditorField
          label="Early access, in hours"
          name="earlyHours"
          className="narrow"
          hint="The priority list and five-stamp passport holders can order this long before everyone else. 0 turns it off."
          errors={errors}
        >
          {(c) => (
            <>
              <input
                type="number"
                min={0}
                max={168}
                inputMode="numeric"
                {...c}
                value={d.earlyHours}
                onChange={(e) => set("earlyHours")(e.currentTarget.value)}
              />
              <Live out="early" text={sum.early} className="popup-live--note" />
            </>
          )}
        </EditorField>
        <div className="popup-grid popup-grid--two">
          <EditorField
            label="Collection windows"
            name="windowMinutes"
            hint={published ? "Fixed once passes are sold: each pass is booked into its window." : undefined}
            errors={errors}
          >
            {(c) => (
              <select {...c} value={d.windowMinutes} onChange={(e) => set("windowMinutes")(e.currentTarget.value)}>
                {WINDOW_CHOICES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            )}
          </EditorField>
          {/* Without windows the capacity isn't used: hidden, and disabled so its "required" can't block a save. */}
          <div className="popup-grid__cell" data-needs-windows hidden={noWindows}>
            {number("windowCapacity", "Passes per window", 1, 500, noWindows)}
          </div>
        </div>
        <Live out="windows" text={sum.windows} />
        <dl className="popup-timeline" data-out="timeline" hidden={!sum.timeline.length}>
          {sum.timeline.map((s) => (
            <div key={s.label}>
              <dt>{s.label}</dt>
              <dd>{s.text}</dd>
            </div>
          ))}
        </dl>
        <Live out="order" text={sum.order} className="popup-live--warn" />
      </fieldset>
      {isDraft ? (
        <section className="card stack" aria-labelledby="ready-h">
          <h2 id="ready-h">Before you publish</h2>
          {todo.length ? (
            <ul className="popup-todo">
              {todo.map((t) => (
                <li key={t.text} className={t.must ? "is-must" : undefined}>
                  {t.field ? <a href={`#f-${t.field}`}>{t.text}</a> : t.text}
                </li>
              ))}
            </ul>
          ) : (
            <p>Everything is filled in. Check the preview, then publish.</p>
          )}
        </section>
      ) : null}
      {tells ? (
        <p className="notice" role="status">
          Saving emails {props.holders === 1 ? "the 1 person" : `all ${props.holders} people`} with a pass about the new
          time or place.
        </p>
      ) : null}
      <div className="save-bar">
        {isDraft ? (
          <SaveLine state={state} clean="Saves as you type" />
        ) : (
          <p className="save-line">
            {isNew
              ? "Kept on this device until you create it"
              : JSON.stringify(d) === JSON.stringify(withRows(props.draft))
                ? "On the website now"
                : "Not on the website until you save"}
          </p>
        )}
        {open}
        {blocked ? (
          // Not ready: the button takes her to the first thing that's missing.
          <button
            type="button"
            className="btn primary"
            onClick={() => document.getElementById(`f-${blocked.field}`)?.focus()}
          >
            Publish
          </button>
        ) : (
          <button type="submit" className="btn primary" data-confirm={isDraft ? publishQuestion(d, sum) : undefined}>
            {isNew ? "Create draft" : isDraft ? "Publish" : "Save to the website"}
          </button>
        )}
      </div>
    </ActionForm>
  );

  return (
    <WithPreview
      of={d}
      stylesheet="popups.css"
      note={published ? "with your changes" : "as it will be once published"}
      draw={(lib, d) =>
        lib.popupPreview(d, { usage: props.usage ?? null, publishedAt: saved?.publishedAt ?? null, now: clock })
      }
    >
      {form}
    </WithPreview>
  );
}

/** What publishing will do, asked once before it does. */
function publishQuestion(d: PopupDraft, sum: ReturnType<typeof summarise>) {
  const opens = sum.timeline.find((t) => t.label === "Pre-orders open");
  return [
    `Publish ${d.title.trim() || "this pop-up"}? It goes on the website straight away.`,
    sum.when ?? "",
    opens ? `Pre-orders open ${opens.text}.` : "Walk-in only: it takes no pre-orders.",
  ]
    .filter(Boolean)
    .join("\n\n");
}
