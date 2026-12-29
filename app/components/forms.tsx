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
  useRef,
  useState,
} from "react";
import type { ActionResult, FormError } from "../../worker/admin/app.js";
import { Help, preloadSections } from "./ui";

/** A server function that takes a form, as every action does. */
export type Action = (opts: { data: FormData }) => Promise<ActionResult>;

const LEAVE = "You have changes that aren't saved. Leave without saving them?";
const FAILED: FormError = {
  error: "That didn't go through. Check your connection and try again. If it keeps happening, sign in again.",
};

const ErrorContext = createContext<FormError | undefined>(undefined);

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
 * Landing back here with no message at the top to read, she keeps her place on the page.
 */
async function land(router: ReturnType<typeof useRouter>, href: string) {
  const here = new URL(window.location.href);
  const there = new URL(href, here);
  const stays = pathOf(there) === pathOf(here);
  router.clearCache();
  if (stays) {
    await router.invalidate({ sync: true });
    await router.navigate({ href, resetScroll: Boolean(there.searchParams.get("m") || there.hash) });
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

  // A rejected form puts focus on the field it names, as the server-drawn page did with autofocus.
  useEffect(() => {
    if (!error?.field) return;
    const control = formRef.current?.querySelector<HTMLElement>(`#f-${CSS.escape(error.field)}`);
    control?.focus();
  }, [error]);

  useBlocker({
    shouldBlockFn: async () => {
      if (!dirty.current || (await flush?.())) return false;
      if (!window.confirm(LEAVE)) return true;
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
    if (question && !window.confirm(question)) return;
    const data = new FormData(event.currentTarget, submitter);
    const others = [...unsavedForms].filter(([key]) => key !== self.current).map(([, form]) => form);
    for (const other of others) if (!(await other.flush?.()) && !window.confirm(LEAVE)) return;
    for (const [name, value] of Object.entries(hidden ?? {})) data.set(name, value);
    setBusy(true);
    try {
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
        {alert && error ? <FormAlert error={error} /> : null}
        {children}
      </form>
    </ErrorContext.Provider>
  );
}

/** The complaint at the top, linking to the field it is about. */
export function FormAlert({ error }: { error: FormError }) {
  const ref = useRef<HTMLParagraphElement>(null);
  // Braces, so the effect returns nothing: scrollIntoView answers with a promise in newer browsers, which React would
  // call as the clean-up and take the page down.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <p className="flash error" role="alert" ref={ref}>
      {error.field ? <a href={`#f-${error.field}`}>{error.error}</a> : error.error}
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
  label: ReactNode;
  name: string;
  hint?: ReactNode;
  help?: ReactNode;
  className?: string;
  children: (control: ControlProps) => ReactNode;
}) {
  const error = useFormError();
  const bad = error?.field === name;
  const describedBy = [hint ? `h-${name}` : "", help ? `help-${name}` : "", bad ? `e-${name}` : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={`field ${className}`.trim()}>
      <FieldLabel label={label} name={name} help={help} />
      {hint ? (
        <p className="hint" id={`h-${name}`}>
          {hint}
        </p>
      ) : null}
      {children({
        id: `f-${name}`,
        name,
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
        ...(bad ? { "aria-invalid": true, autoFocus: true } : {}),
      })}
      <FieldError name={name} />
    </div>
  );
}

/** A field's label, with its help beside it when it has any. */
export function FieldLabel({ label, name, help }: { label: ReactNode; name: string; help?: ReactNode }) {
  const text = <label htmlFor={`f-${name}`}>{label}</label>;
  if (!help) return text;
  return (
    <div className="with-help">
      {text}
      <Help id={`help-${name}`}>{help}</Help>
    </div>
  );
}

/** The complaint under a field, when it is about this one. */
export function FieldError({ name }: { name: string }) {
  const error = useFormError();
  return error?.field === name ? (
    <p className="field-error" id={`e-${name}`}>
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
