import { createServerFn } from "@tanstack/react-start";
import {
  declineRequest as decline,
  loadDayLoad,
  loadRequest,
  loadRequests,
  quoteRequest as quote,
} from "../../worker/admin/requests.js";
import { formInput, signedIn } from "./session";

export const getRequests = createServerFn({ method: "GET" })
  .validator((d: { quote?: string; page?: string }) => d)
  .handler(({ data, context }) => loadRequests(signedIn(context), data));

export const getRequest = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(({ data, context }) => loadRequest(signedIn(context), data.id));

/** What a collection day already holds, for the quote form's date hint. */
export const getDayLoad = createServerFn({ method: "GET" })
  .validator((d: { date: string }) => d)
  .handler(({ data, context }) => loadDayLoad(signedIn(context), data.date));

export const quoteRequest = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => quote(signedIn(context), data));

export const declineRequest = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => decline(signedIn(context), data));
