// The menu's loaders and actions (worker/admin/menu.js), as the admin app calls them.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addCake,
  deleteCake,
  draftFromForm,
  loadCake,
  loadDeleteCake,
  loadMenu,
  loadNewCake,
  moveCake,
  productFromDraft,
  saveCake,
  slugify,
} from "../worker/admin/menu.js";
import { getProduct, listProducts } from "../worker/db/menu.js";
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
  coverWas: p.images[0] ?? "",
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
  assert.match(clash.error, /already a cake called Black Forest/);
  assert.equal(clash.field, "name");
  assert.equal((await getProduct(h.db, "black-forest")).prices["9in"], 48000);
  const added = await addCake(h.ctx(), form({ ...fields, name: "Kaya Toast" }));
  assert.equal(to(added), "/admin/menu/kaya-toast?m=added");
  assert.deepEqual((await getProduct(h.db, "kaya-toast")).prices, { "9in": 10000 });
});

test("the photo list matches site/assets/img, so a new photo can't be forgotten", async () => {
  const { PHOTOS } = await import("../worker/admin/photos.js");
  const { photoStems } = await import("../tools/photo-stems.mjs");
  assert.deepEqual(PHOTOS, photoStems(), "run node tools/photo-stems.mjs");
});

test("a cake can't use a photo that isn't on file, and the form says which one", async () => {
  const h = adminHarness();
  const result = await addCake(h.ctx(), form(cakeForm({ photo: ["11_november17", "13_nowhere"] })));
  assert.deepEqual(result, {
    field: "images",
    error: '"13_nowhere" isn\'t in site/assets/img in both sizes. Untick it, or add the files.',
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

  await saveCake(
    h.ctx(),
    form({ ...formOf(before), photo: [before.images[1]], cover: before.images[1], coverWas: before.images[1] }),
  );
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
    error: "There's already a cake called Black Forest. Pick a different name.",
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

  assert.deepEqual((await loadCake(h.ctx(), "black-forest")).removable, { why: "To delete this cake, hide it first." });
  const refused = await deleteCake(h.ctx(), form({ slug: "black-forest" }));
  assert.equal(to(refused), "/admin/menu/black-forest/delete", "back to the confirmation, which says why");
  assert.ok(await getProduct(h.db, "black-forest"), "a cake on the menu isn't deleted");

  const bf = await getProduct(h.db, "black-forest");
  await saveCake(h.ctx(), form({ ...formOf(bf), active: "" }));
  await book(h.db, { id: "BIC-SOLD23", date: addDays(today(), 4), slot: "11-13" });
  const { removable } = await loadCake(h.ctx(), "black-forest");
  assert.ok("why" in removable);
  assert.match(removable.why, /This cake has been ordered/);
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
  h.db.sqlite.exec("INSERT INTO product_prices (slug, size, price_sen) VALUES ('black-forest', '8in', 30000)");
  const { shown } = await loadMenu(h.ctx());
  assert.ok(shown.length > 0);
  const bf = shown.find((p) => p.slug === "black-forest");
  assert.equal(bf.cover, (await getProduct(h.db, "black-forest")).images[0]);
  assert.equal(bf.prices, '8" RM300 · 9" RM480');
});

test("unticking the cover takes that photo off the cake, even one missing from disk", async () => {
  const h = adminHarness();
  const before = await getProduct(h.db, "caramel-walnut");
  const [cover, second] = before.images;
  const base = { ...formOf(before), coverWas: cover };
  await saveCake(h.ctx(), form({ ...base, photo: [second], cover }));
  assert.deepEqual((await getProduct(h.db, "caramel-walnut")).images, [second], "the next photo becomes the cover");

  await saveCake(h.ctx(), form({ ...base, coverWas: second, photo: [second], cover: "01_december01" }));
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
  const rejected = form({ ...formOf(stale), coverWas: "13_nowhere" });
  const refused = await saveCake(h.ctx(), rejected);
  assert.equal("field" in refused && refused.field, "images");
  assert.equal(draftFromForm(rejected).images[0], "13_nowhere", "the page redraws the cover she sent");
  const fixed = await saveCake(
    h.ctx(),
    form({ ...formOf(stale), photo: [second], cover: "13_nowhere", coverWas: "13_nowhere" }),
  );
  assert.equal(to(fixed), "/admin/menu/caramel-walnut?m=saved");
  assert.deepEqual((await getProduct(h.db, "caramel-walnut")).images, [second]);

  await saveCake(h.ctx(), form({ ...formOf(stale), photo: [], cover: second, coverWas: second }));
  assert.deepEqual((await getProduct(h.db, "caramel-walnut")).images, [], "a hidden cake can have no photos");
});

test("every seeded cake's photos are on file, so each can be saved as it is", async () => {
  const { PHOTOS } = await import("../worker/admin/photos.js");
  const h = adminHarness();
  for (const p of await listProducts(h.db, { includeHidden: true }))
    for (const stem of p.images) assert.ok(PHOTOS.includes(stem), stem);
});
