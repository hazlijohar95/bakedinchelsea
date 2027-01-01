// Sample orders, requests and pop-ups in the local database `npm run dev` uses, for trying the admin.
//   node tools/admin-seed.mjs   Replaces every order, request and pop-up in the local database with the samples.
//   PREVIEW_EMPTY=1 seeds no orders or requests, for the empty states.
// Run it while `npm run dev` is running, since that holds the database. Sign in as an address in .dev.vars's
// ADMIN_EMAILS; the sign-in link prints in the dev server's output.

import { issueCode, SESSION_TTL_MS } from "../worker/account/session.js";
import { database } from "../worker/database.js";
import { insertSession, saveDetails } from "../worker/db/accounts.js";
import { setDayOverride } from "../worker/db/calendar.js";
import { claim } from "../worker/db/ledger.js";
import { listProducts } from "../worker/db/menu.js";
import { addOccasion } from "../worker/db/occasions.js";
import { addEvent, insertOrderIfRoom, moveOrder } from "../worker/db/orders.js";
import { insertPassIfRoom } from "../worker/db/passes.js";
import { insertPopup, setPopupStatus } from "../worker/db/popups.js";
import { insertPriorityEntry, priorityRef } from "../worker/db/priority.js";
import { insertRequest } from "../worker/db/requests.js";
import { saveSettings } from "../worker/db/settings.js";
import { confirmEntry, insertWaitlist, inviteEntries, joinWaitlist, setPick } from "../worker/db/waitlist.js";
import { addDays, todayInMalaysia } from "../worker/domain/dates.js";
import { PAID_AFTER_CANCEL } from "../worker/domain/order.js";
import { emailKey } from "../worker/domain/popup.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { DEV_URL } from "./local-db.mjs";

const ADMIN = "marina@example.com";

async function seed(db) {
  const now = new Date();
  const today = todayInMalaysia(now);
  const products = await listProducts(db);
  const bySlug = new Map(products.map((p) => [p.slug, p]));
  await saveSettings(db, {
    ...DEFAULT_SETTINGS,
    cakeOrders: "open",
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
        sizeLabel: size === "8in" ? '8"' : '9"',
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
      ["black-forest", "9in", 1],
      ["chocolate-berries", "9in", 1, "Congrats Mei"],
    ],
  });
  await order({
    day: 0,
    slot: "16-18",
    status: "paid",
    name: "Nurul Izzati binti Mohd Kamarulzaman",
    note: "Please put the candles in a separate bag.",
    lines: [["triple-chocolate", "9in", 2]],
  });
  await order({ day: 2, status: "paid", name: "Priya Nair", lines: [["black-forest", "8in", 1, "Happy Deepavali"]] });
  await order({ day: 2, slot: "14-16", status: "paid", name: "Tan Wei Jie", lines: [["triple-chocolate", "9in", 1]] });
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
    lines: [["chocolate-meringue", "9in", 1, "WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW"]],
  });
  await order({ day: 5, status: "paid", name: "Kevin Chong", lines: [["triple-chocolate", "8in", 3]] });
  await order({
    day: 6,
    status: "pending_payment",
    name: "Siti Aminah",
    lines: [["black-forest", "9in", 1, "Selamat Hari Jadi"]],
  });
  await order({ day: -1, status: "ready", name: "Jason Teoh", lines: [["triple-chocolate", "9in", 1]] });
  await order({
    day: -2,
    status: "collected",
    name: "Amelia Wong",
    lines: [["black-forest", "8in", 1, "Love you Mum"]],
  });
  await order({ day: -3, status: "cancelled", name: "Ravi Kumar", lines: [["chocolate-berries", "9in", 1]] });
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
  await seedWaitlist(db, now);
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
        listReserve: 0,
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

/** People on the priority list emailed yesterday and waitlist invitees emailed this morning, and those who then bought. */
async function seedSales(db, now) {
  const ago = (minutes) => new Date(now.getTime() - minutes * 60_000);
  const places = [];
  for (let i = 0; i < 20; i++) {
    const email = `listed${i}@example.com`;
    const id = await insertPriorityEntry(db, { name: `Listed ${i + 1}`, phone: "", email, note: "" }, ago(1500));
    await claim(db, { kind: "priority_open", ref: priorityRef(id, "popup-02"), recipient: email }, ago(1440));
    places.push({ id, email });
  }
  const invited = await db
    .prepare("SELECT id, email, waitlist_entry_id FROM priority_list WHERE popup_id = ?")
    .bind("popup-02")
    .all();
  for (const r of invited.results)
    await claim(db, { kind: "waitlist_invite", ref: r.waitlist_entry_id, recipient: r.email }, ago(180));
  // Who bought, and how many minutes ago: most within a few hours of the email, and some the next day.
  const bought = [1436, 1420, 1395, 1350, 1290, 1200, 900, 620, 300].map((minutes, i) => ({ ...places[i], minutes }));
  bought.push({ ...invited.results[0], minutes: 172 });
  for (const [i, b] of bought.entries()) {
    const id = `BIC-S${String(i).padStart(2, "0")}TST`;
    const pass = {
      id,
      accessKey: `key-${id}`,
      popupId: "popup-02",
      name: `Buyer ${i + 1}`,
      email: b.email,
      emailKey: emailKey(b.email),
      phone: `+6013${5550000 + i}`,
      pickupDate: todayInMalaysia(now),
      windowId: "any",
      lines: [{ slug: "black-forest", name: "Black Forest", qty: 1 + (i % 2) }],
      slices: 1 + (i % 2),
      unitPriceSen: 3000,
      holdUntil: new Date(now.getTime() + 3_600_000).toISOString(),
      clientKey: null,
      priorityId: b.id,
    };
    if (!(await insertPassIfRoom(db, pass, now))) throw new Error(`no room for the sample pass ${id}`);
    await db
      .prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?")
      .bind(ago(b.minutes).toISOString(), id)
      .run();
  }
}

/**
 * The waitlist, open now, inviting to a pop-up whose early access is open: 36 signups with a spread of answers, a few
 * confirmed, shortlisted or set aside, one from the priority list, two already invited, and two who brought friends.
 */
async function seedWaitlist(db, now) {
  const hour = 3_600_000;
  const day = 24 * hour;
  const myt = (ms) => `${new Date(ms + 8 * hour).toISOString().slice(0, 16)}:00+08:00`;
  const start = Math.ceil((now.getTime() + 6 * day) / hour) * hour;
  await insertPopup(
    db,
    "popup-02",
    {
      title: "Pop-up №2",
      venue: "Paolo Paolo @ The Five",
      area: "Damansara Heights, Kuala Lumpur",
      mapsQuery: "",
      notes: [],
      partners: [],
      cover: "",
      priceSen: 3000,
      perPersonMax: 4,
      walkinReserve: 10,
      listReserve: 0,
      opensAt: myt(Math.ceil((now.getTime() + 2 * day) / hour) * hour),
      cutoffAt: null,
      earlyHours: 72,
      startsAt: myt(start),
      endsAt: myt(start + 3 * hour),
      windowMinutes: 0,
      windowCapacity: 0,
      flavours: [
        { slug: "black-forest", name: "Black Forest", stock: 40 },
        { slug: "mango", name: "Mango & Cream", stock: 30 },
        { slug: "pistachio", name: "Pistachio Rose", stock: 20 },
      ],
    },
    now,
  );
  await setPopupStatus(db, "popup-02", ["draft"], "published", now);
  await insertWaitlist(
    db,
    "waitlist-01",
    {
      title: "Pop-up №2",
      opensAt: myt(now.getTime() - 3 * day),
      closesAt: myt(now.getTime() + 4 * day),
      popupId: "popup-02",
      flavours: ["Black Forest", "Mango & Cream", "Pistachio Rose"],
    },
    now,
  );
  await insertPriorityEntry(db, { name: "Nadia Zain", phone: "+60111111111", email: "", note: "Pop-up №1 sheet" }, now);
  await insertPriorityEntry(
    db,
    { name: "Omar Aziz", phone: "+60133333333", email: "omar@example.com", note: "Pop-up №1 sheet" },
    now,
  );
  const why = [
    "",
    "My mum's 60th is the week after and she still talks about the black forest from the first pop-up.",
    "Missed the first one by ten minutes. Never again.",
    "Pistachio!",
    "My daughter and I make a morning of it whenever you pop up. It's become our thing.",
    "",
    "Saw it on Threads and my whole office wants to come.",
  ];
  const first = ["Aisha", "Ben", "Cara", "Daniel", "Elena", "Farah", "Gwen", "Hafiz", "Iris", "Jun", "Kavya", "Liyana"];
  const last = ["Rahman", "Tan", "Lim"];
  const been = ["popup", "cake", "both", "new"];
  const flavours = [["Black Forest"], ["Mango & Cream", "Black Forest"], ["Pistachio Rose"], ["Surprise me"]];
  const sources = ["instagram", "threads", "friend", "popup", ""];
  const ids = [];
  /** In their referral links. */
  const codes = [];
  for (let i = 0; i < 36; i++) {
    const name = i === 5 ? "Nadia Zain" : `${first[i % 12]} ${last[Math.floor(i / 12)]}`;
    const phone = i === 5 ? "+60111111111" : `+6012${String(3400000 + i).padStart(7, "0")}`;
    const email = `${name.toLowerCase().replace(/\s+/g, ".")}@example.com`;
    const joined = await joinWaitlist(
      db,
      "waitlist-01",
      {
        name,
        email,
        emailKey: emailKey(email),
        phone,
        been: been[i % 4],
        flavours: flavours[i % 4],
        slices: (i % 4) + 1,
        why: why[i % 7],
        source: sources[i % 5],
        updates: i % 3 !== 0,
        ref: i < 6 ? "" : i % 3 === 0 ? codes[0] : i % 8 === 0 ? codes[2] : "",
        landing: i % 6 === 0 ? "ig / story / popup2" : "",
      },
      null,
      new Date(now.getTime() - (36 - i) * hour),
    );
    if (!joined) throw new Error("the sample waitlist isn't open");
    ids.push(joined.id);
    codes.push(joined.code);
    if (i % 3 !== 2) await confirmEntry(db, joined.id, now);
  }
  await setPick(db, "waitlist-01", ids[1], 1, now);
  await setPick(db, "waitlist-01", ids[4], 1, now);
  await setPick(db, "waitlist-01", ids[13], -1, now);
  await inviteEntries(db, "waitlist-01", [ids[5], ids[1]], "popup-02", now);
  await seedSales(db, now);

  // People who use their account: one with things saved, one who has only looked in, and one who has done nothing else.
  const days = (n) => new Date(now.getTime() - n * 24 * hour);
  const signIn = (email, ago) => {
    const expiresAt = new Date(days(ago).getTime() + SESSION_TTL_MS).toISOString();
    return insertSession(
      db,
      { idHash: `${email}-${ago}`, email, emailKey: emailKey(email), expiresAt },
      days(ago).toISOString(),
    );
  };
  const aisha = { email: "aisha.rahman@example.com", emailKey: "aisha.rahman@example.com" };
  await signIn(aisha.email, 12);
  await signIn(aisha.email, 1);
  await saveDetails(
    db,
    { ...aisha, name: "Aisha Rahman", phone: "+60123400000", updates: true },
    days(1).toISOString(),
  );
  await addOccasion(db, { ...aisha, label: "Mum's birthday", month: 5, day: 3, own: false }, now);
  await signIn("ben.tan@example.com", 45);
  await signIn("curious@example.com", 3);
  await issueCode(db, "cara.rahman@example.com", now, { clientKey: null });
}

/** Everything but the menu, each table before the ones it points at. */
const TABLES =
  `order_events order_items popup_tally popup_door_taps orders custom_requests priority_list waitlist_entries
  waitlists popup_flavours popups day_overrides notifications settings login_tokens sessions points_ledger occasions
  account_codes account_sessions account_profiles accounts`.split(/\s+/);

const db = database(DEV_URL);
await db.batch(TABLES.map((name) => db.prepare(`DELETE FROM ${name}`)));
const today = await seed(db);
console.log(`Seeded the local database for ${today}. Sign in at http://localhost:4173/admin/login`);
