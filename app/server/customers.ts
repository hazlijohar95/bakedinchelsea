import { createServerFn } from "@tanstack/react-start";
import {
  saveCustomerDetails as saveDetails,
  signOutCustomer as signOut,
  stopCustomerUpdates as stopUpdates,
} from "../../worker/admin/accounts.js";
import { loadCustomer, loadCustomers } from "../../worker/admin/customers.js";
import { formInput, signedIn } from "./session";

export const getCustomers = createServerFn({ method: "GET" })
  .validator((d: { show?: string; q?: string; page?: string }) => d)
  .handler(({ data, context }) => loadCustomers(signedIn(context), data));

export const getCustomer = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(({ data, context }) => loadCustomer(signedIn(context), data.id));

export const saveCustomerDetails = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => saveDetails(signedIn(context), data));

export const stopCustomerUpdates = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => stopUpdates(signedIn(context), data));

export const signOutCustomer = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => signOut(signedIn(context), data));
