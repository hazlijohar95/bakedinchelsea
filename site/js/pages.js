import { illustration } from "./illustrations.js";

for (const el of document.querySelectorAll("[data-ill]")) {
  el.innerHTML = illustration(el.dataset.ill ?? "", { pose: el.dataset.pose, face: el.dataset.face });
}

const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());
