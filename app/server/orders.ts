import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import {
  keepPayment,
  loadCancel,
  loadEdit,
  loadOrder,
  loadOrders,
  moveOrder as move,
  refundOrder as refund,
  markRefunded as refunded,
  reinstate,
  resend,
  saveEdit,
  saveNote,
  startBaking as start,
} from "../../worker/admin/orders.js";
import { formInput, signedIn } from "./session";

/** A loader's answer for a screen that isn't there, or that sends her elsewhere, as the router's own. */
function screen<T extends object>(view: T | { redirect: string } | null): T {
  if (!view) throw notFound();
  if ("redirect" in view) throw redirect({ href: view.redirect });
  return view;
}

const maybe = (value: unknown) => (typeof value === "string" ? value : undefined);

export const getOrders = createServerFn({ method: "GET" })
  .validator((d: { show?: string; q?: string; page?: string }) => ({
    show: maybe(d.show),
    q: maybe(d.q),
    page: maybe(d.page),
  }))
  .handler(({ data, context }) => loadOrders(signedIn(context), data));

export const getOrder = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(async ({ data, context }) => screen(await loadOrder(signedIn(context), data.id)));

export const getCancel = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(async ({ data, context }) => screen(await loadCancel(signedIn(context), data.id)));

export const getEdit = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(async ({ data, context }) => screen(await loadEdit(signedIn(context), data.id)));

export const moveOrder = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => move(signedIn(context), data));

export const startBaking = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => start(signedIn(context), data));

export const saveOrderNote = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => saveNote(signedIn(context), data));

export const refundOrder = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => refund(signedIn(context), data));

export const keepOrderPayment = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => keepPayment(signedIn(context), data));

export const markOrderRefunded = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => refunded(signedIn(context), data));

export const reinstateOrder = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => reinstate(signedIn(context), data));

export const resendEmail = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => resend(signedIn(context), data));

export const saveOrderEdit = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => saveEdit(signedIn(context), data));
