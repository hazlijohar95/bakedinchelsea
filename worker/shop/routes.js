// @ts-check
// The customer-facing storefront: menu, cake pages, checkout, order status and custom requests.

import { getOrder, getProduct, getSettings, insertRequest, listProducts } from "../db.js";
import { isCollectionId } from "../domain/catalog.js";
import { newOrderId } from "../domain/order.js";
import { html, page, redirect, sameOrigin } from "../http.js";
import { notifyRequest } from "../notify.js";
import { availability, checkoutDays } from "../orders/routes.js";
import { cakePage, relatedTo } from "./cake.js";
import { checkoutPage } from "./checkout.js";
import { customPage, parseRequestForm } from "./custom.js";
import { onSale, SHOP_SHARE_IMAGE, shareImage, shell } from "./layout.js";
import { HERO_PRELOAD, menuPage } from "./menu.js";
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

/** Compare secrets without leaking where they differ through timing. @param {string} a @param {string} b */
export function sameSecret(a, b) {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const MENU_CACHE = "public, max-age=60";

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
      const [products, settings] = await Promise.all([listProducts(env.DB), getSettings(env.DB)]);
      const c = url.searchParams.get("c") ?? "";
      const collection = isCollectionId(c) ? c : null;
      return page(
        shell({
          title: "Order a cake · Baked in Chelsea",
          description: `Whole layer cakes by Marina Malek. Order online and collect in ${settings.pickupArea}.`,
          body: menuPage({ products: products.filter(onSale), settings, collection }),
          url,
          script: "menu.js",
          image: SHOP_SHARE_IMAGE,
          preload: HERO_PRELOAD,
        }),
        { cache: MENU_CACHE },
      );
    }

    case "cake": {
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
    }

    case "checkout": {
      const days = await availability(env, now);
      return page(
        shell({
          title: "Checkout · Baked in Chelsea",
          description: "Choose your collection day and pay.",
          body: checkoutPage(days.settings, checkoutDays(days)),
          url,
          script: "checkout.js",
          noindex: true,
          bodyClass: "shop--checkout has-bar",
        }),
      );
    }

    case "order": {
      const order = await getOrder(env.DB, route.id);
      if (!order || !sameSecret(url.searchParams.get("k") ?? "", order.accessKey)) return notFound(url);
      if (order.kind === "popup") return redirect(`/pass/${order.id}?k=${order.accessKey}`);
      const settings = await getSettings(env.DB);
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

    case "custom":
      return customResponse(url, { now, sent: url.searchParams.has("sent"), turnstileSiteKey: env.TURNSTILE_SITE_KEY });

    case "custom-post": {
      if (!sameOrigin(request))
        return new Response("Please send your request from bakedinchelsea.com.", { status: 403 });
      const parsed = parseRequestForm(await request.formData(), now);
      if (!parsed.ok) {
        const input = { now, values: parsed.values, errors: parsed.errors, turnstileSiteKey: env.TURNSTILE_SITE_KEY };
        return customResponse(url, input, 400);
      }
      if (!parsed.bot) {
        /** @type {import("../db.js").CustomRequest} */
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
      return redirect("/custom?sent=1");
    }
  }
}

/** @param {URL} url @param {Parameters<typeof customPage>[0]} input @param {number} [status] */
function customResponse(url, input, status = 200) {
  return page(
    shell({
      title: "Custom cakes · Baked in Chelsea",
      description: "Ask Marina Malek for a cake that isn't on the menu. She replies with a quote and a payment link.",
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
      description: "This page doesn't exist.",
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
