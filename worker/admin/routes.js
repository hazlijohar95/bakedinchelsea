// @ts-check
// The admin bound to the real order and email code. Tests build their own with createAdminRoutes.

import { sendEmail } from "../notify.js";
import { quoteRequest, updateStatus } from "../orders.js";
import { createAdminRoutes } from "./app.js";

export const adminRoutes = createAdminRoutes({ updateStatus, quoteRequest, sendEmail });
