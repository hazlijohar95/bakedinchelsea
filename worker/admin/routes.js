// @ts-check
// The admin, HTML and JSON, bound to the real order commands and email. Tests build their own with createAdminRoutes
// and createAdminApi.

import { createAdminApi } from "../api/admin.js";
import { sendEmail } from "../notify.js";
import * as orders from "../orders/commands.js";
import { createAdminRoutes } from "./app.js";

const deps = { orders, sendEmail };

export const adminRoutes = createAdminRoutes(deps);
export const adminApi = createAdminApi(deps);
