import { type ReactNode, useEffect, useRef } from "react";
import { CONFIRM_FIELD } from "../../worker/admin/shared/orders.js";
import { FormAlert, useFormError } from "./forms";

/**
 * For a form that asks before it acts: the question its last try answered with, or what was wrong with the form. The
 * question isn't an error, so it gets its own block instead of the usual alert. `children` follow it. `stale`: she has changed what it asked about.
 */
export function ConfirmAlert({ stale = false, children }: { stale?: boolean; children?: ReactNode }) {
  const error = useFormError();
  if (!error) return null;
  if (error.field === CONFIRM_FIELD) {
    return stale ? null : (
      <Question key={error.error} text={error.error}>
        {children}
      </Question>
    );
  }
  // One about a field is said beside it.
  return error.field ? null : <FormAlert error={error} />;
}

/** Brought into view: she pressed the button at the bottom of the form. */
function Question({ text, children }: { text: string; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Braces: scrollIntoView may answer with a promise, which React would call as the clean-up.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div className="notice is-warning stack-tight" role="alert" ref={ref}>
      <p>{text}</p>
      {children}
    </div>
  );
}
