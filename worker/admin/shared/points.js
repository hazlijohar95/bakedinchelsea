// @ts-check
// The points page's figures, in the terms its screen explains them in.

import { worthSen } from "../../../site/js/shop/points.js";

/** The figures cover this long, and someone with no order for this long is worth a message. */
export const SALES_MONTHS = 12;
export const QUIET_MONTHS = 6;

/** What Marina gives back, as a share of what people pay. @param {number} perTen */
export const percentBack = (perTen) => worthSen(perTen) / 10;
