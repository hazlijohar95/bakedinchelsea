import { createServerFn } from "@tanstack/react-start";
import {
  autosavePopup as autosave,
  cancelPopup as cancel,
  cancelPass as cancelOnePass,
  createPopup as create,
  duplicatePopup as duplicate,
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
import { formInput, signedIn } from "./session";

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

export const createPopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => create(signedIn(context), data));

export const savePopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => save(signedIn(context), data));

export const autosavePopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => autosave(signedIn(context), data));

export const publishPopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => publish(signedIn(context), data));

export const unpublishPopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => unpublish(signedIn(context), data));

export const cancelPopup = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => cancel(signedIn(context), data));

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
