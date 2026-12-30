// Renders the share cards (1200 by 630) from tools/brand/og.html through the browse CLI and ImageMagick:
// the site card, the shop card, one card per studio cover in site/assets/img, and one per pop-up poster.
//   node tools/brand/og.mjs            all of them
//   node tools/brand/og.mjs poster     only those whose file name has "poster" in it
// BROWSE_BROWSER names the browser to draw in, as `browse status` lists it.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { POSTERS } from "../../worker/domain/posters.js";

const root = new URL("../..", import.meta.url).pathname;
const site = join(root, "site");
const port = 4179;
const browse = process.env.BROWSE ?? join(homedir(), ".local/bin/browse");
const browser = process.env.BROWSE_BROWSER;
const call = (...args) => execFileSync(browse, args, { encoding: "utf8" });

const covers = readdirSync(join(site, "assets/img"))
  .filter((f) => f.endsWith("_studio.webp"))
  .map((f) => f.replace(".webp", ""));
const cards = [
  { query: "card=site", out: "assets/og.jpg" },
  { query: "card=shop", out: "assets/og/shop.jpg" },
  ...covers.map((cover) => ({ query: `card=cake&cover=${cover}`, out: `assets/og/${cover}.jpg` })),
  ...POSTERS.map(({ stem }) => ({ query: `card=popup&cover=${stem}`, out: `assets/og/${stem}.jpg` })),
].filter((card) => card.out.includes(process.argv[2] ?? ""));

const server = spawn(process.execPath, [join(root, "tools/serve.mjs")], {
  env: { ...process.env, PORT: String(port) },
});
const scratch = mkdtempSync(join(tmpdir(), "og-"));
mkdirSync(join(site, "assets/og"), { recursive: true });
let tab;
try {
  await new Promise((resolve) => setTimeout(resolve, 400));
  const page = (query) => `http://127.0.0.1:${port}/tools/brand/og.html?${query}`;
  tab = String(JSON.parse(call("navigate", page(cards[0].query), ...(browser ? ["--browser", browser] : []))).tab);
  call(
    "emulate",
    "--tab",
    tab,
    "--json",
    '{"viewport":{"width":1200,"height":630,"deviceScaleFactor":1,"mobile":false}}',
  );
  for (const card of cards) {
    call("navigate", page(card.query), "--tab", tab);
    call("wait_for", "--tab", tab, "--json", '{"selector":"body[data-ready]","state":"attached"}');
    const png = join(scratch, "card.png");
    call("screenshot", "--tab", tab, "--path", png);
    const out = join(site, card.out);
    execFileSync("magick", [png, "-strip", "-sampling-factor", "4:4:4", "-quality", "86", out]);
    const size = execFileSync("magick", ["identify", "-format", "%wx%h", out], { encoding: "utf8" });
    if (size !== "1200x630") throw new Error(`${card.out} is ${size}, not 1200x630`);
    console.log(`site/${card.out}`);
  }
} finally {
  if (tab) {
    call("emulate", "--tab", tab, "--json", '{"viewport":"reset"}');
    call("tabs", "close", "--tab", tab);
  }
  server.kill();
}
