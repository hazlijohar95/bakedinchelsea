import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import {
  autosavePopup as autosave,
  cancelPopup as cancel,
  cancelPass as cancelOnePass,
  createPopup as create,
  duplicatePopup as duplicate,
  endPreorders as end,
  loadCancelPopup,
  loadNewPopup,
  loadPopup,
  loadPopupList,
  loadPrep,
  markPassRefunded as markRefunded,
  publishPopup as publish,
  refundPass as refund,
  deletePopup as remove,
  savePopup as save,
  unpublishPopup as unpublish,
} from "../../worker/popups/admin.js";
import { loadPopupEmails, saveNote, sendNews, sendTest } from "../../worker/popups/emails.js";
import { formInput, signedIn } from "./session";
import { websiteChanged } from "./shop";

export const getPopupList = createServerFn({ method: "GET" })
  .validator((d: { all: boolean }) => d)
  .handler(({ data, context }) => loadPopupList(signedIn(context), data));

export const getNewPopup = createServerFn({ method: "GET" }).handler(({ context }) => loadNewPopup(signedIn(context)));

export const getPopup = createServerFn({ method: "GET" })
  .validator((d: { id: string; q: string; show: string }) => d)
  .handler(({ data, context }) => loadPopup(signedIn(context), data.id, data));

export const getPrep = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(({ data, context }) => loadPrep(signedIn(context), data.id));

export const getCancelPopup = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(async ({ data, context }) => {
    const view = await loadCancelPopup(signedIn(context), data.id);
    if (!view) throw notFound();
    if ("redirect" in view) throw redirect({ href: view.redirect });
    return view;
  });

export const getPopupEmails = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(({ data, context }) => loadPopupEmails(signedIn(context), data.id));

export const saveEmailNote = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => saveNote(signedIn(context), data));

export const sendTestEmail = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => sendTest(signedIn(context), data));

export const sendPopupNews = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => sendNews(signedIn(context), data));

export const createPopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => create(signedIn(context), data));

export const savePopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return websiteChanged(c, await save(c, data));
  });

export const autosavePopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => autosave(signedIn(context), data));

export const publishPopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return websiteChanged(c, await publish(c, data));
  });

export const unpublishPopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return websiteChanged(c, await unpublish(c, data));
  });

export const endPreorders = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return websiteChanged(c, await end(c, data));
  });

export const cancelPopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return websiteChanged(c, await cancel(c, data));
  });

export const deletePopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => remove(signedIn(context), data));

export const markPassRefunded = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => markRefunded(signedIn(context), data));

export const refundPass = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => refund(signedIn(context), data));

export const cancelPass = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => cancelOnePass(signedIn(context), data));

export const duplicatePopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => duplicate(signedIn(context), data));
