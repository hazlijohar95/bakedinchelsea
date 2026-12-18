// The admin against an in-memory D1 seeded with sample orders, for trying it before the real dev server exists.
//   node tools/admin-preview.mjs serve [port]   Sign in at /admin/login as marina@example.com; the link prints here.
//   node tools/admin-preview.mjs render <dir>   Writes every admin page as standalone HTML into <dir>.
//   PREVIEW_EMPTY=1 seeds no orders or requests, for the empty states.
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { createSession } from "../worker/admin/auth.js";
import { adminRoutes } from "../worker/admin/routes.js";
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
import { localD1 } from "./d1-local.mjs";

const SITE = new URL("../site/", import.meta.url).pathname;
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

export async function previewEnv() {
  const db = localD1();
  const today = await seed(db);
  const env = { DB: db, ADMIN_EMAILS: `${ADMIN}, other@example.com`, SITE_URL: "http://127.0.0.1:8788", DEV: "1" };
  return { env, today };
}

/** Run a Node request through the Worker's admin, falling back to files in site/. */
async function handle(env, req, res, port) {
  // The browser's own host, so several previews on aNNNN.localhost names keep separate sign-ins.
  const url = new URL(req.url, `http://${req.headers.host ?? `127.0.0.1:${port}`}`);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const request = new Request(url, {
    method: req.method,
    headers: Object.entries(req.headers).filter(([, v]) => typeof v === "string"),
    body: chunks.length ? Buffer.concat(chunks) : undefined,
  });
  const pending = [];
  const response = await adminRoutes(
    request,
    env,
    { waitUntil: (p) => pending.push(p), passThroughOnException() {} },
    url,
  );
  if (response) {
    const headers = Object.fromEntries(response.headers);
    const cookies = response.headers.getSetCookie();
    if (cookies.length) headers["set-cookie"] = cookies;
    res.writeHead(response.status, headers).end(Buffer.from(await response.arrayBuffer()));
    await Promise.all(pending);
    return;
  }
  if (url.pathname === "/") return res.writeHead(302, { location: "/admin" }).end();
  const file = normalize(join(SITE, decodeURIComponent(url.pathname)));
  try {
    if (!file.startsWith(SITE) || !statSync(file).isFile()) throw new Error("not a file");
  } catch {
    return res.writeHead(404).end("Not found");
  }
  const types = {
    ".css": "text/css",
    ".js": "text/javascript",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
  };
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
}

async function serve(port) {
  const { env } = await previewEnv();
  env.SITE_URL = `http://127.0.0.1:${port}`;
  createServer((req, res) =>
    handle(env, req, res, port).catch((error) => {
      console.error(error);
      res.writeHead(500).end(String(error));
    }),
  ).listen(port, "127.0.0.1", () =>
    console.log(`Admin preview: http://127.0.0.1:${port}/admin/login (sign in as ${ADMIN})`),
  );
}

async function render(dir) {
  const { env, today } = await previewEnv();
  const session = await createSession(env.DB, ADMIN, new Date());
  const css = ["tokens.css", "admin.css"]
    .map((name) => readFileSync(join(SITE, name), "utf8"))
    .join("\n")
    .replaceAll('url("/assets/', `url("file://${SITE}assets/`);
  const pages = {
    login: ["/admin/login", false],
    today: ["/admin", true],
    more: ["/admin/more", true],
    orders: ["/admin/orders", true],
    "orders-new": ["/admin/orders?show=new", true],
    "orders-waiting": ["/admin/orders?show=waiting", true],
    "orders-past": ["/admin/orders?show=past", true],
    "order-detail": ["/admin/orders/BIC-01TEST", true],
    "order-cancel": ["/admin/orders/BIC-03TEST/cancel", true],
    calendar: ["/admin/calendar", true],
    "calendar-day": [`/admin/calendar/${addDays(today, 2)}`, true],
    menu: ["/admin/menu", true],
    "menu-edit": ["/admin/menu/black-forest", true],
    "menu-new": ["/admin/menu/new", true],
    requests: ["/admin/requests", true],
    "request-detail": ["/admin/requests/REQ-NEW001", true],
    settings: ["/admin/settings", true],
  };
  mkdirSync(dir, { recursive: true });
  for (const [name, [path, signedIn]] of Object.entries(pages)) {
    const url = new URL(path, env.SITE_URL);
    const headers = signedIn ? { cookie: `bic_admin=${session}` } : {};
    const response = await adminRoutes(
      new Request(url, { headers }),
      env,
      { waitUntil() {}, passThroughOnException() {} },
      url,
    );
    if (response?.status !== 200) throw new Error(`${path} returned ${response?.status}`);
    const html = (await response.text())
      .replace(/<link rel="stylesheet" href="\/tokens\.css">\n/, "")
      .replace(/<link rel="stylesheet" href="\/admin\.css[^"]*">/, `<style>${css}</style>`)
      .replaceAll('src="/assets/', `src="file://${SITE}assets/`);
    writeFileSync(join(dir, `${name}.html`), html);
    console.log(`${name}.html  ${path}`);
  }
}

const [mode, arg] = process.argv.slice(2);
if (mode === "serve") await serve(Number(arg ?? 8788));
else if (mode === "render" && arg) await render(arg);
else if (mode) {
  console.error("Usage: node tools/admin-preview.mjs serve [port] | render <dir>");
  process.exit(1);
}
