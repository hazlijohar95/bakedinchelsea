import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { immutablePaths, stamped } from "../tools/asset-version.mjs";
import { localD1 } from "../tools/d1-local.mjs";
import { createAdminRoutes } from "../worker/admin/app.js";
import { SESSION_TTL_MS } from "../worker/admin/auth.js";
import { adminPage, navBadges } from "../worker/admin/ui.js";
import { insertRequest, setRequestStatus } from "../worker/db.js";
import { CSP } from "../worker/guard.js";
import * as orders from "../worker/orders/commands.js";

const ORIGIN = "http://localhost:8787";
const ADMIN = "marina@example.com";
const site = new URL("../site/", import.meta.url);
const read = (/** @type {string} */ path) => readFileSync(new URL(path, site), "utf8");
const DAY = 24 * 60 * 60_000;

function harness() {
  const db = localD1();
  const env = { DB: db, ADMIN_EMAILS: `${ADMIN},other@example.com`, SITE_URL: ORIGIN, DEV: "1" };
  /** @type {{ to: string, text: string }[]} */
  const mails = [];
  const routes = createAdminRoutes({
    sendEmail: async (_env, mail) => void mails.push(mail),
    orders: { ...orders, move: async () => ({ ok: true }), quote: async () => ({ ok: true, orderId: "BIC-QUOTE2" }) },
  });
  let session = "";
  /** @param {string} path @param {{ form?: Record<string, string>, cookie?: string }} [o] */
  async function call(path, { form, cookie = session } = {}) {
    const url = new URL(path, ORIGIN);
    const headers = new Headers({ cookie });
    if (form) headers.set("origin", ORIGIN);
    /** @type {Promise<unknown>[]} */
    const pending = [];
    const response = await routes(
      new Request(url, { method: form ? "POST" : "GET", headers, body: form ? new URLSearchParams(form) : undefined }),
      /** @type {never} */ (env),
      /** @type {never} */ ({ waitUntil: (/** @type {Promise<unknown>} */ p) => pending.push(p) }),
      url,
    );
    await Promise.all(pending);
    if (!response) throw new Error(`${path} is not an admin route`);
    return response;
  }
  async function signIn() {
    await call("/admin/login", { form: { email: ADMIN } });
    const token = new URL(mails.at(-1)?.text.match(/http\S+/)?.[0] ?? "").searchParams.get("t") ?? "";
    const response = await call("/admin/auth", { form: { t: token } });
    session = (response.headers.get("set-cookie") ?? "").split(";")[0];
    return session;
  }
  return { db, mails, call, signIn };
}

/** @param {Partial<Parameters<typeof adminPage>[0]>} over */
const render = (over = {}) =>
  adminPage({ title: "T", section: "menu", url: new URL(`${ORIGIN}/admin/menu`), body: [], ...over }).text();

/* ---------- speed: fonts and caching ---------- */

test("admin pages load their fonts from the site, preloaded at the URL the stylesheet asks for", async () => {
  const page = await render();
  assert.doesNotMatch(page, /fonts\.googleapis|fonts\.gstatic/);
  const preloads = [...page.matchAll(/<link rel="preload" href="([^"]+)" as="font" type="font\/woff2" crossorigin>/g)];
  const faces = [...read("admin.css").matchAll(/url\("(\/assets\/fonts\/[^"]+)"\)/g)];
  assert.equal(preloads.length, 2);
  assert.deepEqual(
    preloads.map((m) => m[1]),
    faces.map((m) => m[1]),
    "a preload that differs from the url() downloads the font twice",
  );
  const fonts = readdirSync(new URL("assets/fonts/", site));
  for (const [, url] of faces) assert.ok(fonts.includes(url.split("?")[0].split("/").pop() ?? ""), url);
  assert.ok(
    fonts.includes("dm-sans-OFL.txt") && fonts.includes("fraunces-OFL.txt"),
    "the licences travel with the fonts",
  );
  // The shop still loads Google Fonts, and static files and Worker pages share one policy.
  assert.match(CSP, /font-src 'self' https:\/\/fonts\.gstatic\.com/);
});

test("admin files are kept for a year and every page asks for them by their content hash", async () => {
  const stale = stamped();
  assert.deepEqual(
    stale.map((s) => s.file),
    [],
    "Admin CSS, JS or fonts changed. Run: node tools/asset-version.mjs",
  );
  const lines = read("_headers").split("\n");
  for (const path of ["/admin.css", "/js/admin/admin.js", "/assets/fonts/*"]) {
    const at = lines.indexOf(path);
    assert.ok(at >= 0 && at < lines.indexOf("/*"), `${path} has a rule before /*`);
    assert.equal(lines[at + 1], "  Cache-Control: public, max-age=31536000, immutable", path);
  }
  const page = await render();
  for (const path of immutablePaths()) {
    if (!page.includes(path)) continue;
    assert.match(page, new RegExp(`${path.replaceAll(".", "\\.")}\\?v=[0-9a-f]{10}"`), path);
  }
  // The shop's pages load the logo unversioned, so it may not be immutable.
  assert.ok(!immutablePaths().some((p) => p.startsWith("/assets/brand/")));
  assert.equal(lines[lines.indexOf("/assets/brand/*") + 1], "  Cache-Control: public, max-age=86400");
});

/* ---------- the frame ---------- */

test("the admin can't be installed as the shop app", async () => {
  const page = await render();
  assert.doesNotMatch(page, /rel="manifest"|manifest\.webmanifest|apple-mobile-web-app-capable/);
});

test("the 404 page highlights nothing in the nav", async () => {
  const { call, signIn } = harness();
  await signIn();
  const response = await call("/admin/nothing-here");
  assert.equal(response.status, 404);
  assert.doesNotMatch(await response.text(), /aria-current/);
});

test("a flash shows on the page, and a live region waits on every page to announce it", async () => {
  const plain = await render();
  assert.match(plain, /<p class="sr-only" role="status" id="announce"><\/p>/);
  const flashed = await render({ url: new URL(`${ORIGIN}/admin/menu?m=saved`) });
  assert.match(flashed, /<p class="sr-only" role="status" id="announce"><\/p>/);
  assert.match(flashed, /<div class="flash">Saved\.<\/div>/);
});

test("Today, Orders and Calendar fetch again after she's been away; other pages and rejected forms don't", async () => {
  for (const section of /** @type {const} */ (["today", "orders", "calendar"]))
    assert.match(await render({ section }), /<body class="admin" data-live>/, section);
  assert.match(await render({ section: "menu" }), /<body class="admin">/);
  assert.match(await render({ section: "requests", live: true }), /data-live/);
  assert.doesNotMatch(await render({ section: "orders", error: { error: "Pick a time." } }), /data-live/);
});

test("More and Custom requests show how many requests wait for a quote", async () => {
  const db = localD1();
  const request = (/** @type {string} */ id) => ({
    id,
    name: "N",
    email: "n@example.com",
    phone: "+60123456789",
    wantedDate: "2026-12-20",
    servings: "10",
    flavour: "Chocolate",
    design: "Plain",
    budget: "RM300",
    createdAt: "2026-12-01T00:00:00.000Z",
  });
  for (const id of ["REQ-AAAAA1", "REQ-AAAAA2", "REQ-AAAAA3"]) await insertRequest(db, request(id));
  await setRequestStatus(db, "REQ-AAAAA3", "declined");
  const badges = await navBadges(db);
  assert.deepEqual(badges, { requests: 2 });
  const page = await render({ section: "today", badges });
  assert.match(page, /href="\/admin\/requests">.*?Custom requests<span class="nav-badge">.*?2.*?<\/span><\/span><\/a>/);
  assert.match(page, /href="\/admin\/more">.*?More<span class="nav-badge">.*?2.*?<\/span><\/span><\/a>/);
  assert.doesNotMatch(await render({ section: "today", badges: { requests: 0 } }), /nav-badge/);
});

/* ---------- sign-in ---------- */

test("a session she keeps using doesn't end 30 days after sign-in", async () => {
  const { db, call, signIn } = harness();
  const cookie = await signIn();
  const setExpiry = (/** @type {number} */ ms) =>
    db
      .prepare("UPDATE sessions SET expires_at = ?")
      .bind(new Date(Date.now() + ms).toISOString())
      .run();
  const expiry = async () =>
    Date.parse(String(await db.prepare("SELECT expires_at FROM sessions").first("expires_at")));

  await setExpiry(20 * DAY);
  const before = await expiry();
  const fresh = await call("/admin");
  assert.equal(fresh.status, 200);
  assert.equal(fresh.headers.get("set-cookie"), null, "more than half left: no write, no cookie");
  assert.equal(await expiry(), before);

  await setExpiry(10 * DAY);
  const due = await expiry();
  const login = await call("/admin/login");
  assert.equal(login.status, 303, "signed in, the login page sends her on");
  assert.equal(login.headers.get("set-cookie"), null);
  assert.equal(await expiry(), due, "no renewal on a response that can't carry the cookie");
  const renewed = await call("/admin");
  assert.equal(renewed.status, 200);
  assert.equal(
    renewed.headers.get("set-cookie"),
    `${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}`,
  );
  assert.ok(Math.abs((await expiry()) - (Date.now() + SESSION_TTL_MS)) < 60_000, "extended to 30 days from now");
});

test("a second link request within a minute says one was just sent, the same whoever asks", async () => {
  const { call, mails } = harness();
  for (const email of [ADMIN, "stranger@example.com"]) {
    const first = await call("/admin/login", { form: { email } });
    assert.equal(first.headers.get("location"), "/admin/login?sent=1");
    const remembered = (first.headers.get("set-cookie") ?? "").split(";")[0];
    const again = await call("/admin/login", { form: { email }, cookie: remembered });
    assert.equal(again.headers.get("location"), "/admin/login?sent=again", email);
    assert.equal(again.headers.get("set-cookie"), null, "the minute isn't restarted");
    const other = await call("/admin/login", { form: { email: "other@example.com" }, cookie: remembered });
    assert.equal(other.headers.get("location"), "/admin/login?sent=1", "another address is a new request");
  }
  assert.deepEqual(
    mails.map((m) => m.to),
    [ADMIN, "other@example.com"],
  );
  const page = await (await call("/admin/login?sent=again", { cookie: "" })).text();
  assert.match(page, /We sent a link a moment ago\. Use that one, or try again in a minute\./);
});

/* ---------- admin.js, against a small stand-in for the page ---------- */

class Node {
  /** @param {string} tag @param {string} [text] @param {Node[]} [children] */
  constructor(tag, text = "", children = []) {
    this.tag = tag;
    this.text = text;
    /** @type {Node | null} */
    this.parent = null;
    /** @type {Node[]} */
    this.children = [];
    /** @type {Record<string, string>} */
    this.attrs = {};
    /** @type {Record<string, string>} */
    this.dataset = {};
    for (const child of children) this.append(child);
  }
  /** @param {Node} child */
  append(child) {
    child.parent = this;
    this.children.push(child);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  /** @returns {Node[]} */
  querySelectorAll(/** @type {string} */ selector) {
    const tags = selector.split(",").map((s) => s.trim());
    return this.children.flatMap((c) => [...(tags.includes(c.tag) ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  /** @returns {Node} */
  cloneNode() {
    return new Node(
      this.tag,
      this.text,
      this.children.map((c) => c.cloneNode()),
    );
  }
  /** @returns {string} */
  get textContent() {
    return this.text + this.children.map((c) => c.textContent).join("");
  }
  set textContent(value) {
    this.text = value;
    this.children = [];
  }
  setAttribute(/** @type {string} */ name, /** @type {string} */ value) {
    this.attrs[name] = value;
  }
  hasAttribute(/** @type {string} */ name) {
    return name in this.attrs;
  }
  getAttribute(/** @type {string} */ name) {
    return this.attrs[name] ?? null;
  }
}
class Form extends Node {
  /** What `form.action` reads when a control is named "action": the control, not the URL. */
  action = "[object RadioNodeList]";
}
class Button extends Node {}

/** Runs site/js/admin/admin.js on a page at `href`. @param {{ href: string, live?: boolean, flash?: Node }} p */
function adminJs({ href, live = false, flash }) {
  /** @type {Record<string, ((event: object) => void)[]>} */
  const listeners = {};
  /** @type {(() => void)[]} */
  const timers = [];
  const announce = new Node("p");
  const body = new Node("body");
  if (live) body.setAttribute("data-live", "");
  let now = 0;
  const state = {
    reloads: 0,
    href,
    visibility: "visible",
    sending: /** @type {Node | null} */ (null),
    /** @type {{ url: string, init: { method: string, body: unknown } }[]} */
    posts: [],
  };
  Object.assign(body, { matches: (/** @type {string} */ s) => s === ".admin:not(.signin)" });
  const on = (/** @type {string} */ type, /** @type {(event: object) => void} */ fn) => {
    listeners[type] = [...(listeners[type] ?? []), fn];
  };
  const document = {
    body,
    get visibilityState() {
      return state.visibility;
    },
    addEventListener: on,
    querySelector: (/** @type {string} */ s) =>
      s === ".main .flash:not(.error)" ? (flash ?? null) : s === "form[data-sending]" ? state.sending : null,
    querySelectorAll: () => [],
    getElementById: (/** @type {string} */ id) => (id === "announce" ? announce : null),
  };
  vm.runInNewContext(read("js/admin/admin.js"), {
    document,
    window: { addEventListener: on, confirm: () => true, print() {} },
    location: {
      get href() {
        return state.href;
      },
      get origin() {
        return new URL(state.href).origin;
      },
      reload: () => state.reloads++,
    },
    history: {
      state: null,
      replaceState: (/** @type {unknown} */ _s, /** @type {string} */ _t, /** @type {URL} */ url) => {
        state.href = String(url);
      },
    },
    setTimeout: (/** @type {() => void} */ fn) => timers.push(fn),
    Date: { now: () => now },
    URL,
    Element: Node,
    HTMLFormElement: Form,
    HTMLButtonElement: Button,
    FormData: class {
      constructor(/** @type {Form} */ form, /** @type {Node | null} */ submitter) {
        Object.assign(this, { form, submitter });
      }
    },
    fetch: (/** @type {string} */ url, /** @type {{ method: string, body: unknown }} */ init) => {
      state.posts.push({ url, init });
      return new Promise(() => {});
    },
  });
  const fire = (/** @type {string} */ type, /** @type {object} */ event = {}) => {
    for (const fn of listeners[type] ?? []) fn(event);
  };
  return {
    announce,
    state,
    fire,
    runTimers: () => {
      for (const fn of timers.splice(0)) fn();
    },
    /** @param {number} ms */
    away(ms) {
      state.visibility = "hidden";
      fire("visibilitychange");
      now += ms;
      state.visibility = "visible";
      fire("visibilitychange");
    },
  };
}

test("the flash is announced without its Undo button, and the address drops it so a refresh doesn't repeat it", () => {
  const flash = new Node("div", "", [
    new Node("span", "", [new Node("strong", "Aisyah"), new Node("#text", ":   Ready.\n")]),
    new Form("form", "", [new Node("button", "Undo")]),
  ]);
  const page = adminJs({
    href: `${ORIGIN}/admin/orders/BIC-ABC234?m=moved&o=BIC-ABC234&s=1&show=past#o-BIC-ABC234`,
    flash,
  });
  assert.equal(page.state.href, `${ORIGIN}/admin/orders/BIC-ABC234?show=past#o-BIC-ABC234`);
  assert.equal(page.announce.textContent, "", "nothing is said before the region is in place");
  page.runTimers();
  assert.equal(page.announce.textContent, "Aisyah: Ready.");
  assert.equal(flash.children.length, 2, "the visible flash keeps its Undo button");

  const quiet = adminJs({ href: `${ORIGIN}/admin/orders?show=past` });
  quiet.runTimers();
  assert.equal(quiet.state.href, `${ORIGIN}/admin/orders?show=past`);
  assert.equal(quiet.announce.textContent, "");
});

test("a sent form shows it's busy and ignores a second tap; forms a script handles are left alone", () => {
  const page = adminJs({ href: `${ORIGIN}/admin/orders?show=past` });
  const form = new Form("form");
  form.setAttribute("action", "/admin/orders");
  const button = new Button("button");
  let prevented = 0;
  const submit = (/** @type {boolean} */ defaultPrevented = false) =>
    page.fire("submit", { target: form, submitter: button, defaultPrevented, preventDefault: () => prevented++ });
  submit();
  assert.equal(form.dataset.sending, "1");
  assert.equal(button.attrs["aria-busy"], "true");
  assert.equal(prevented, 0, "a search (GET) is the browser's own navigation");
  submit();
  assert.equal(prevented, 1, "the second tap is not sent");

  const door = new Form("form");
  page.fire("submit", { target: door, submitter: new Button("button"), defaultPrevented: true, preventDefault() {} });
  assert.equal(door.dataset.sending, undefined);
});

test("an admin post is sent in place, with the button pressed; sign-in and sign-out keep the browser's submit", () => {
  const page = adminJs({ href: `${ORIGIN}/admin` });
  /** @param {string} path */
  const post = (path) => {
    const form = new Form("form");
    form.setAttribute("method", "post");
    form.setAttribute("action", path);
    const button = new Button("button");
    let prevented = false;
    page.fire("submit", { target: form, submitter: button, preventDefault: () => (prevented = true) });
    return { prevented, form, button };
  };
  const move = post("/admin/orders/BIC-ABC234/move");
  assert.equal(move.prevented, true);
  assert.equal(page.state.posts.length, 1);
  assert.equal(page.state.posts[0].url, `${ORIGIN}/admin/orders/BIC-ABC234/move`);
  assert.equal(page.state.posts[0].init.method, "POST");
  const body = /** @type {{ form: Form, submitter: Button }} */ (page.state.posts[0].init.body);
  assert.equal(body.form, move.form);
  assert.equal(body.submitter, move.button, "the pressed button's name and value go with the form");
  for (const path of ["/admin/logout", "/admin/login", "/admin/auth"]) assert.equal(post(path).prevented, false, path);
  assert.equal(page.state.posts.length, 1);
});

test("a live page fetches again only after a minute away, and never once she has typed", () => {
  const live = adminJs({ href: `${ORIGIN}/admin`, live: true });
  live.away(30_000);
  assert.equal(live.state.reloads, 0, "a glance away keeps the page");
  live.away(61_000);
  assert.equal(live.state.reloads, 1);

  const typing = adminJs({ href: `${ORIGIN}/admin/calendar`, live: true });
  typing.fire("input");
  typing.away(5 * 60_000);
  assert.equal(typing.state.reloads, 0, "what she typed stays");

  const still = adminJs({ href: `${ORIGIN}/admin/menu` });
  still.away(5 * 60_000);
  assert.equal(still.state.reloads, 0, "pages without data-live never reload");
});

/* ---------- consistency ---------- */

test("admin.css uses the colour tokens and the type scale", () => {
  const css = read("admin.css");
  const outsideRoot = css.replace(/:root\s*\{[^}]*\}/, "");
  const raw = [...outsideRoot.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0].toLowerCase());
  assert.deepEqual(
    raw.filter((hex) => hex !== "#fff"),
    [],
    "use a token from :root, or a color-mix of two",
  );
  const SCALE = ["0.875rem", "0.9375rem", "1rem", "1.0625rem", "1.125rem", "1.25rem", "1.5rem", "1.75rem", "2rem"];
  const sizes = [...css.matchAll(/font(?:-size)?:[^;]*?(\d*\.?\d+rem)/g)].map((m) => m[1]);
  assert.deepEqual(
    sizes.filter((size) => !SCALE.includes(size)),
    [],
    `font sizes come from ${SCALE.join(", ")}`,
  );
});
