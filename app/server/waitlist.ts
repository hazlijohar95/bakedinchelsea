import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import {
  closeWaitlist as close,
  createWaitlist as create,
  declineRest as decline,
  invite as inviteAction,
  loadWaitlist,
  loadWaitlistEntry,
  loadWaitlistInsights,
  loadWaitlistOrder,
  loadWaitlistSettings,
  saveEntryNote as note,
  openToEveryone as openToAll,
  pickEntry as pick,
  revoke as revokeAction,
  saveWaitlist as save,
  startAutomatic as start,
  stopAutomatic as stop,
  actOnTicked as ticked,
} from "../../worker/waitlist/admin.js";
import { formInput, signedIn } from "./session";
import { websiteChanged } from "./shop";

const maybe = (value: unknown) => (typeof value === "string" ? value : undefined);

export const getWaitlist = createServerFn({ method: "GET" })
  .validator((d: { w?: string; show?: string; q?: string; page?: string }) => ({
    w: maybe(d.w),
    show: maybe(d.show),
    q: maybe(d.q),
    page: maybe(d.page),
  }))
  .handler(({ data, context }) => loadWaitlist(signedIn(context), data));

export const getWaitlistOrder = createServerFn({ method: "GET" })
  .validator((d: { w?: string; show?: string; q?: string }) => ({ w: maybe(d.w), show: maybe(d.show), q: maybe(d.q) }))
  .handler(({ data, context }) => loadWaitlistOrder(signedIn(context), data));

export const getWaitlistEntry = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(async ({ data, context }) => {
    const view = await loadWaitlistEntry(signedIn(context), data.id);
    if (!view) throw notFound();
    return view;
  });

export const getWaitlistInsights = createServerFn({ method: "GET" })
  .validator((d: { w?: string }) => ({ w: maybe(d.w) }))
  .handler(async ({ data, context }) => {
    const view = await loadWaitlistInsights(signedIn(context), data.w);
    if (!view) throw notFound();
    return view;
  });

export const getWaitlistSettings = createServerFn({ method: "GET" })
  .validator((d: { w?: string }) => ({ w: maybe(d.w) }))
  .handler(({ data, context }) => loadWaitlistSettings(signedIn(context), data.w));

export const pickEntry = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => pick(signedIn(context), data));

export const saveEntryNote = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => note(signedIn(context), data));

export const invite = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => inviteAction(signedIn(context), data));

export const actOnTicked = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => ticked(signedIn(context), data));

export const revokeInvite = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => revokeAction(signedIn(context), data));

export const startAutomatic = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return websiteChanged(c, await start(c, data));
  });

export const openToEveryone = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return websiteChanged(c, await openToAll(c, data));
  });

export const stopAutomatic = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return websiteChanged(c, await stop(c, data));
  });

export const declineRest = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => decline(signedIn(context), data));

export const saveWaitlist = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return websiteChanged(c, await save(c, data));
  });

export const closeWaitlist = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return websiteChanged(c, await close(c, data));
  });

export const createWaitlist = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return websiteChanged(c, await create(c, data));
  });
