// @ts-check
// The custom request form: start from the details of the last order on this device, if the fields are still empty.

import { browserStorage } from "./box.js";
import { loadDetails } from "./details.js";

const details = loadDetails(browserStorage());
for (const id of /** @type {const} */ (["name", "email", "phone"])) {
  const input = document.getElementById(id);
  if (details && input instanceof HTMLInputElement && !input.value) input.value = details[id];
}
