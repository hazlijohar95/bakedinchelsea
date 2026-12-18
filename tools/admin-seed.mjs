// Sample orders, requests and pop-ups in the local database `npm run dev` uses, for trying the admin.
//   node tools/admin-seed.mjs   Replaces every order, request and pop-up in the local database with the samples.
//   PREVIEW_EMPTY=1 seeds no orders or requests, for the empty states.
// Run `npm run db:local` (or `npm run dev`) once first, so the database exists. Sign in as an address in .dev.vars's
// ADMIN_EMAILS; the sign-in link prints in the dev server's output.
import {
  addEvent,
  insertOrderIfRoom,
  insertRequest,
  listProducts,
  moveOrder,
  saveSettings,
  setDayOverride,
} from "../worker/db.js";
import { addDays, todayInMalaysia } from "../worker/domain/calendar.js";
import { emailKey } from "../worker/domain/popup.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { PAID_AFTER_CANCEL } from "../worker/orders/commands.js";
import { insertPassIfRoom, insertPopup, setPopupStatus } from "../worker/popups/store.js";
import { devDatabasePath, localD1 } from "./d1-local.mjs";

const ADMIN = "marina@example.com";

async function seed(db) {
  const now = new Date();
  const today = todayInMalaysia(now);
  const products = await listProducts(db);
  const bySlug = new Map(products.map((p) => [p.slug, p]));
  await saveSettings(db, {
    ...DEFAULT_SETTINGS,
    pickupArea: "Bangsar, Kuala Lumpur",
    pickupAddress: "12 Jalan Telawi 3, Bangsar Baru, 59100 Kuala Lumpur",
  });
  if (process.env.PREVIEW_EMPTY) return today;
  let n = 0;
  const order = async ({
    day,
    slot = "11-13",
    status,
    name,
    phone = "+60123456789",
    note = "",
    lines,
    kind = "menu",
  }) => {
    n += 1;
    const id = `BIC-${String(n).padStart(2, "0")}TEST`.slice(0, 10);
    const items = lines.map(([slug, size, qty, message = ""]) => {
      const p = bySlug.get(slug);
      const unit = (p?.prices[size] ?? 30000) + (message ? 1000 : 0);
      return {
        slug,
        name: p?.name ?? slug,
        size,
        sizeLabel: size === "8in" ? '8"' : '6"',
        qty,
        message,
        unitPriceSen: unit,
      };
    });
    const hold = new Date(now.getTime() + 25 * 60_000).toISOString();
    await insertOrderIfRoom(
      db,
      {
        id,
        accessKey: "k".repeat(24),
        kind,
        name,
        email: `${name.split(" ")[0].toLowerCase()}@example.com`,
        phone,
        note,
        pickupDate: addDays(today, day),
        pickupSlot: slot,
        cakes: items.reduce((s, i) => s + i.qty, 0),
        totalSen: items.reduce((s, i) => s + i.qty * i.unitPriceSen, 0),
        holdUntil: hold,
        requestId: null,
        lines: items,
      },
      1000,
      new Date(now.getTime() - (day < 0 ? -day + 3 : 3) * 86_400_000),
      "customer",
    );
    const path = {
      pending_payment: [],
      paid: ["paid"],
      baking: ["paid", "baking"],
      ready: ["paid", "baking", "ready"],
    };
    path.collected = [...path.ready, "collected"];
    path.cancelled = ["paid", "cancelled"];
    path.expired = ["expired"];
    let from = "pending_payment";
    for (const to of path[status]) {
      await moveOrder(db, id, [from], to, to === "paid" ? "payment" : to === "expired" ? "system" : ADMIN, now);
      from = to;
    }
  };

  await order({
    day: 0,
    status: "ready",
    name: "Aisyah Rahman",
    lines: [["triple-chocolate", "8in", 1, "Happy 30th, Sara!"]],
  });
  await order({
    day: 0,
    slot: "14-16",
    status: "baking",
    name: "Daniel Lim",
    phone: "+60198765432",
    lines: [
      ["black-forest", "6in", 1],
      ["chocolate-berries", "6in", 1, "Congrats Mei"],
    ],
  });
  await order({
    day: 0,
    slot: "16-18",
    status: "paid",
    name: "Nurul Izzati binti Mohd Kamarulzaman",
    note: "Please put the candles in a separate bag.",
    lines: [["triple-chocolate", "6in", 2]],
  });
  await order({ day: 2, status: "paid", name: "Priya Nair", lines: [["black-forest", "8in", 1, "Happy Deepavali"]] });
  await order({ day: 2, slot: "14-16", status: "paid", name: "Tan Wei Jie", lines: [["triple-chocolate", "6in", 1]] });
  await order({
    day: 2,
    slot: "16-18",
    status: "pending_payment",
    name: "Hannah Ong",
    lines: [["chocolate-berries", "8in", 1]],
  });
  await order({
    day: 3,
    status: "paid",
    name: "Farah Hassan",
    lines: [["chocolate-meringue", "6in", 1, "WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW"]],
  });
  await order({ day: 5, status: "paid", name: "Kevin Chong", lines: [["triple-chocolate", "8in", 3]] });
  await order({
    day: 6,
    status: "pending_payment",
    name: "Siti Aminah",
    lines: [["black-forest", "6in", 1, "Selamat Hari Jadi"]],
  });
  await order({ day: -1, status: "ready", name: "Jason Teoh", lines: [["triple-chocolate", "6in", 1]] });
  await order({
    day: -2,
    status: "collected",
    name: "Amelia Wong",
    lines: [["black-forest", "8in", 1, "Love you Mum"]],
  });
  await order({ day: -3, status: "cancelled", name: "Ravi Kumar", lines: [["chocolate-berries", "6in", 1]] });
  await order({ day: -6, status: "expired", name: "Grace Lee", lines: [["triple-chocolate", "8in", 1]] });

  // The states "Needs you" exists for: money for a cancelled order, a confirmation that never sent, and two orders
  // that are new today. Everything else was paid days ago.
  await addEvent(db, "BIC-12TEST", "cancelled", PAID_AFTER_CANCEL, now);
  await db
    .prepare("INSERT INTO notifications (kind, ref, recipient, sent_at) VALUES ('ops', ?, 'telegram', ?)")
    .bind("email_failed:confirmation:BIC-04TEST", now.toISOString())
    .run();
  await db
    .prepare("UPDATE orders SET paid_at = ? WHERE paid_at IS NOT NULL AND id NOT IN ('BIC-05TEST', 'BIC-08TEST')")
    .bind(new Date(now.getTime() - 3 * 86_400_000).toISOString())
    .run();

  await setDayOverride(db, addDays(today, 4), 0, "Family wedding");
  await setDayOverride(db, addDays(today, 11), 10, "Christmas rush");

  const request = (id, status, name, days, fields) =>
    insertRequest(db, {
      id,
      name,
      email: `${name.split(" ")[0].toLowerCase()}@example.com`,
      phone: "+60122223333",
      wantedDate: addDays(today, days),
      servings: "20 people",
      flavour: "Chocolate and salted caramel",
      design: "Two tiers, white buttercream with pressed flowers.\nGold lettering: Adam & Hana.",
      budget: "RM400–500",
      createdAt: new Date(now.getTime() - days * 3_600_000).toISOString(),
      ...fields,
    }).then(() =>
      status === "new" ? null : db.prepare("UPDATE custom_requests SET status = ? WHERE id = ?").bind(status, id).run(),
    );
  await request("REQ-NEW001", "new", "Hana Yusof", 12, {});
  await request("REQ-NEW002", "new", "Michael Tan", 20, {
    flavour: "",
    design: "A cake shaped like a durian.",
    budget: "",
  });
  await request("REQ-DEC001", "declined", "Lisa Ho", 2, {});
  await seedPopups(db, now);
  return today;
}

/** Two published pop-ups with passes: one opening in half an hour, for door mode, and one tomorrow. */
async function seedPopups(db, now) {
  const hour = 3_600_000;
  const quarter = 15 * 60_000;
  const myt = (ms) => `${new Date(ms + 8 * hour).toISOString().slice(0, 16)}:00+08:00`;
  const flavours = [
    { slug: "black-forest", name: "Black Forest", stock: 10 },
    { slug: "mango", name: "Mango", stock: 6 },
  ];
  const popup = async (id, title, start, venue) => {
    await insertPopup(
      db,
      id,
      {
        title,
        venue,
        area: "Bangsar",
        mapsQuery: "",
        notes: [],
        partners: [],
        cover: "",
        priceSen: 3000,
        perPersonMax: 3,
        walkinReserve: 2,
        opensAt: null,
        cutoffAt: null,
        earlyHours: 0,
        startsAt: myt(start),
        endsAt: myt(start + 3 * hour),
        windowMinutes: 0,
        windowCapacity: 0,
        flavours,
      },
      now,
    );
    await setPopupStatus(db, id, ["draft"], "published", new Date(now.getTime() - 24 * hour));
  };
  const soon = Math.ceil((now.getTime() + 30 * 60_000) / quarter) * quarter;
  await popup("bangsar-now", "Slice night at Telawi", soon, "Telawi Street Market");
  await popup("tomorrow-tiff", "Sunday slices", soon + 24 * hour, "The Row");
  let n = 0;
  const pass = async (popupId, name, phone, lines, status) => {
    n += 1;
    const id = `BIC-P${String(n).padStart(2, "0")}TST`.slice(0, 10);
    const email = `${name.split(" ")[0].toLowerCase()}@example.com`;
    await insertPassIfRoom(
      db,
      {
        id,
        accessKey: `key-${id}`,
        popupId,
        name,
        email,
        emailKey: emailKey(email),
        phone,
        pickupDate: myt(soon).slice(0, 10),
        windowId: "any",
        lines,
        slices: lines.reduce((sum, l) => sum + l.qty, 0),
        unitPriceSen: 3000,
        holdUntil: new Date(now.getTime() + hour).toISOString(),
        clientKey: null,
      },
      now,
    );
    if (status === "pending_payment") return;
    await db
      .prepare("UPDATE orders SET status = ?, paid_at = ? WHERE id = ?")
      .bind(status, now.toISOString(), id)
      .run();
  };
  const bf = (qty) => ({ slug: "black-forest", name: "Black Forest", qty });
  const mango = (qty) => ({ slug: "mango", name: "Mango", qty });
  for (const id of ["bangsar-now", "tomorrow-tiff"]) {
    await pass(id, "Aisha Rahman", "+60123456701", [bf(2)], "paid");
    await pass(id, "Fatimah Zahra", "+60123456702", [mango(1), bf(1)], "paid");
    await pass(id, "Priya Menon", "+60123456704", [bf(1)], "pending_payment");
    await pass(id, "Wei Ming Ong", "+60123456705", [bf(3)], "paid");
  }
}

/** Empty every table the samples fill. The menu (seeded by a migration) and the migrations' own record stay. */
function reset(sqlite) {
  const keep = new Set(["products", "d1_migrations"]);
  const tables = sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'",
    )
    .all()
    .map((r) => String(r.name))
    .filter((name) => !keep.has(name));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  for (const name of tables) sqlite.exec(`DELETE FROM "${name}"`);
  sqlite.exec("PRAGMA foreign_keys = ON");
}

const db = localD1(devDatabasePath());
reset(db.sqlite);
const today = await seed(db);
console.log(`Seeded the local database for ${today}. Sign in at http://localhost:4173/admin/login`);
