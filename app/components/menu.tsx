// The menu's pieces: a cake's photo thumbnail, the photo picker, and the add and edit form both pages share.

import { Link, useRouter } from "@tanstack/react-router";
import { Fragment, type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { FormError } from "../../worker/admin/app.js";
import {
  draftFromForm,
  ON_FILE,
  type ProductDraft,
  type Removable,
  SIZE_IDS,
  versionOf,
  versionOnceStored,
} from "../../worker/admin/menu.js";
import { PHOTOS } from "../../worker/admin/photos.js";
import { photoLabel } from "../../worker/admin/ui.js";
import { COLLECTIONS, SIZES } from "../../worker/domain/catalog.js";
import type { Settings } from "../../worker/domain/settings.js";
import { keptCake, makeCover, tickPhoto } from "../lib/cake-form.js";
import { forget, keep, readKept } from "../lib/kept.js";
import { autosaveCake } from "../server/menu";
import { SaveLine, useAutosave } from "./autosave";
import { type Action, ActionForm, Field, MoneyInput, useFormError } from "./forms";
import { Page } from "./Page";
import { WithPreview } from "./preview";
import { A } from "./ui";

/** The small photo is 3:4; the box crops it square. */
export function Thumb({ stem, size = 56 }: { stem: string; size?: number }) {
  return <img src={`/assets/img/${stem}_s.webp`} alt="" width={size} height={size} loading="lazy" decoding="async" />;
}

/**
 * Moves focus to a rejected field once the page has drawn its complaint. `autoFocus` only acts when an input first
 * mounts, and a rejected form's inputs are already there.
 */
function useFocusField() {
  const [target, setTarget] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (target) document.getElementById(target.id)?.focus();
  }, [target]);
  return (error: FormError) => {
    if (error.field) setTarget({ id: `f-${error.field}` });
  };
}

/**
 * The cake's photos as tiles, in the order the page opened with, then every other photo on file folded away. A photo
 * the cake uses that isn't on file shows as missing, ticked, until she unticks it.
 */
function PhotoPicker({ start }: { start: string[] }) {
  const error = useFormError();
  const bad = error?.field === "images";
  const [images, setImages] = useState(start);
  const rest = PHOTOS.filter((s) => !start.includes(s));
  const tile = (stem: string, first: boolean) => {
    const missing = !ON_FILE.has(stem);
    return (
      <li key={stem} className={missing ? "missing" : undefined}>
        {missing ? (
          <>
            <span className="thumb-empty" />
            <span className="setup-photo-name">Missing: {stem}</span>
          </>
        ) : (
          <Thumb stem={stem} size={96} />
        )}
        <label>
          <input
            type="checkbox"
            name="photo"
            value={stem}
            id={first ? "f-images" : undefined}
            checked={images.includes(stem)}
            onChange={(e) => setImages(tickPhoto(images, stem, e.target.checked))}
          />{" "}
          Use<span className="sr-only"> {photoLabel(stem)}</span>
        </label>
        <label>
          <input
            type="radio"
            name="cover"
            value={stem}
            checked={images[0] === stem}
            onChange={() => setImages(makeCover(images, stem))}
          />{" "}
          Cover
          <span className="sr-only"> {photoLabel(stem)}</span>
        </label>
      </li>
    );
  };
  return (
    <fieldset className="field" aria-describedby={`h-images${bad ? " e-images" : ""}`}>
      <legend>Photos</legend>
      <p className="hint" id="h-images">
        Tick the photos to use and choose one as the cover.
      </p>
      {bad ? (
        <p className="field-error" id="e-images">
          {error.error}
        </p>
      ) : null}
      {start.length ? <ul className="setup-photos">{start.map((s, i) => tile(s, i === 0))}</ul> : null}
      <details className="setup-library" open={start.length === 0 || undefined}>
        <summary>
          {start.length ? "More photos" : "Choose photos"} <span className="muted">{rest.length}</span>
        </summary>
        <ul className="setup-photos">{rest.map((s, i) => tile(s, i === 0 && start.length === 0))}</ul>
      </details>
    </fieldset>
  );
}

type ProductFormProps = {
  draft: ProductDraft;
  title: string;
  action: Action;
  /** The shop's settings, for the preview. */
  settings: Settings;
  /** The cake being edited; absent when adding one. */
  slug?: string;
  removable?: Removable;
  /** Duplicate's source cake, by name. */
  copiedFrom?: string | null;
};

/**
 * The page for adding a cake, or editing one, with the cake's page beside it as she types. A hidden cake saves as she
 * types and its button puts it on the menu. One on the menu is what customers see, so it saves only when she says.
 * Either way, and for a new one, typing not stored yet is kept on this device.
 */
export function ProductForm({ draft, title, action, settings, slug, removable, copiedFrom }: ProductFormProps) {
  const isNew = slug === undefined;
  const hidden = !isNew && !draft.active;
  const router = useRouter();
  const focus = useFocusField();
  const place = useRef<HTMLDivElement>(null);
  /** What the boxes start from; a new `version` draws them again. */
  const [start, setStart] = useState<{ draft: ProductDraft; version: number; restored: false | "current" | "behind" }>({
    draft,
    version: 0,
    restored: false,
  });
  const [typed, setTyped] = useState(draft);
  /** Goes up with each change; the form is read once the change has been drawn. */
  const [edits, setEdits] = useState(0);
  const [stored, setStored] = useState(draft);
  // A rejected save isn't the message the address asked for ("Saved." from the last save, say), so it goes quiet.
  const [quiet, setQuiet] = useState(false);
  const base = useRef(isNew ? "" : versionOf(draft));
  /** Versions sent whose answer hasn't come: the cake may already be one of them. */
  const unanswered = useRef<string[]>([]);
  const key = `cake-form:${slug ?? "new"}`;
  const formNow = () => {
    const form = place.current?.querySelector("form");
    return form ? new FormData(form) : null;
  };

  /** What a save is over, for the server to tell it from an old tab's. */
  function setBase(data: FormData) {
    data.set("base", base.current);
    for (const version of unanswered.current) data.append("base", version);
  }
  const letGo = useCallback(() => forget(key), [key]);
  // Pages kept from before the last save would show the cake as it was.
  const forgetPages = useCallback(
    () => router.clearCache({ filter: (m) => m.routeId.startsWith("/_shell/menu") }),
    [router],
  );

  const auto = useAutosave(
    hidden,
    async () => {
      const data = formNow();
      if (!data || !slug) throw new Error("The form isn't on the page.");
      data.set("slug", slug);
      setBase(data);
      const version = versionOnceStored({ ...draftFromForm(data), active: false });
      if (version) unanswered.current = [...unanswered.current.filter((v) => v !== version), version].slice(-20);
      return autosaveCake({ data });
    },
    (saved: ProductDraft) => {
      base.current = versionOf(saved);
      unanswered.current = [];
      setStored(saved);
      forgetPages();
    },
  );
  const { state, touch, flush, settle, resume } = auto;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `edits` is what says the form has changed.
  useEffect(() => {
    const data = edits ? formNow() : null;
    if (!data) return;
    const now = { ...draftFromForm(data), active: hidden ? false : data.get("active") === "on" };
    setTyped(now);
    keep(key, base.current, now);
    touch();
  }, [edits]);

  useEffect(() => {
    if (state.is === "saved") forget(key);
  }, [state, key]);

  useEffect(() => (hidden ? forgetPages : undefined), [hidden, forgetPages]);

  // Typing from before that never got stored is put back once the page is in the browser. A hidden cake stores it
  // straight away, unless the cake has been saved since: then it waits for her to look.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for the cake the form opened with.
  useEffect(() => {
    const kept = readKept(key, keptCake);
    if (!kept) return;
    // Duplicate starts from its own copy.
    if (copiedFrom || versionOf(kept.draft) === versionOf(draft)) return forget(key);
    const current = kept.base === base.current;
    setStart({ draft: kept.draft, version: 1, restored: current ? "current" : "behind" });
    setTyped(kept.draft);
    if (current) touch();
  }, []);

  function startAgain() {
    forget(key);
    setStart((s) => ({ draft: stored, version: s.version + 1, restored: false }));
    setTyped(stored);
  }

  const submit: Action = async (opts) => {
    await settle();
    setBase(opts.data);
    let went = false;
    try {
      const result = await action(opts);
      went = "to" in result;
      if (went) forget(key);
      return result;
    } finally {
      setQuiet(!went);
      if (!went) resume();
    }
  };
  /** Enter in a box is a habit, not a decision to put the cake on the menu. */
  function onKeyDown(event: KeyboardEvent) {
    if (hidden && event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      void flush();
    }
  }
  const at = start.draft;

  const form = (open: ReactNode) => (
    <div ref={place}>
      <ActionForm
        action={submit}
        hidden={slug ? { slug } : undefined}
        className="stack"
        guard
        flush={hidden ? flush : undefined}
        stored={state.is === "saved"}
        onLetGo={letGo}
        onEdit={() => setEdits((n) => n + 1)}
        onKeyDown={onKeyDown}
        onError={focus}
      >
        {start.restored && state.is !== "saved" ? (
          <p className="notice" role="status">
            {start.restored === "behind"
              ? "This is what you typed before, kept on this device. The cake has been saved somewhere else since, so check it first."
              : "This is what you typed before, kept on this device."}{" "}
            {hidden && start.restored === "behind" ? (
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setStart((s) => ({ ...s, restored: "current" }));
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
        <Fragment key={start.version}>
          <section className="card stack">
            <Field
              label="Name"
              name="name"
              hint={isNew ? "The web address is made from the name and can't change later." : undefined}
            >
              {(control) => <input type="text" maxLength={80} required {...control} defaultValue={at.name} />}
            </Field>
            <Field label="Collection" name="collection" className="narrow" hint="Which group it sits in on the menu.">
              {(control) => (
                <select required {...control} defaultValue={at.collection}>
                  {at.collection ? null : <option value="">Choose…</option>}
                  {Object.entries(COLLECTIONS).map(([id, c]) => (
                    <option key={id} value={id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {hidden ? null : (
              <label className="toggle">
                <input type="checkbox" name="active" defaultChecked={at.active} />
                <span>
                  Show on the menu <span className="hint">Turn off to hide it without deleting anything.</span>
                </span>
              </label>
            )}
          </section>
          <section className="card stack">
            <h2>Prices</h2>
            <p className="hint">Leave a size empty if you don't sell it.</p>
            <div className="row top">
              {SIZE_IDS.map((id) => (
                <Field key={id} label={SIZES[id].label} name={`price_${id}`} className="price">
                  {(control) => <MoneyInput control={control} defaultValue={at.prices[id]} />}
                </Field>
              ))}
            </div>
          </section>
          <section className="card stack">
            <h2>On the cake's page</h2>
            <Field label="Tagline" name="tagline" hint="One line under the name.">
              {(control) => <input type="text" maxLength={160} {...control} defaultValue={at.tagline} />}
            </Field>
            <Field label="Description" name="description">
              {(control) => <textarea rows={4} maxLength={2000} {...control} defaultValue={at.description} />}
            </Field>
            <Field label="What's inside" name="inside">
              {(control) => <textarea rows={3} maxLength={1000} {...control} defaultValue={at.inside} />}
            </Field>
            <Field label="Allergens" name="allergens">
              {(control) => <textarea rows={2} maxLength={300} {...control} defaultValue={at.allergens} />}
            </Field>
          </section>
          <section className="card stack">
            <PhotoPicker start={at.images} />
          </section>
        </Fragment>
        <div className="save-bar">
          {hidden ? (
            <SaveLine state={state} clean="Hidden. Saves as you type" />
          ) : (
            <p className="save-line">
              {isNew
                ? "Kept on this device until you add it"
                : versionOf(typed) === versionOf(draft)
                  ? "On the menu now"
                  : "Customers see this once you save"}
            </p>
          )}
          {open}
          {hidden ? (
            <button type="submit" className="btn primary" name="active" value="on">
              Put on the menu
            </button>
          ) : (
            <button type="submit" className="btn primary">
              {isNew ? "Add cake" : "Save"}
            </button>
          )}
        </div>
      </ActionForm>
    </div>
  );

  return (
    <Page flash={quiet ? null : undefined}>
      <p className="crumb">
        <Link to="/menu" activeOptions={{ exact: true }}>
          Menu
        </Link>
      </p>
      <h1>{hidden ? stored.name : title}</h1>
      {copiedFrom ? (
        <p className="lede">Copied from {copiedFrom}. Give it its own name; it stays hidden until you turn it on.</p>
      ) : null}
      <WithPreview
        of={typed}
        note={draft.active ? "with your changes" : "as it will be on the menu"}
        draw={(lib, d) => lib.cakePreview(d, settings)}
      >
        {form}
      </WithPreview>
      {slug ? (
        <section className="card stack no-print">
          <h2>More</h2>
          <p>
            <A className="btn soft" href={`/admin/menu/new?from=${slug}`}>
              Duplicate
            </A>{" "}
            <span className="hint">Starts a new hidden cake with this one's copy, prices and photos.</span>
          </p>
          {removable && "slug" in removable ? (
            <p>
              <Link className="btn danger" to="/menu/$slug/delete" params={{ slug: removable.slug }}>
                Delete this cake
              </Link>
            </p>
          ) : removable ? (
            <p className="hint">{removable.why}</p>
          ) : null}
        </section>
      ) : null}
    </Page>
  );
}
