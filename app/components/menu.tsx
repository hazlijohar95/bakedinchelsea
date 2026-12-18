// The menu's pieces: a cake's photo thumbnail, the photo picker, and the add and edit form both pages share.

import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { FormError } from "../../worker/admin/app.js";
import { draftFromForm, ON_FILE, type ProductDraft, type Removable, SIZE_IDS } from "../../worker/admin/menu.js";
import { PHOTOS } from "../../worker/admin/photos.js";
import { photoLabel } from "../../worker/admin/ui.js";
import { COLLECTIONS, SIZES } from "../../worker/domain/catalog.js";
import { type Action, ActionForm, Field, MoneyInput, useFormError } from "./forms";
import { Page } from "./Page";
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
 * The cake's photos as tiles, in their order, then every other photo on file folded away. Saving untouched keeps the
 * photos and their order. A photo the cake uses that isn't on file shows as missing, ticked, until she unticks it.
 */
function PhotoPicker({ images }: { images: string[] }) {
  const error = useFormError();
  const bad = error?.field === "images";
  const rest = PHOTOS.filter((s) => !images.includes(s));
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
            defaultChecked={images.includes(stem)}
          />{" "}
          Use<span className="sr-only"> {photoLabel(stem)}</span>
        </label>
        <label>
          <input type="radio" name="cover" value={stem} defaultChecked={images[0] === stem} /> Cover
          <span className="sr-only"> {photoLabel(stem)}</span>
        </label>
      </li>
    );
  };
  return (
    <fieldset className="field" aria-describedby={`h-images${bad ? " e-images" : ""}`}>
      <legend>Photos</legend>
      {/* A radio can't be cleared: the cover it was shown with, with its tick removed, is a photo taken off. */}
      <input type="hidden" name="coverWas" value={images[0] ?? ""} />
      <p className="hint" id="h-images">
        Tick the photos to use and choose one as the cover.
      </p>
      {bad ? (
        <p className="field-error" id="e-images">
          {error.error}
        </p>
      ) : null}
      {images.length ? <ul className="setup-photos">{images.map((s, i) => tile(s, i === 0))}</ul> : null}
      <details className="setup-library" open={images.length === 0 || undefined}>
        <summary>
          {images.length ? "More photos" : "Choose photos"} <span className="muted">{rest.length}</span>
        </summary>
        <ul className="setup-photos">{rest.map((s, i) => tile(s, i === 0 && images.length === 0))}</ul>
      </details>
    </fieldset>
  );
}

type ProductFormProps = {
  draft: ProductDraft;
  title: string;
  action: Action;
  /** The cake being edited; absent when adding one. */
  slug?: string;
  removable?: Removable;
  /** Duplicate's source cake, by name. */
  copiedFrom?: string | null;
};

/** The page for adding a cake, or editing one. */
export function ProductForm({ draft, title, action, slug, removable, copiedFrom }: ProductFormProps) {
  const isNew = slug === undefined;
  const focus = useFocusField();
  // After a save the photos are drawn as she sent them, as the page always has, so the cover she picked stays the
  // cover and unticking it afterwards still takes it off.
  const [photos, setPhotos] = useState({ images: draft.images, version: 0 });
  // A rejected save isn't the message the address asked for ("Saved." from the last save, say), so it goes quiet.
  const [quiet, setQuiet] = useState(false);
  const submit: Action = async (opts) => {
    const result = await action(opts);
    setPhotos((p) => ({ images: draftFromForm(opts.data).images, version: p.version + 1 }));
    setQuiet(!("to" in result));
    return result;
  };
  return (
    <Page flash={quiet ? null : undefined}>
      <p className="crumb">
        <Link to="/menu" activeOptions={{ exact: true }}>
          Menu
        </Link>
      </p>
      <h1>{title}</h1>
      {copiedFrom ? (
        <p className="lede">Copied from {copiedFrom}. Give it its own name; it stays hidden until you turn it on.</p>
      ) : null}
      <ActionForm action={submit} hidden={slug ? { slug } : undefined} className="stack" guard onError={focus}>
        <section className="card stack">
          <Field
            label="Name"
            name="name"
            hint={isNew ? "The web address is made from the name and can't change later." : undefined}
          >
            {(control) => <input type="text" maxLength={80} required {...control} defaultValue={draft.name} />}
          </Field>
          <Field label="Collection" name="collection" className="narrow" hint="Which group it sits in on the menu.">
            {(control) => (
              <select required {...control} defaultValue={draft.collection}>
                {draft.collection ? null : <option value="">Choose…</option>}
                {Object.entries(COLLECTIONS).map(([id, c]) => (
                  <option key={id} value={id}>
                    {c.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <label className="toggle">
            <input type="checkbox" name="active" defaultChecked={draft.active} />
            <span>
              Show on the menu <span className="hint">Turn off to hide it without deleting anything.</span>
            </span>
          </label>
        </section>
        <section className="card stack">
          <h2>Prices</h2>
          <p className="hint">Leave a size empty if you don't sell it.</p>
          <div className="row top">
            {SIZE_IDS.map((id) => (
              <Field key={id} label={SIZES[id].label} name={`price_${id}`} className="price">
                {(control) => <MoneyInput control={control} defaultValue={draft.prices[id]} />}
              </Field>
            ))}
          </div>
        </section>
        <section className="card stack">
          <h2>On the cake's page</h2>
          <Field label="Tagline" name="tagline" hint="One line under the name.">
            {(control) => <input type="text" maxLength={160} {...control} defaultValue={draft.tagline} />}
          </Field>
          <Field label="Description" name="description">
            {(control) => <textarea rows={4} maxLength={2000} {...control} defaultValue={draft.description} />}
          </Field>
          <Field label="What's inside" name="inside">
            {(control) => <textarea rows={3} maxLength={1000} {...control} defaultValue={draft.inside} />}
          </Field>
          <Field label="Allergens" name="allergens">
            {(control) => <textarea rows={2} maxLength={300} {...control} defaultValue={draft.allergens} />}
          </Field>
        </section>
        <section className="card stack">
          <PhotoPicker key={photos.version} images={photos.images} />
        </section>
        <div className="save-bar">
          <button type="submit" className="btn primary big">
            {isNew ? "Add cake" : "Save"}
          </button>
        </div>
      </ActionForm>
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
