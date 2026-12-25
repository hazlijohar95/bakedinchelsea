import { createServerFn } from "@tanstack/react-start";
import { loadCustomer, loadCustomers } from "../../worker/admin/customers.js";
import { signedIn } from "./session";

export const getCustomers = createServerFn({ method: "GET" })
  .validator((d: { show?: string; q?: string; page?: string }) => d)
  .handler(({ data, context }) => loadCustomers(signedIn(context), data));

export const getCustomer = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(({ data, context }) => loadCustomer(signedIn(context), data.id));
