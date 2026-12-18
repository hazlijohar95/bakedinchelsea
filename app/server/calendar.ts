import { createServerFn } from "@tanstack/react-start";
import { loadCalendar, loadDay, saveDay as save } from "../../worker/admin/calendar.js";
import { formInput, signedIn } from "./session";

export const getCalendar = createServerFn({ method: "GET" })
  .validator((d: { weeks?: string; past?: string }) => d)
  .handler(({ data, context }) => loadCalendar(signedIn(context), data));

export const getDay = createServerFn({ method: "GET" })
  .validator((d: { date: string }) => d)
  .handler(({ data, context }) => loadDay(signedIn(context), data.date));

export const saveDay = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => save(signedIn(context), data));
