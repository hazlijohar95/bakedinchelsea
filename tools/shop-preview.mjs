// Runs the storefront locally without Cloudflare: site/ as static files, and the real shop, order API and fake-pay
// routes over an in-memory Postgres (tools/local-db.mjs). `node tools/shop-preview.mjs`, then open /shop.
// PAUSED=1 starts with ordering paused.
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { devPayRoutes, orderApi } from "../worker/orders/routes.js";
import { shopRoutes } from "../worker/shop/routes.js";
import { localDb } from "./local-db.mjs";

const site = new URL("../site/", import.meta.url).pathname;
const port = Number(process.env.PORT ?? 4174);
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".png": "image/png",
};

const db = localDb();
await db
  .prepare("INSERT INTO settings (key, value) VALUES ('shop', ?)")
  .bind(
    JSON.stringify({
      ordersOpen: process.env.PAUSED !== "1",
      cakeOrders: "open",
      pickupAddress: "12 Jalan Telawi 3, Bangsar Baru, 59100 Kuala Lumpur",
      pickupArea: "Bangsar, Kuala Lumpur",
    }),
  )
  .run();

const env = {
  DB: db,
  DEV: "1",
  SITE_URL: `http://127.0.0.1:${port}`,
  ADMIN_EMAILS: "marina@example.com",
  MAIL_FROM: "",
};
const ctx = { waitUntil: (p) => p.catch(console.error), passThroughOnException() {} };

function serveStatic(pathname, res) {
  const file = join(site, normalize(decodeURIComponent(pathname)));
  if (!file.startsWith(site)) return res.writeHead(403).end();
  try {
    const target = statSync(file).isDirectory() ? join(file, "index.html") : file;
    statSync(target);
    res.writeHead(200, {
      "content-type": types[extname(target)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    createReadStream(target).pipe(res);
  } catch {
    res.writeHead(404).end("Not found");
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const request = new Request(url, {
    method: req.method,
    headers: Object.entries(req.headers).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
    body: req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks),
  });
  try {
    for (const routes of [orderApi, devPayRoutes, shopRoutes]) {
      const response = await routes(request, env, ctx, url);
      if (!response) continue;
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    serveStatic(url.pathname, res);
  } catch (error) {
    console.error(error);
    res.writeHead(500).end("Something went wrong.");
  }
}).listen(port, "127.0.0.1", () => console.log(`Shop preview: http://127.0.0.1:${port}/shop`));
