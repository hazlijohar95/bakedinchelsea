import { createServerFn } from "@tanstack/react-start";
import { changePoints as change } from "../../worker/admin/customers.js";
import { loadPoints, savePoints as save, setPointsOn as setOn } from "../../worker/admin/points.js";
import { formInput, signedIn } from "./session";
import { shopChanged } from "./shop";

export const getPoints = createServerFn({ method: "GET" }).handler(({ context }) => loadPoints(signedIn(context)));

export const setPointsOn = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return shopChanged(c, await setOn(c, data));
  });

export const savePoints = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(async ({ data, context }) => {
    const c = signedIn(context);
    return shopChanged(c, await save(c, data));
  });

export const changePoints = createServerFn({ method: "POST" })
  .validator(formInput)
  .handler(({ data, context }) => change(signedIn(context), data));
