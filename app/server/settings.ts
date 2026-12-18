import { createServerFn } from "@tanstack/react-start";
import { loadSettings, saveSettingsForm, setOrdersOpen as setOpen } from "../../worker/admin/settings.js";
import { formInput, signedIn } from "./session";

export const getSettings = createServerFn({ method: "GET" }).handler(({ context }) => loadSettings(signedIn(context)));

export const saveSettings = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => saveSettingsForm(signedIn(context), data));

export const setOrdersOpen = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => setOpen(signedIn(context), data));
