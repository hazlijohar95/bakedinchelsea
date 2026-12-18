import { createServerFn } from "@tanstack/react-start";
import {
  addCake as add,
  loadCake,
  loadDeleteCake,
  loadMenu,
  loadNewCake,
  moveCake as move,
  deleteCake as remove,
  saveCake as save,
} from "../../worker/admin/menu.js";
import { formInput, signedIn } from "./session";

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
  .handler(({ data, context }) => add(signedIn(context), data));

export const saveCake = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => save(signedIn(context), data));

export const moveCake = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => move(signedIn(context), data));

export const deleteCake = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => remove(signedIn(context), data));
