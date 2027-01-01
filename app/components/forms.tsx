// Forms that call a server function. An action answers with where to go next or what was wrong with the form;
// ActionForm follows the first and shows the second beside the field it names, keeping what she typed.

import { isRedirect, useBlocker, useRouter } from "@tanstack/react-router";
import {
  createContext,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ActionResult, FormError } from "../../worker/admin/app.js";
import { ask } from "../lib/ask.js";
import { Help, preloadSections } from "./ui";

/** A server function that takes a form, as every action does. */
export type Action = (opts: { data: FormData }) => Promise<ActionResult>;

const LEAVE = "You have unsaved changes. Leave without saving?";
const FAILED: FormError = {
  error: "Request failed. Check your connection and try again. If the problem continues, sign in again.",
};

const ErrorContext = createContext<FormError | undefined>(undefined);
/** What the ids of the fields inside a form start with, so two forms on a page can ask for the same thing. */
const IdsContext = createContext("");

type Flush = () => Promise<boolean>;

/**
 * The guarded forms on the page that hold unsaved changes, each with a way to forget them, and to save them when it
 * saves by itself. Any action saves them first, or asks before it runs, since landing where the action says would lose
 * them; then nothing asks again.
 */
const unsavedForms = new Map<symbol, { forget: () => void; flush?: Flush }>();

const pathOf = (url: URL) => url.pathname.replace(/\/+$/, "");

/**
 * Go where an action sent her, with every page fresh, in one trip to the server. Pages kept from before the action
 * may be out of date, so they are dropped. Landing back on this page, it reloads before the address changes, so the
 * action's message and the page as it now stands appear together. Landing elsewhere, that page loads as she goes, and
 * the frame, which stays on screen, refreshes its counts in the background. Then the nav's sections load afresh.
 * Landing back here with no message at the top to read, she keeps her place on the page. It takes this page's place in
 * the history, so Back leads to where she came from, not to this page as it was before.
 */
async function land(router: ReturnType<typeof useRouter>, href: string) {
  const here = new URL(window.location.href);
  const there = new URL(href, here);
  const stays = pathOf(there) === pathOf(here);
  router.clearCache();
  if (stays) {
    await router.invalidate({ sync: true });
    await router.navigate({
      href,
      replace: true,
      resetScroll: Boolean(there.searchParams.get("m") || there.hash),
    });
  } else {
    const left = Date.now();
    await router.navigate({ href });
    void router.invalidate({ filter: (m) => m.updatedAt < left });
  }
  preloadSections(router);
}

/**
 * For a small form such as a private note: what she typed is saved as she leaves or presses something else on the page,
 * rather than asked about. Spread the result on its ActionForm.
 */
export function useSaveOnLeave(action: Action, hidden: Record<string, string>) {
  const form = useRef<HTMLFormElement | null>(null);
  const flush = async () => {
    if (!form.current) return false;
    const data = new FormData(form.current);
    for (const [name, value] of Object.entries(hidden)) data.set(name, value);
    try {
      return "to" in (await action({ data }));
    } catch {
      return false;
    }
  };
  return {
    flush,
    onEdit: (edited: HTMLFormElement) => {
      form.current = edited;
    },
  };
}

/** The rejected form's complaint, for the fields inside an ActionForm. */
export const useFormError = () => useContext(ErrorContext);

type ActionFormProps = {
  action: Action;
  /** Sent as hidden fields, such as the id of the order a button acts on. */
  hidden?: Record<string, string>;
  /** Asked first; a button's own `data-confirm` takes its place. */
  confirm?: string;
  /** Leaving with something typed and not saved asks first. False for a form with nothing worth asking about, or its own guard. */
  guard?: boolean;
  /** For a guarded form that can save by itself: saves what is left, and says whether it could. Then nothing asks. */
  flush?: Flush;
  /** For the same: whether everything typed is saved now. */
  stored?: boolean;
  /** Called when she leaves, or another action runs, without what she typed being saved. */
  onLetGo?: () => void;
  /** Called with the form as she changes it. */
  onEdit?: (form: HTMLFormElement) => void;
  /** Whether to show the complaint at the top of the form, or leave it to the fields. */
  alert?: boolean;
  /** Called with the complaint as well as showing it, for forms that react to it. */
  onError?: (error: FormError) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLFormElement>) => void;
  /** Put before the ids of its fields, for a second form on the page with the same ones. */
  ids?: string;
  /** Leave checking to the server, which lists every problem at once. */
  noValidate?: boolean;
  className?: string;
  id?: string;
  children: ReactNode;
};

/**
 * A form posted to an action. While it is on its way the form is busy and a second tap does nothing; after it, she
 * lands where the action says, with every loader on that page fresh.
 */
export function ActionForm({
  action,
  hidden,
  confirm,
  guard = true,
  flush,
  stored = false,
  onLetGo,
  onEdit,
  alert = true,
  onError,
  onKeyDown,
  ids = "",
  noValidate,
  className,
  id,
  children,
}: ActionFormProps) {
  const router = useRouter();
  const [error, setError] = useState<FormError>();
  const [busy, setBusy] = useState(false);
  const dirty = useRef(false);
  const [unsaved, setUnsaved] = useState(false);
  const self = useRef(Symbol("form"));
  const formRef = useRef<HTMLFormElement>(null);

  const forget = useCallback(() => {
    dirty.current = false;
    setUnsaved(false);
    unsavedForms.delete(self.current);
  }, []);
  useEffect(() => forget, [forget]);
  useEffect(() => {
    if (stored) forget();
  }, [stored, forget]);

  // A rejected form puts focus on the field it names. One complaint said beside its field isn't said at the top too.
  const [beside, setBeside] = useState(false);
  useLayoutEffect(() => {
    const at = (prefix: string) =>
      error?.field
        ? formRef.current?.querySelector<HTMLElement>(`#${CSS.escape(`${ids}${prefix}-${error.field}`)}`)
        : null;
    setBeside(Boolean(error && at("e") && problemsOf(error).length < 2));
    const field = at("f");
    const control = field?.matches("fieldset") ? field.querySelector<HTMLElement>("input, select, textarea") : field;
    control?.focus();
  }, [error, ids]);

  useBlocker({
    shouldBlockFn: async () => {
      if (!dirty.current || (await flush?.())) return false;
      if (!(await ask(LEAVE))) return true;
      onLetGo?.();
      return false;
    },
    enableBeforeUnload: () => dirty.current,
    disabled: !guard || !unsaved,
  });

  const markDirty = useCallback(() => {
    if (!guard || dirty.current) return;
    dirty.current = true;
    setUnsaved(true);
    unsavedForms.set(self.current, {
      forget: () => {
        forget();
        onLetGo?.();
      },
      flush,
    });
  }, [guard, forget, flush, onLetGo]);
  function edited(event: FormEvent<HTMLFormElement>) {
    markDirty();
    onEdit?.(event.currentTarget);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const native = event.nativeEvent;
    const submitter =
      native instanceof SubmitEvent && native.submitter instanceof HTMLElement ? native.submitter : null;
    const question = submitter?.dataset.confirm ?? confirm;
    // Read before asking, so what goes is what she was asked about, even if the page refreshes meanwhile.
    const data = new FormData(event.currentTarget, submitter);
    for (const [name, value] of Object.entries(hidden ?? {})) data.set(name, value);
    if (question && !(await ask(question))) return;
    const others = [...unsavedForms].filter(([key]) => key !== self.current).map(([, form]) => form);
    // Busy from here, not from when the action goes: saving a note first takes a moment, and a second tap in it would
    // send the action twice.
    setBusy(true);
    try {
      for (const other of others) if (!(await other.flush?.()) && !(await ask(LEAVE))) return;
      const result = await action({ data });
      if ("to" in result) {
        forget();
        for (const other of others) other.forget();
        setError(undefined);
        await land(router, result.to);
      } else {
        setError(result);
        onError?.(result);
      }
    } catch (thrown) {
      // A session that ended answers with a redirect to the sign-in page.
      if (isRedirect(thrown)) {
        await router.navigate({ ...thrown.options, ignoreBlocker: true });
        return;
      }
      setError(FAILED);
      onError?.(FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ErrorContext.Provider value={error}>
      <IdsContext.Provider value={ids}>
        <form
          method="post"
          ref={formRef}
          noValidate={noValidate}
          className={className}
          id={id}
          aria-busy={busy || undefined}
          onSubmit={submit}
          onKeyDown={onKeyDown}
          onInput={edited}
          onChange={markDirty}
        >
          {alert && error && !beside ? <FormAlert error={error} /> : null}
          {children}
        </form>
      </IdsContext.Provider>
    </ErrorContext.Provider>
  );
}

/** Everything a refused form has wrong with it: a form that checks all its fields sends the whole list in `errors`. */
export function problemsOf(error: FormError): FormError[] {
  const all: unknown = "errors" in error ? error.errors : null;
  if (typeof all !== "object" || all === null) return [error];
  const list: [string, unknown][] = Array.isArray(all)
    ? all.map((e: FormError) => [e.field ?? "", e.error])
    : Object.entries(all);
  const problems = list.flatMap(([field, text]) => (typeof text === "string" ? [{ field, error: text }] : []));
  return problems.length ? problems : [error];
}

/** Several complaints at the top of a long form, each a link to its field. */
export function ErrorSummary({ errors }: { errors: FormError[] }) {
  const ids = useContext(IdsContext);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div className="flash error error-summary" role="alert" ref={ref}>
      <p>{errors.length === 1 ? "Fix 1 error before saving:" : `Fix ${errors.length} errors before saving:`}</p>
      <ul>
        {errors.map((e) => (
          <li key={e.field}>
            <a href={`#${ids}f-${e.field}`}>{e.error}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The complaint at the top, linking to the field it is about. */
export function FormAlert({ error }: { error: FormError }) {
  const problems = problemsOf(error);
  return problems.length > 1 ? <ErrorSummary errors={problems} /> : <OneAlert error={error} />;
}

function OneAlert({ error }: { error: FormError }) {
  const ids = useContext(IdsContext);
  const ref = useRef<HTMLParagraphElement>(null);
  // Braces, so the effect returns nothing: scrollIntoView answers with a promise in newer browsers, which React would
  // call as the clean-up and take the page down.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <p className="flash error" role="alert" ref={ref}>
      {error.field ? <a href={`#${ids}f-${error.field}`}>{error.error}</a> : error.error}
    </p>
  );
}

/** The attributes that tie a control to its label, hint and error. Spread them onto the input. */
export type ControlProps = {
  id: string;
  name: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  autoFocus?: boolean;
};

/**
 * A labelled control with its error. A `hint` is a live fact she needs while filling it in; `help` explains the field
 * and waits behind a button beside the label.
 */
export function Field({
  label,
  name,
  hint,
  help,
  className = "",
  children,
}: {
  label: string;
  name: string;
  hint?: ReactNode;
  help?: ReactNode;
  className?: string;
  children: (control: ControlProps) => ReactNode;
}) {
  const error = useFormError();
  const ids = useContext(IdsContext);
  const bad = error?.field === name;
  const describedBy = [hint ? "h" : "", help ? "help" : "", bad ? "e" : ""]
    .filter(Boolean)
    .map((part) => `${ids}${part}-${name}`)
    .join(" ");
  return (
    <div className={`field ${className}`.trim()}>
      <FieldLabel label={label} name={name} help={help} />
      {hint ? (
        <p className="hint" id={`${ids}h-${name}`}>
          {hint}
        </p>
      ) : null}
      {children({
        id: `${ids}f-${name}`,
        name,
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
        ...(bad ? { "aria-invalid": true, autoFocus: true } : {}),
      })}
      <FieldError name={name} />
    </div>
  );
}

/** A field's label, with its help beside it when it has any. */
export function FieldLabel({ label, name, help }: { label: string; name: string; help?: ReactNode }) {
  const ids = useContext(IdsContext);
  const text = <label htmlFor={`${ids}f-${name}`}>{label}</label>;
  if (!help) return text;
  return (
    <div className="with-help">
      {text}
      <Help id={`${ids}help-${name}`} about={label}>
        {help}
      </Help>
    </div>
  );
}

/** The complaint under a field, when it is about this one. */
export function FieldError({ name }: { name: string }) {
  const error = useFormError();
  const ids = useContext(IdsContext);
  return error?.field === name ? (
    <p className="field-error" id={`${ids}e-${name}`}>
      {error.error}
    </p>
  ) : null;
}

/** An amount in ringgit, with the currency beside the box so the label doesn't have to say it. */
export function MoneyInput({
  control,
  defaultValue,
  placeholder,
}: {
  control: ControlProps;
  defaultValue: string;
  placeholder?: string;
}) {
  return (
    <span className="money">
      <span aria-hidden="true">RM</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder}
        {...control}
        defaultValue={defaultValue}
      />
    </span>
  );
}
