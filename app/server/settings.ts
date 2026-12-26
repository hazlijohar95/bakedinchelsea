import { createServerFn } from "@tanstack/react-start";
import {
  loadSettings,
  saveSettingsForm,
  setCakeOrders as setCakes,
  setOrdersOpen as setOpen,
} from "../../worker/admin/settings.js";
import { formInput, signedIn } from "./session";
import { shopChanged } from "./shop";

export const getSettings = createServerFn({ method: "GET" }).handler(({ context }) => loadSettings(signedIn(context)));

export const saveSettings = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return shopChanged(c, await saveSettingsForm(c, data));
  });

export const setOrdersOpen = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return shopChanged(c, await setOpen(c, data));
  });

export const setCakeOrders = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return shopChanged(c, await setCakes(c, data));
  });
