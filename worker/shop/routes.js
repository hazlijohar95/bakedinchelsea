// @ts-check
// The customer-facing storefront: menu, cake pages, checkout, order status and custom requests.

import { memberDetails } from "../account/session.js";
import { getProduct, listProducts } from "../db/menu.js";
import { birthdayOf } from "../db/occasions.js";
import { getOrder } from "../db/orders.js";
import { pointsForCheckout } from "../db/points.js";
import { insertRequest } from "../db/requests.js";
import { getSettings } from "../db/settings.js";
import { currentWaitlist } from "../db/waitlist.js";
import { COLLECTIONS, isCollectionId } from "../domain/catalog.js";
import { newOrderId } from "../domain/order.js";
import { emailKey } from "../domain/popup.js";
import { waitlistPhase } from "../domain/waitlist.js";
import { edgeCached, edgeForget, html, json, page, redirect, sameOrigin } from "../http.js";
import { notifyRequest } from "../notify.js";
import { availability, checkoutDays } from "../orders/availability.js";
import { sameSecret } from "../security/secrets.js";
import { cakePage, relatedTo } from "./cake.js";
import { checkoutPage } from "./checkout.js";
import { customPage, fixText, parseRequestForm } from "./custom.js";
import { onSale, SHOP_SHARE_IMAGE, shareImage, shell } from "./layout.js";
import { menuPage } from "./menu.js";
import { orderPage, orderStage } from "./order.js";

/** @typedef {import("../env.js").Env} Env */

/**
 * @typedef {{ page: "menu" } | { page: "cake", slug: string } | { page: "checkout" } | { page: "order", id: string }
 *   | { page: "custom" } | { page: "custom-post" }} ShopRoute
 */

/** @param {string} method @param {string} pathname @returns {ShopRoute | null} */
export function matchRoute(method, pathname) {
  const get = method === "GET" || method === "HEAD";
  if (pathname === "/shop" || pathname === "/shop/") return get ? { page: "menu" } : null;
  if (pathname === "/checkout") return get ? { page: "checkout" } : null;
  if (pathname === "/custom") return get ? { page: "custom" } : method === "POST" ? { page: "custom-post" } : null;
  const cake = pathname.match(/^\/shop\/([a-z0-9-]{1,80})$/);
  if (cake) return get ? { page: "cake", slug: cake[1] } : null;
  const order = pathname.match(/^\/order\/([A-Z]{3}-[A-Z0-9]{6})$/);
  if (order) return get ? { page: "order", id: order[1] } : null;
  return null;
}

const MENU_CACHE = "public, max-age=60";

/**
 * How each Cloudflare data centre keeps a menu or cake page: as it is for 30 seconds, then served while a fresh copy
 * renders, for up to 10 minutes. Marina's edits drop the copies where she is (forgetShopPages), so the shop shows them
 * at once there and within the stale window elsewhere.
 */
const EDGE = { edgeSeconds: 30, staleSeconds: 600, cache: MENU_CACHE };

/** The menu page with each collection chip, then each cake page. @param {string} origin @param {string[]} slugs */
const shopPageKeys = (origin, slugs) => [
  `${origin}/shop`,
  ...Object.keys(COLLECTIONS).map((id) => `${origin}/shop?c=${id}`),
  ...slugs.map((slug) => `${origin}/shop/${slug}`),
];

/** Forget the kept menu and cake pages here, after the menu or the shop's settings change. @param {Env} env */
export async function forgetShopPages(env) {
  const products = await listProducts(env.DB, { includeHidden: true });
  await edgeForget(
    env,
    shopPageKeys(
      new URL(env.SITE_URL).origin,
      products.map((p) => p.slug),
    ),
  );
}

/**
 * @param {Request} request @param {Env} env @param {ExecutionContext} ctx @param {URL} url
 * @returns {Promise<Response | null>}
 */
export async function shopRoutes(request, env, ctx, url) {
  const route = matchRoute(request.method, url.pathname);
  if (!route) return null;
  const now = new Date();

  switch (route.page) {
    case "menu": {
      const c = url.searchParams.get("c") ?? "";
      const collection = isCollectionId(c) ? c : null;
      const key = `${url.origin}/shop${collection ? `?c=${collection}` : ""}`;
      return edgeCached(env, ctx, { key, ...EDGE }, async () => {
        const [products, settings] = await Promise.all([listProducts(env.DB), getSettings(env.DB)]);
        return page(
          shell({
            title: "Order a cake · Baked in Chelsea",
            description: `Whole layer cakes by Marina Malek. Order online and collect in ${settings.pickupArea}.`,
            body: menuPage({ products: products.filter(onSale), settings, collection }),
            url: new URL("/shop", url),
            script: "menu.js",
            image: SHOP_SHARE_IMAGE,
          }),
          { cache: MENU_CACHE },
        );
      });
    }

    case "cake":
      return edgeCached(env, ctx, { key: `${url.origin}/shop/${route.slug}`, ...EDGE }, async () => {
        const [product, products, settings] = await Promise.all([
          getProduct(env.DB, route.slug),
          listProducts(env.DB),
          getSettings(env.DB),
        ]);
        if (!product || !onSale(product)) return notFound(url);
        return page(
          shell({
            title: `${product.name} · Baked in Chelsea`,
            description: `${product.tagline} ${product.description}`,
            body: cakePage({ product, related: relatedTo(product, products.filter(onSale)), settings }),
            url,
            script: "cake.js",
            image: shareImage(product.images[0]),
            bodyClass: "shop--pdp has-bar",
          }),
          { cache: MENU_CACHE },
        );
      });

    case "checkout": {
      const [days, waitlist, member] = await Promise.all([
        availability(env, now),
        currentWaitlist(env.DB, now),
        memberDetails(request, env, now),
      ]);
      const key = member && days.settings.points.on ? emailKey(member.email) : null;
      const [balance, birthday] = key
        ? await Promise.all([pointsForCheckout(env.DB, key, now), birthdayOf(env.DB, key)])
        : [0, null];
      const joinable = waitlist && waitlistPhase(waitlist, now) === "open" ? waitlist : null;
      return page(
        shell({
          title: "Checkout · Baked in Chelsea",
          description: "Choose your collection day and pay.",
          body: checkoutPage(days.settings, checkoutDays(days), joinable, {
            turnstileSiteKey: env.TURNSTILE_SITE_KEY,
            member,
            balance,
            birthday,
          }),
          url,
          script: "checkout.js",
          noindex: true,
          bodyClass: "shop--checkout has-bar",
        }),
      );
    }

    case "order": {
      // Settings are read alongside the order, not after it: they hold nothing private.
      const [order, settings] = await Promise.all([getOrder(env.DB, route.id), getSettings(env.DB)]);
      if (!order || !sameSecret(url.searchParams.get("k") ?? "", order.accessKey)) return notFound(url);
      if (order.kind === "popup") return redirect(`/pass/${order.id}?k=${order.accessKey}`);
      const paid = orderStage(order, now) === "track";
      return page(
        shell({
          title: `Order ${order.id} · Baked in Chelsea`,
          description: "Your Baked in Chelsea order.",
          body: orderPage(order, settings, now),
          url,
          noindex: true,
          bodyAttrs: paid ? html`data-paid-order="${order.id}"` : undefined,
        }),
      );
    }

    case "custom": {
      const sent = url.searchParams.has("sent");
      const member = sent ? null : await memberDetails(request, env, now);
      return customResponse(url, { now, sent, values: member ?? {}, turnstileSiteKey: env.TURNSTILE_SITE_KEY });
    }

    case "custom-post": {
      if (!sameOrigin(request))
        return new Response("Please send your request from bakedinchelsea.com.", { status: 403 });
      const parsed = parseRequestForm(await request.formData().catch(() => new FormData()), now);
      const script = request.headers.get("accept")?.includes("application/json");
      if (!parsed.ok) {
        if (script) return json({ error: fixText(parsed.errors), errors: parsed.errors }, { status: 400 });
        const input = { now, values: parsed.values, errors: parsed.errors, turnstileSiteKey: env.TURNSTILE_SITE_KEY };
        return customResponse(url, input, 400);
      }
      if (!parsed.bot) {
        /** @type {import("../db/requests.js").CustomRequest} */
        const saved = {
          ...parsed.value,
          id: newOrderId().replace(/^BIC-/, "REQ-"),
          status: "new",
          createdAt: now.toISOString(),
          orderId: null,
        };
        await insertRequest(env.DB, saved);
        ctx.waitUntil(notifyRequest(env, saved));
      }
      return script ? json({ ok: true, url: "/custom?sent=1" }) : redirect("/custom?sent=1");
    }
  }
}

/** @param {URL} url @param {Parameters<typeof customPage>[0]} input @param {number} [status] */
function customResponse(url, input, status = 200) {
  return page(
    shell({
      title: "Custom cakes · Baked in Chelsea",
      description: "Ask Marina Malek for a cake that isn’t on the menu. She replies with a quote and a payment link.",
      body: customPage(input),
      url,
      script: input.sent ? undefined : "custom.js",
      noindex: input.sent,
    }),
    { status },
  );
}

/** @param {URL} url */
function notFound(url) {
  return page(
    shell({
      title: "Not found · Baked in Chelsea",
      description: "This page doesn’t exist.",
      body: html`<section class="panel-note panel-note--solo">
  <div>
    <h1 class="shop-title shop-title--sm">We couldn’t find that.</h1>
    <p>The cake may have left the menu, or the link is incomplete.</p>
    <a class="btn btn--ink" href="/shop">See the menu</a>
  </div>
</section>`,
      url,
      noindex: true,
    }),
    { status: 404 },
  );
}
