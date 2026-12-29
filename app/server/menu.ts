import { createServerFn } from "@tanstack/react-start";
import {
  addCake as add,
  autosaveCake as autosave,
  hideCake as hide,
  loadCake,
  loadDeleteCake,
  loadMenu,
  loadNewCake,
  moveCake as move,
  deleteCake as remove,
  saveCake as save,
} from "../../worker/admin/menu.js";
import { formInput, signedIn } from "./session";
import { shopChanged } from "./shop";

export const getMenu = createServerFn({ method: "GET" }).handler(({ context }) => loadMenu(signedIn(context)));

export const getNewCake = createServerFn({ method: "GET" })
  .validator((d: { from?: string }) => d)
  .handler(({ data, context }) => loadNewCake(signedIn(context), data.from));

export const getCake = createServerFn({ method: "GET" })
  .validator((d: { slug: string }) => d)
  .handler(({ data, context }) => loadCake(signedIn(context), data.slug));

export const getDeleteCake = createServerFn({ method: "GET" })
  .validator((d: { slug: string }) => d)
  .handler(({ data, context }) => loadDeleteCake(signedIn(context), data.slug));

export const addCake = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return shopChanged(c, await add(c, data));
  });

export const saveCake = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return shopChanged(c, await save(c, data));
  });

/** Only a hidden cake saves this way, so the shop's pages don't change. */
export const autosaveCake = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => autosave(signedIn(context), data));

export const moveCake = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return shopChanged(c, await move(c, data));
  });

export const hideCake = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return shopChanged(c, await hide(c, data));
  });

export const deleteCake = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return shopChanged(c, await remove(c, data));
  });
