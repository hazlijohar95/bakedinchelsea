import { createServerFn } from "@tanstack/react-start";
import {
  addPriority as add,
  emailPriority as emailAll,
  emailPriorityOne as emailOne,
  loadPriorityEntry,
  loadPriorityList,
  removePriority as remove,
  savePriority as save,
} from "../../worker/popups/priority.js";
import { formInput, signedIn } from "./session";

export const getPriorityList = createServerFn({ method: "GET" }).handler(({ context }) =>
  loadPriorityList(signedIn(context)),
);

export const getPriorityEntry = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(({ data, context }) => loadPriorityEntry(signedIn(context), data.id));

export const addPriority = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => add(signedIn(context), data));

export const savePriority = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => save(signedIn(context), data));

export const removePriority = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => remove(signedIn(context), data));

export const emailPriority = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => emailAll(signedIn(context), data));

export const emailPriorityOne = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => emailOne(signedIn(context), data));
