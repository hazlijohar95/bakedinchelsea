// The live preview beside an editor: the public page, drawn from what is typed so far (app/lib/preview.js). On a wide
// screen it sits next to the form at a phone's width, as most customers see it; on a phone it opens over the form.

import { type ReactNode, useCallback, useDeferredValue, useEffect, useRef, useState } from "react";

type Lib = typeof import("../lib/preview.js");
type Drawn = { body: string; missing: string[] };

/** Wide enough for the form and the preview side by side; site/admin.css uses the same width. */
const BESIDE = "(min-width: 1180px)";

/**
 * An editor with its preview. `draw` runs in the browser whenever `of` changes and the preview is on the screen.
 * `children` gets a button that opens the preview on screens too narrow to show it beside the form.
 */
export function WithPreview<T>({
  of,
  draw,
  stylesheet,
  note,
  children,
}: {
  of: T;
  draw: (lib: Lib, of: T) => Drawn;
  stylesheet?: string;
  /** What the preview is of, above it. */
  note: string;
  children: (open: ReactNode) => ReactNode;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const panel = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [lib, setLib] = useState<Lib | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [beside, setBeside] = useState(false);
  const [open, setOpen] = useState(false);
  const typed = useDeferredValue(of);
  const showing = beside || open;

  useEffect(() => {
    const wide = matchMedia(BESIDE);
    const follow = () => {
      setBeside(wide.matches);
      if (wide.matches) setOpen(false);
    };
    follow();
    wide.addEventListener("change", follow);
    return () => wide.removeEventListener("change", follow);
  }, []);

  useEffect(() => {
    if (!showing || lib) return;
    setFailed(false);
    import("../lib/preview.js").then(setLib, () => setFailed(true));
  }, [showing, lib]);

  const drawn = lib && showing ? draw(lib, typed) : null;
  const body = drawn?.body;
  // The page is loaded once and only its body changes, so the preview keeps its place and doesn't flash.
  useEffect(() => {
    const main = ready ? frame.current?.contentDocument?.getElementById("main") : null;
    if (main && body !== undefined) main.innerHTML = body;
  }, [ready, body]);

  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>("button")?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", key);
    document.documentElement.classList.add("previewing");
    return () => {
      document.removeEventListener("keydown", key);
      document.documentElement.classList.remove("previewing");
      // Now, not in close(): the form can't take focus until it's no longer inert.
      opener.current?.focus();
    };
  }, [open, close]);

  return (
    <div className="with-preview">
      <div className="with-preview__form" inert={open}>
        {children(
          <button type="button" className="btn preview-open" ref={opener} onClick={() => setOpen(true)}>
            Preview
          </button>,
        )}
      </div>
      <aside
        className={`preview${open ? " is-open" : ""}`}
        aria-label="Preview"
        ref={panel}
        role={open ? "dialog" : undefined}
      >
        <div className="preview__head">
          <p>
            <strong>Preview</strong> <span className="muted">{note}</span>
          </p>
          <button type="button" className="btn small preview__close" onClick={close}>
            Close
          </button>
        </div>
        {drawn?.missing.length ? (
          <p className="preview__missing">Still to fill in: {drawn.missing.join(", ")}.</p>
        ) : null}
        {failed ? <p className="preview__missing">The preview didn't load. Check your connection and reload.</p> : null}
        {lib ? (
          <iframe
            ref={frame}
            title="The page as customers will see it"
            // No scripts run in it, and same-origin lets this page draw in it and it load the shop's fonts.
            sandbox="allow-same-origin"
            srcDoc={lib.previewShell(stylesheet)}
            onLoad={() => setReady(true)}
          />
        ) : (
          <div className="preview__wait" />
        )}
      </aside>
    </div>
  );
}
