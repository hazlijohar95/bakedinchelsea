// The menu's loaders and actions (worker/admin/menu.js), as the admin app calls them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { keptCake, makeCover, tickPhoto } from "../app/lib/cake-form.js";
import {
  addCake,
  autosaveCake,
  deleteCake,
  hideCake,
  loadCake,
  loadDeleteCake,
  loadMenu,
  loadNewCake,
  moveCake,
  saveCake,
  slugify,
} from "../worker/admin/menu.js";
import { draftFromForm, productFromDraft, versionOf, versionOnceStored } from "../worker/admin/shared/menu.js";
import { getProduct, listProducts, saveHiddenProduct } from "../worker/db/menu.js";
import { insertOrderIfRoom } from "../worker/db/orders.js";
import { addDays, todayInMalaysia } from "../worker/domain/dates.js";
import { adminHarness, form, landed } from "./support/admin.js";

const today = () => todayInMalaysia(new Date());

/** A stored cake as its edit form would post it. */
const formOf = (p) => ({
  slug: p.slug,
  name: p.name,
  tagline: p.tagline,
  description: p.description,
  inside: p.inside,
  allergens: p.allergens,
  collection: p.collection,
  photo: p.images,
  cover: p.images[0] ?? "",
  price_9in: p.prices["9in"] === undefined ? "" : String(p.prices["9in"] / 100),
  price_8in: p.prices["8in"] === undefined ? "" : String(p.prices["8in"] / 100),
  active: p.active ? "on" : "",
});

const cakeForm = (over = {}) => ({
  name: "Kaya Toast",
  collection: "caramel",
  photo: "11_november17",
  cover: "11_november17",
  price_9in: "120",
  price_8in: "",
  active: "on",
  ...over,
});

/** Where an action sent her, as path, query and hash. */
const to = (result) => {
  const url = landed(result);
  return `${url.pathname}${url.search}${url.hash}`;
};

/** A paid order for a Black Forest, straight into the database. */
async function book(db, { id, date, slot }) {
  const lines = [
    { slug: "black-forest", name: "Black Forest", size: "8in", sizeLabel: '8"', qty: 1, message: "", unitPriceSen: 1 },
  ];
  await insertOrderIfRoom(
    db,
    {
      id,
      accessKey: "k",
      kind: "menu",
      name: `Customer ${id}`,
      email: "c@example.com",
      phone: "+60123456789",
      note: "",
      pickupDate: date,
      pickupSlot: slot,
      pickupSlotLabel: null,
      cakes: 1,
      totalSen: 1,
      holdUntil: new Date(Date.now() + 60_000).toISOString(),
      requestId: null,
      clientKey: null,
      lines,
    },
    100,
    new Date(),
    "customer",
  );
  await db.prepare("UPDATE orders SET status = 'paid' WHERE id = ?").bind(id).run();
}

const draft = (over = {}) => ({
  name: "Mango Sticky Rice",
  tagline: "",
  description: "",
  inside: "",
  allergens: "",
  collection: "fruit",
  images: ["05_december01", "06_december01"],
  prices: { "9in": "168.50", "8in": "" },
  active: true,
  ...over,
});

test("a product draft becomes a product; an empty price means that size isn't sold", () => {
  const result = productFromDraft(draft(), "mango-sticky-rice", 5);
  assert.ok(result.ok);
  assert.deepEqual(result.product.prices, { "9in": 16850 });
  assert.deepEqual(result.product.images, ["05_december01", "06_december01"]);
  assert.equal(productFromDraft(draft({ prices: { "9in": "abc", "8in": "" } }), "x", 1).ok, false);
  assert.equal(
    productFromDraft(draft({ prices: { "9in": "", "8in": "" } }), "x", 1).ok,
    false,
    "shown cakes need a price",
  );
  assert.equal(productFromDraft(draft({ prices: { "9in": "", "8in": "" }, active: false }), "x", 1).ok, true);
  assert.equal(productFromDraft(draft({ collection: "savoury" }), "x", 1).ok, false);
  assert.equal(productFromDraft(draft({ images: ["../../etc/passwd"] }), "x", 1).ok, false);
});

test("slugs come from the name", () => {
  assert.equal(slugify("Mango & Passionfruit!"), "mango-passionfruit");
  assert.equal(slugify("  Crème Brûlée  "), "creme-brulee");
  assert.equal(slugify("!!!"), "");
});

test("adding a cake never overwrites an existing one", async () => {
  const h = adminHarness();
  const fields = {
    name: "Black Forest",
    collection: "chocolate",
    photo: "11_november17",
    price_9in: "100",
    price_8in: "",
    active: "on",
  };
  const clash = await addCake(h.ctx(), form(fields));
  assert.ok("error" in clash);
  assert.match(clash.error, /named Black Forest already exists/);
  assert.equal(clash.field, "name");
  assert.equal((await getProduct(h.db, "black-forest")).prices["9in"], 48000);
  const added = await addCake(h.ctx(), form({ ...fields, name: "Kaya Toast" }));
  assert.equal(to(added), "/admin/menu/kaya-toast?m=added");
  assert.deepEqual((await getProduct(h.db, "kaya-toast")).prices, { "9in": 10000 });
});

test("the photo list matches site/assets/img, so a new photo can't be forgotten", async () => {
  const { PHOTOS } = await import("../worker/admin/shared/photos.js");
  const { photoStems } = await import("../tools/photo-stems.mjs");
  assert.deepEqual(PHOTOS, photoStems(), "run node tools/photo-stems.mjs");
});

test("a cake can't use a photo that isn't on file, and the form says which one", async () => {
  const h = adminHarness();
  const result = await addCake(h.ctx(), form(cakeForm({ photo: ["11_november17", "13_nowhere"] })));
  assert.deepEqual(result, {
    field: "images",
    error: '"13_nowhere" isn\'t in site/assets/img in both sizes. Deselect it, or add the files.',
  });
  assert.equal(await getProduct(h.db, "kaya-toast"), null);
});

test("the edit form shows the cake's photos and saving untouched keeps the photos and their order", async () => {
  const h = adminHarness();
  const before = await getProduct(h.db, "caramel-walnut");
  const v = await loadCake(h.ctx(), "caramel-walnut");
  assert.deepEqual(v.draft.images, before.images, "ticked, cover first");

  const saved = await saveCake(h.ctx(), form(formOf(before)));
  assert.equal(to(saved), "/admin/menu/caramel-walnut?m=saved", "back on the cake, with Saved.");
  assert.deepEqual((await getProduct(h.db, "caramel-walnut")).images, before.images);

  await saveCake(h.ctx(), form({ ...formOf(before), photo: [before.images[1]], cover: before.images[1] }));
  assert.deepEqual((await getProduct(h.db, "caramel-walnut")).images, [before.images[1]]);
});

test("names without Latin letters, the name New, and repeated names each get a fitting answer", async () => {
  const h = adminHarness();
  assert.equal(to(await addCake(h.ctx(), form(cakeForm({ name: "芒果蛋糕" })))), "/admin/menu/cake?m=added");
  assert.equal((await getProduct(h.db, "cake")).name, "芒果蛋糕");
  assert.equal(to(await addCake(h.ctx(), form(cakeForm({ name: "草莓蛋糕" })))), "/admin/menu/cake-2?m=added");
  assert.equal(to(await addCake(h.ctx(), form(cakeForm({ name: "New" })))), "/admin/menu/new-cake?m=added");
  assert.deepEqual(await addCake(h.ctx(), form(cakeForm({ name: "  black forest " }))), {
    field: "name",
    error: "A cake named Black Forest already exists. Enter a different name.",
  });
});

test("a hidden cake is saved as hidden, not added to the menu, and lands on its own page", async () => {
  const h = adminHarness();
  const hidden = await addCake(h.ctx(), form(cakeForm({ active: "" })));
  assert.equal(to(hidden), "/admin/menu/kaya-toast?m=added_hidden");
  assert.equal((await getProduct(h.db, "kaya-toast")).active, false);
  const menu = await loadMenu(h.ctx());
  assert.ok(menu.hidden.some((p) => p.slug === "kaya-toast"));
  assert.ok(!menu.shown.some((p) => p.slug === "kaya-toast"));
});

test("the arrows on the menu list reorder what customers see", async () => {
  const h = adminHarness();
  const order = async () =>
    (await listProducts(h.db, { includeHidden: true })).filter((p) => p.active).map((p) => p.slug);
  const before = await order();
  assert.deepEqual(
    (await loadMenu(h.ctx())).shown.map((p) => p.slug),
    before,
    "the list shows the cakes in the order customers see them",
  );
  const moved = await moveCake(h.ctx(), form({ slug: before[1], dir: "up" }));
  assert.equal(to(moved), `/admin/menu#p-${before[1]}`);
  assert.deepEqual(await order(), [before[1], before[0], ...before.slice(2)]);
  await moveCake(h.ctx(), form({ slug: before.at(-1), dir: "down" }));
  assert.deepEqual((await order()).at(-1), before.at(-1), "the last cake stays last");
  await moveCake(h.ctx(), form({ slug: before.at(-1), dir: "top" }));
  assert.deepEqual(await order(), [before.at(-1), before[1], before[0], ...before.slice(2, -1)], "straight to the top");
  await moveCake(h.ctx(), form({ slug: before[1], dir: "top" }));
  await saveCake(h.ctx(), form(formOf(await getProduct(h.db, before[1]))));
  assert.equal((await order())[0], before[1], "saving a cake keeps its place");
});

test("a hidden cake nobody ordered can be deleted after a confirmation; others can't", async () => {
  const h = adminHarness();
  await addCake(h.ctx(), form(cakeForm({ active: "" })));
  assert.deepEqual((await loadCake(h.ctx(), "kaya-toast")).removable, { slug: "kaya-toast" });
  assert.deepEqual((await loadDeleteCake(h.ctx(), "kaya-toast")).removable, { slug: "kaya-toast" });
  assert.ok(await getProduct(h.db, "kaya-toast"), "the confirmation page changes nothing");
  const deleted = await deleteCake(h.ctx(), form({ slug: "kaya-toast" }));
  assert.equal(to(deleted), "/admin/menu?m=cake_deleted");
  assert.equal(await getProduct(h.db, "kaya-toast"), null);

  assert.deepEqual((await loadCake(h.ctx(), "black-forest")).removable, { why: "Hide this cake before deleting it." });
  const refused = await deleteCake(h.ctx(), form({ slug: "black-forest" }));
  assert.equal(to(refused), "/admin/menu/black-forest/delete", "back to the confirmation, which says why");
  assert.ok(await getProduct(h.db, "black-forest"), "a cake on the menu isn't deleted");

  assert.equal((await loadDeleteCake(h.ctx(), "black-forest")).shown, true, "so the page offers to hide it");
  const bf = await getProduct(h.db, "black-forest");
  assert.equal(
    to(await hideCake(h.ctx(), form({ slug: "black-forest" }))),
    "/admin/menu/black-forest/delete?m=cake_hidden",
  );
  assert.deepEqual(await getProduct(h.db, "black-forest"), { ...bf, active: false }, "only hidden");
  await book(h.db, { id: "BIC-SOLD23", date: addDays(today(), 4), slot: "11-13" });
  const { removable } = await loadCake(h.ctx(), "black-forest");
  assert.ok("why" in removable);
  assert.match(removable.why, /This cake has existing orders/);
  await deleteCake(h.ctx(), form({ slug: "black-forest" }));
  assert.ok(await getProduct(h.db, "black-forest"), "a cake that was sold stays");
});

test("a cake that isn't there is nobody's page, and its actions go somewhere harmless", async () => {
  const h = adminHarness();
  assert.equal(await loadCake(h.ctx(), "nope"), null);
  assert.equal(await loadDeleteCake(h.ctx(), "nope"), null);
  assert.equal(to(await saveCake(h.ctx(), form(cakeForm({ slug: "nope" })))), "/admin/menu/nope");
  assert.equal(await getProduct(h.db, "nope"), null, "saving a missing cake doesn't create it");
  assert.equal(to(await saveCake(h.ctx(), form(cakeForm({ slug: "../x" })))), "/admin/menu");
  assert.equal(to(await moveCake(h.ctx(), form({ slug: "nope", dir: "up" }))), "/admin/menu");
  assert.equal(to(await deleteCake(h.ctx(), form({ slug: "Bad Slug" }))), "/admin/menu");
});

test("Duplicate starts a new hidden cake with the copy, prices and photos filled in", async () => {
  const h = adminHarness();
  const bf = await getProduct(h.db, "black-forest");
  const v = await loadNewCake(h.ctx(), "black-forest");
  assert.equal(v.copiedFrom, "Black Forest");
  assert.equal(v.draft.name, "");
  assert.equal(v.draft.prices["9in"], String(bf.prices["9in"] / 100));
  assert.equal(v.draft.images[0], bf.images[0], "the same cover");
  assert.equal(v.draft.active, false);
  assert.deepEqual(await loadNewCake(h.ctx(), "nope"), await loadNewCake(h.ctx()), "an unknown source starts blank");
  assert.equal((await loadNewCake(h.ctx())).copiedFrom, null);
});

test("menu rows carry their cover photo and their prices", async () => {
  const h = adminHarness();
  await h.db.prepare("INSERT INTO product_prices (slug, size, price_sen) VALUES ('black-forest', '8in', 30000)").run();
  const { shown } = await loadMenu(h.ctx());
  assert.ok(shown.length > 0);
  const bf = shown.find((p) => p.slug === "black-forest");
  assert.equal(bf.cover, (await getProduct(h.db, "black-forest")).images[0]);
  assert.equal(bf.prices, '8" RM300, 9" RM480');
});

test("unticking the cover takes that photo off the cake, even one missing from disk", async () => {
  const h = adminHarness();
  const before = await getProduct(h.db, "caramel-walnut");
  const [cover, second] = before.images;
  const base = formOf(before);
  await saveCake(h.ctx(), form({ ...base, photo: [second], cover: tickPhoto(before.images, cover, false)[0] }));
  assert.deepEqual((await getProduct(h.db, "caramel-walnut")).images, [second], "the next photo becomes the cover");

  await saveCake(h.ctx(), form({ ...base, photo: [second], cover: "01_december01" }));
  assert.deepEqual(
    (await getProduct(h.db, "caramel-walnut")).images,
    ["01_december01", second],
    "choosing Cover on an unticked photo uses it",
  );

  await h.db
    .prepare("UPDATE products SET images = ?, active = 0 WHERE slug = 'caramel-walnut'")
    .bind(JSON.stringify(["13_nowhere", second]))
    .run();
  const stale = await getProduct(h.db, "caramel-walnut");
  assert.deepEqual((await loadCake(h.ctx(), "caramel-walnut")).draft.images, ["13_nowhere", second]);
  const rejected = form(formOf(stale));
  const refused = await saveCake(h.ctx(), rejected);
  assert.equal("field" in refused && refused.field, "images");
  assert.equal(draftFromForm(rejected).images[0], "13_nowhere", "the page redraws the cover she sent");
  const fixed = await saveCake(h.ctx(), form({ ...formOf(stale), photo: [second], cover: second }));
  assert.equal(to(fixed), "/admin/menu/caramel-walnut?m=saved");
  assert.deepEqual((await getProduct(h.db, "caramel-walnut")).images, [second]);

  await saveCake(h.ctx(), form({ ...formOf(stale), photo: [], cover: "" }));
  assert.deepEqual((await getProduct(h.db, "caramel-walnut")).images, [], "a hidden cake can have no photos");
});

test("every seeded cake's photos are on file, so each can be saved as it is", async () => {
  const { PHOTOS } = await import("../worker/admin/shared/photos.js");
  const h = adminHarness();
  for (const p of await listProducts(h.db, { includeHidden: true }))
    for (const stem of p.images) assert.ok(PHOTOS.includes(stem), stem);
});

test("a hidden cake saves as she types; one on the menu doesn't", async () => {
  const h = adminHarness();
  await h.db.prepare("UPDATE products SET active = 0 WHERE slug = 'caramel-walnut'").run();
  const before = await getProduct(h.db, "caramel-walnut");
  const { draft } = await loadCake(h.ctx(), "caramel-walnut");
  const first = await autosaveCake(
    h.ctx(),
    form({ ...formOf(before), tagline: "New line", active: "on", base: versionOf(draft) }),
  );
  assert.ok("saved" in first);
  assert.equal(first.saved.tagline, "New line");
  assert.equal((await getProduct(h.db, "caramel-walnut")).active, false, "typing never puts it on the menu");

  const again = await autosaveCake(h.ctx(), form({ ...formOf(before), tagline: "New line", base: versionOf(draft) }));
  assert.ok("saved" in again, "a retry of a save that got through isn't a conflict");
  const other = await autosaveCake(h.ctx(), form({ ...formOf(before), tagline: "Old tab", base: versionOf(draft) }));
  assert.match(other.error, /updated elsewhere/);
  assert.equal((await getProduct(h.db, "caramel-walnut")).tagline, "New line");

  // Two saves whose answers never came: the cake is the first of them, and the editor knows only the version before.
  const lost = form({ ...formOf(before), tagline: "Typed on", base: versionOf(draft) });
  lost.append("base", versionOnceStored({ ...draft, tagline: "New line" }) ?? "");
  lost.append("base", versionOnceStored({ ...draft, tagline: "Never arrived" }) ?? "");
  assert.ok("saved" in (await autosaveCake(h.ctx(), lost)), "her own save isn't a conflict");
  assert.equal((await getProduct(h.db, "caramel-walnut")).tagline, "Typed on");

  const now = versionOf((await loadCake(h.ctx(), "caramel-walnut")).draft);
  const bad = await autosaveCake(h.ctx(), form({ ...formOf(before), price_9in: "lots", base: now }));
  assert.equal(bad.field, "price_9in");
  const shown = await getProduct(h.db, "black-forest");
  assert.match((await autosaveCake(h.ctx(), form(formOf(shown)))).error, /has been published/);
  assert.match((await autosaveCake(h.ctx(), form({ ...formOf(shown), slug: "nope" }))).error, /deleted/);
});

test("a save sent as she types can't take a cake off the menu, or bring a deleted one back", async () => {
  const h = adminHarness();
  const shown = await getProduct(h.db, "black-forest");
  assert.equal(await saveHiddenProduct(h.db, { ...shown, active: false, tagline: "Late", prices: {} }), false);
  assert.deepEqual(await getProduct(h.db, "black-forest"), shown);
  assert.equal(await saveHiddenProduct(h.db, { ...shown, slug: "deleted", active: false }), false);
  assert.equal(await getProduct(h.db, "deleted"), null);
});

test("a cake saved in another tab isn't overwritten, and putting one on the menu says so", async () => {
  const h = adminHarness();
  const before = await getProduct(h.db, "black-forest");
  const base = versionOf((await loadCake(h.ctx(), "black-forest")).draft);
  await saveCake(h.ctx(), form({ ...formOf(before), tagline: "First tab", base }));
  const second = await saveCake(h.ctx(), form({ ...formOf(before), price_9in: "1", base }));
  assert.match(second.error, /updated elsewhere/);
  assert.equal((await getProduct(h.db, "black-forest")).tagline, "First tab");

  await h.db.prepare("UPDATE products SET active = 0 WHERE slug = 'black-forest'").run();
  assert.equal(to(await saveCake(h.ctx(), form(formOf(before)))), "/admin/menu/black-forest?m=added");
});

test("a cake shown without a price is flagged, since the shop leaves it out", async () => {
  const h = adminHarness();
  await h.db.prepare("DELETE FROM product_prices WHERE slug = 'black-forest'").run();
  const { shown } = await loadMenu(h.ctx());
  assert.deepEqual(
    shown.filter((p) => p.unsold).map((p) => p.slug),
    ["black-forest"],
  );
});

test("photos: the first is the cover, and typing kept on the device is checked before it's used", async () => {
  assert.deepEqual(tickPhoto(["a", "b"], "c", true), ["a", "b", "c"]);
  assert.deepEqual(tickPhoto(["a", "b"], "a", false), ["b"], "the next photo becomes the cover");
  assert.deepEqual(makeCover(["a", "b"], "b"), ["b", "a"]);
  assert.deepEqual(makeCover([], "b"), ["b"]);
  const { draft } = await loadCake(adminHarness().ctx(), "black-forest");
  assert.deepEqual(keptCake(JSON.parse(JSON.stringify(draft))), draft);
  for (const bad of [null, "x", { ...draft, images: [1] }, { ...draft, prices: {} }, { ...draft, name: 3 }])
    assert.equal(keptCake(bad), null);
});
