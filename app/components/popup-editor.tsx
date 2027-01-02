// The pop-up editor, with its live summaries, folding rows, cover picker, preview, saving as she types and
// unsaved-changes guard. Its logic without React is in app/lib/popup-form.js.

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
import { photoLabel } from "../../worker/admin/shared/ui.js";
import { EARLY_HOURS_MAX, type EarlyNow, ICONS, type Icon, mytParts, type Usage } from "../../worker/domain/popup.js";
import { POSTERS } from "../../worker/domain/posters.js";
import type { Listing, PopupWaitlist } from "../../worker/domain/waitlist.js";
import { ask } from "../lib/ask.js";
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
import { type Action, ActionForm, type ControlProps, FieldLabel } from "./forms";
import { WithPreview } from "./preview";

// ---- Unsaved changes ----

const LEAVE = "You have unsaved changes. Leave without saving?";
const GO_ON = "You have unsaved changes to the details. Continue without saving?";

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
      if (!(await ask(LEAVE))) return true;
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

  // Capture on the document runs before the app's own submit handler, so the form isn't sent while she is asked. A yes
  // sends it again, with the same button.
  // A form the app doesn't handle (signing out) goes as soon as she says yes.
  useEffect(() => {
    let again = false;
    const check = (event: SubmitEvent) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      asked.current = again;
      if (!again && !form.classList.contains("popup-editor") && dirty.current && !flush.current) {
        event.preventDefault();
        event.stopPropagation();
        const { submitter } = event;
        void ask(GO_ON).then((yes) => {
          if (!yes) return;
          again = true;
          try {
            form.requestSubmit(submitter);
          } finally {
            again = false;
          }
        });
        return;
      }
      submitted.current?.();
    };
    const native = (event: SubmitEvent) => {
      if (event.defaultPrevented) return;
      if (asked.current) letGo.current?.();
      going();
    };
    document.addEventListener("submit", check, true);
    window.addEventListener("submit", native);
    return () => {
      document.removeEventListener("submit", check, true);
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
          if (!(await ask(GO_ON))) return { error: "You have unsaved changes to the details. Review them below." };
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

export type EditorGuard = ReturnType<typeof useEditorGuard>;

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
  ["0", "None"],
  ["15", "Every 15 minutes"],
  ["20", "Every 20 minutes"],
] as const;

/** Who can order, as Marina picks it. */
const ACCESS_CHOICES = [
  ["invited", "Invited only"],
  ["everyone", "Everyone"],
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

/** The attributes that tie a control to its help and its error. */
function controlOf(name: string, errors: Errors, help: boolean): ControlProps {
  const describedBy = [help ? `help-${name}` : "", errors[name] ? `e-${name}` : ""].filter(Boolean).join(" ");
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

/** A labelled field with its help and its own complaint, which may be one of several. */
function EditorField({
  label,
  name,
  help,
  className = "",
  errors,
  children,
}: {
  label: string;
  name: string;
  help?: string;
  className?: string;
  errors: Errors;
  children: (control: ControlProps) => ReactNode;
}) {
  return (
    <div className={`field ${className}`.trim()}>
      <FieldLabel label={label} name={name} help={help} />
      {children(controlOf(name, errors, Boolean(help)))}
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
        Maximum reached.
      </p>
    </div>
  );
}

function Thumb({ stem }: { stem: string }) {
  return stem ? (
    <img src={`/assets/img/${stem}_s.webp`} alt="" width="48" height="60" decoding="async" />
  ) : (
    <span>No cover</span>
  );
}

/** One poster or photo to pick as the cover. */
function CoverCard(props: { stem: string; picked: string; onPick: (stem: string, input: HTMLInputElement) => void }) {
  const { stem, picked, onPick } = props;
  return (
    <label className="cover-card">
      <input
        type="radio"
        name="cover"
        value={stem}
        checked={stem === picked}
        onChange={(e) => onPick(stem, e.currentTarget)}
      />
      <img
        src={`/assets/img/${stem}_s.webp`}
        alt={photoLabel(stem)}
        width="80"
        height="100"
        loading="lazy"
        decoding="async"
      />
    </label>
  );
}

/** The pop-up an editor works on, as stored. `early`: who can order already, once it's published. */
export type Stored = {
  id: string;
  updatedAt: string;
  startsAt: string;
  cutoffAt: string | null;
  early: EarlyNow | null;
};

export type EditorProps = {
  /** Creates a new pop-up, publishes a draft, or saves a published one. */
  action: Action;
  draft: PopupDraft;
  covers: string[];
  flavourNames: string[];
  onMenu: string[];
  /** The shop's cakes, for the preview's drawings. */
  menu: Listing[];
  /** The pop-up as stored; null for a new one. */
  saved: (Stored & { published: boolean; publishedAt: string | null; title: string }) | null;
  /** What passes and the table hold, for what the preview shows left. */
  usage?: Usage;
  /** The waitlist whose invitations are for this pop-up, as its page shows it. */
  waitlist?: (PopupWaitlist & { title: string }) | null;
  /** People with a paid pass, who are emailed when the time or place changes. */
  holders?: number;
  /** The loader's clock, so the first summaries are the same on the server and in the browser. */
  now: string;
  /** A complaint from another form about one of the editor's fields. */
  outside?: FormError;
  /** From useEditorGuard. */
  guard: EditorGuard;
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
      saved: stored && { startsAt: stored.startsAt, cutoffAt: stored.cutoffAt, early: stored.early },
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

  const text = (key: Scalar, label: string, extra: InputHTMLAttributes<HTMLInputElement>, help?: string) => (
    <EditorField label={label} name={key} help={help} errors={errors}>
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
  const moment = (key: "opens" | "cutoff", label: string) => {
    const date = key === "opens" ? "opensDate" : "cutoffDate";
    const time = key === "opens" ? "opensTime" : "cutoffTime";
    return (
      <div className="field">
        <label htmlFor={`f-${key}`}>{label}</label>
        <span className="popup-datetime">
          <input
            type="date"
            id={`f-${key}`}
            name={date}
            value={d[date]}
            onChange={(e) => set(date)(e.currentTarget.value)}
            aria-describedby={errors[key] ? `e-${key}` : undefined}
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
  const waitlist = props.waitlist ?? null;
  const todo = isDraft ? beforePublishing(d, sum, waitlist) : [];
  const invitedOnly = d.access === "invited";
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
      guard={false}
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
            ? "Unsaved changes restored from this device. This pop-up was updated elsewhere since, so review before saving."
            : "Unsaved changes restored from this device."}{" "}
          {isDraft && restored === "behind" ? (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setRestored("current");
                touch();
              }}
            >
              Keep changes
            </button>
          ) : null}{" "}
          <button type="button" className="btn quiet small" onClick={startAgain}>
            {isNew ? "Discard" : "Revert to saved"}
          </button>
        </p>
      ) : null}
      <fieldset className="card stack">
        <legend className="popup-legend">Basic details</legend>
        {text("title", "Title", { required: true, maxLength: 80, placeholder: "Pop-up No. 2" })}
        {text("venue", "Venue", { required: true, maxLength: 120, placeholder: "Paolo Paolo @ The Five" })}
        {text("area", "Area", { required: true, maxLength: 120, placeholder: "Bangsar, Kuala Lumpur" })}
        <details className="popup-more" open={Boolean(errors.id || errors.mapsQuery) || undefined}>
          <summary>{isNew ? "URL and map" : "Map"}</summary>
          <div className="stack">
            {isNew ? (
              <>
                {text(
                  "id",
                  "URL",
                  {
                    pattern: "[a-z0-9][a-z0-9-]{1,39}",
                    autoCapitalize: "off",
                    spellCheck: false,
                    placeholder: "generated from the title",
                  },
                  "Can't be changed later. Leave blank to generate from the title.",
                )}
                <Live out="address" text={sum.address} className="popup-live--note" />
              </>
            ) : null}
            {text("mapsQuery", "Google Maps link or search", { placeholder: "Defaults to the venue and area" })}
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
      </fieldset>

      <fieldset className="card stack">
        <legend className="popup-legend">
          Page content <span className="muted">(optional)</span>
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
              <strong>Cover</strong>
              <span className="muted">{d.cover ? photoLabel(d.cover) : "None (the date is shown instead)"}</span>
            </span>
            <span className="btn quiet cover-pick__change" aria-hidden="true">
              Change
            </span>
          </summary>
          <fieldset className="covers-set" {...invalid("cover")}>
            <legend className="sr-only">Cover</legend>
            <h3 className="covers-head">Posters</h3>
            <div className="covers covers--posters">
              {POSTERS.map((p) => (
                <CoverCard key={p.stem} stem={p.stem} picked={d.cover} onPick={pickCover} />
              ))}
            </div>
            <h3 className="covers-head">Photos</h3>
            <div className="covers">
              <label className="cover-card cover-card--none">
                <input
                  type="radio"
                  name="cover"
                  value=""
                  checked={!d.cover}
                  onChange={(e) => pickCover("", e.currentTarget)}
                />
                <span>No cover</span>
              </label>
              {props.covers.map((s) => (
                <CoverCard key={s} stem={s} picked={d.cover} onPick={pickCover} />
              ))}
            </div>
          </fieldset>
          <ErrorText name="cover" errors={errors} />
        </details>
        <fieldset className="field">
          <legend>Notes</legend>
          <Rows state={shown.notes} add="Add note" onAdd={(el) => add("notes", el)}>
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
          <Rows state={shown.partners} add="Add partner" onAdd={(el) => add("partners", el)}>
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
                  aria-label={`Partner ${i + 1}: label`}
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
        <div className="popup-flavours">
          <div className="popup-flavour popup-flavour--head" aria-hidden="true">
            <span>Flavour</span>
            <span>Slices</span>
          </div>
          <Rows state={shown.flavours} add="Add flavour" onAdd={(el) => add("flavours", el)}>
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
          <EditorField label="Price per slice" name="price" errors={errors}>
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
          {number("perPersonMax", "Limit per person", 1, 20)}
          {number("walkinReserve", "Walk-in reserve", 0, 2000)}
          {number("listReserve", "Priority list reserve", 0, 2000)}
        </div>
        <Live out="slices" text={sum.slices.text} className={sum.slices.warn ? "popup-live--warn" : ""} status />
        <Live out="list" text={sum.list?.text ?? null} className={sum.list?.warn ? "popup-live--warn" : ""} status />
      </fieldset>

      <fieldset className="card stack">
        <legend className="popup-legend">Ordering</legend>
        <fieldset className="field" id="f-access" tabIndex={-1}>
          <legend>Who can order</legend>
          <div className="choices">
            {ACCESS_CHOICES.map(([value, label]) => (
              <label className="choice" key={value}>
                <input
                  type="radio"
                  name="access"
                  value={value}
                  checked={d.access === value}
                  onChange={() => set("access")(value)}
                />
                {label}
              </label>
            ))}
          </div>
          <p className="hint">
            {invitedOnly
              ? "Waitlist entries you invite, the priority list and five-stamp customers. If slices are left, you can open it to everyone later."
              : "Anyone can order once pre-orders open. Invited customers can order earlier."}
          </p>
        </fieldset>
        <div className="popup-pair">
          {moment("opens", invitedOnly ? "Invited customers can order from" : "Pre-orders open to everyone")}
          {moment("cutoff", "Pre-orders close")}
        </div>
        {/* By invitation only there is nothing to be earlier than. Hidden, not left out, so its value is kept. */}
        <div hidden={invitedOnly}>
          <EditorField
            label="Early access (hours)"
            name="earlyHours"
            className="narrow"
            help="How long before general opening waitlist invitees and five-stamp customers can pre-order. Priority list customers can pre-order as soon as they're invited, and so can waitlist entries you invite now. Enter 0 to disable early access."
            errors={errors}
          >
            {(c) => (
              <>
                <input
                  type="number"
                  min={0}
                  max={EARLY_HOURS_MAX}
                  inputMode="numeric"
                  {...c}
                  value={d.earlyHours}
                  onChange={(e) => set("earlyHours")(e.currentTarget.value)}
                />
                <Live out="early" text={sum.early} className="popup-live--note" />
              </>
            )}
          </EditorField>
        </div>
        <div className="popup-grid popup-grid--two">
          <EditorField
            label="Collection windows"
            name="windowMinutes"
            help={published ? "Can't be changed once passes are sold." : undefined}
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
          <h2 id="ready-h">Publishing checklist</h2>
          {todo.length ? (
            <ul className="popup-todo">
              {todo.map((t) => (
                <li key={t.text} className={t.must ? "is-must" : undefined}>
                  {t.field ? <a href={`#f-${t.field}`}>{t.text}</a> : t.text}
                </li>
              ))}
            </ul>
          ) : (
            <p>Ready to publish.</p>
          )}
        </section>
      ) : null}
      {tells ? (
        <p className="notice" role="status">
          Saving will notify {props.holders === 1 ? "1 pass holder" : `${props.holders} pass holders`} of the new time
          or venue by email.
        </p>
      ) : null}
      <div className="save-bar">
        {isDraft ? (
          <SaveLine state={state} clean="Changes save automatically" />
        ) : (
          <p className="save-line">
            {isNew
              ? "Saved on this device only"
              : JSON.stringify(d) === JSON.stringify(withRows(props.draft))
                ? "Live"
                : "Unsaved changes"}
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
          <button
            type="submit"
            className="btn primary"
            data-confirm={isDraft ? publishQuestion(d, sum) : sum.opensNow ? OPEN_NOW : undefined}
          >
            {isNew ? "Create draft" : isDraft ? "Publish" : "Save changes"}
          </button>
        )}
      </div>
    </ActionForm>
  );

  return (
    <WithPreview
      of={d}
      stylesheet="popups.css"
      draw={(lib, d) =>
        lib.popupPreview(d, {
          usage: props.usage ?? null,
          publishedAt: saved?.publishedAt ?? null,
          now: clock,
          waitlist,
          menu: props.menu,
        })
      }
    >
      {form}
    </WithPreview>
  );
}

/** What saving does when it opens a pop-up that was by invitation only. */
const OPEN_NOW =
  "Open pre-orders to everyone now? Anyone can order as soon as you save.\n\nTo open later instead, set a time under “Pre-orders open to everyone”.";

/** What publishing will do, asked once before it does. */
function publishQuestion(d: PopupDraft, sum: ReturnType<typeof summarise>) {
  const opens = sum.timeline.find((t) => t.label === "Pre-orders open");
  return [
    `Publish ${d.title.trim() || "this pop-up"}? It will be visible on the website immediately.`,
    sum.when ?? "",
    opens ? `Pre-orders open ${opens.text}.` : "Walk-in only. No pre-orders.",
  ]
    .filter(Boolean)
    .join("\n\n");
}
