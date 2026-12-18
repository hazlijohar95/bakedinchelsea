// @ts-check
// The admin, HTML and JSON, bound to the real order commands and email. Tests build their own with createAdminRoutes
// and createAdminApi.

import start from "@tanstack/react-start/server-entry";
import { createAdminApi } from "../api/admin.js";
import { sendEmail } from "../notify.js";
import * as orders from "../orders/commands.js";
import { createAdminRoutes } from "./app.js";

const deps = { orders, sendEmail };

export const adminRoutes = createAdminRoutes(deps, (request, opts) => start.fetch(request, opts));
export const adminApi = createAdminApi(deps);
