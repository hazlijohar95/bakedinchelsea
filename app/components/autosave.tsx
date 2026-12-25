// The React side of saving as she types (app/lib/autosave.js) and the line that says where the typing stands.

import { isRedirect } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Autosaver, type SaveState } from "../lib/autosave.js";

/** What an autosave's server function answers: what was stored, or why it couldn't be. */
type Answer<R> = { saved: R } | { error: string; field?: string };

const SIGNED_OUT = "You've been signed out. Your typing is kept on this device: sign in and it will be here.";

/**
 * Saves a form as she types. `send` is given what is on the screen at that moment; `onSaved` hears what was stored.
 * Coming back online, or back to the tab, tries again at once.
 */
export function useAutosave<R>(enabled: boolean, send: () => Promise<Answer<R>>, onSaved: (value: R) => void) {
  const [state, setState] = useState<SaveState>({ is: "clean" });
  const latest = useRef({ send, onSaved });
  latest.current = { send, onSaved };
  const saver = useRef<Autosaver<R> | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const own = new Autosaver<R>({
      save: async () => {
        try {
          const answer = await latest.current.send();
          return "saved" in answer
            ? { ok: true, value: answer.saved }
            : { ok: false, error: answer.error, field: answer.field };
        } catch (thrown) {
          if (isRedirect(thrown)) return { ok: false, error: SIGNED_OUT };
          throw thrown;
        }
      },
      onSaved: (value) => latest.current.onSaved(value),
      onState: setState,
    });
    saver.current = own;
    const again = () => {
      if (document.visibilityState === "visible" && !own.done) void own.flush();
    };
    // Leaving the tab doesn't wait for the pause: a phone may not come back to it.
    const away = () => {
      if (document.visibilityState === "hidden" && !own.done) void own.flush();
    };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", away);
    return () => {
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", away);
      own.stop();
      saver.current = null;
    };
  }, [enabled]);

  return {
    state,
    touch: useCallback(() => saver.current?.touch(), []),
    flush: useCallback(async () => (saver.current ? saver.current.flush() : true), []),
    settle: useCallback(async () => saver.current?.settle(), []),
    resume: useCallback(() => saver.current?.resume(), []),
  };
}

/** Where the typing stands, beside the button that finishes the job. */
export function SaveLine({ state, clean }: { state: SaveState; clean: string }) {
  const text = {
    clean,
    waiting: "Saving…",
    saving: "Saving…",
    saved: "Draft saved",
    offline: "No connection. Still trying, and your typing is kept on this device.",
    refused: "",
  }[state.is];
  return (
    <p className={`save-line is-${state.is}`} role="status">
      {state.is === "refused" ? (
        <>
          <strong>Not saved yet.</strong>{" "}
          {state.field ? <a href={`#f-${state.field}`}>{state.error}</a> : <span>{state.error}</span>}
        </>
      ) : (
        text
      )}
    </p>
  );
}
