import { mascot, spots } from "./illustrations.js";

for (const el of document.querySelectorAll("[data-ill]")) {
  const kind = el.dataset.ill;
  if (kind === "mascot") el.innerHTML = mascot({ pose: el.dataset.pose, face: el.dataset.face });
  else if (spots[kind]) el.innerHTML = spots[kind]();
}

const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());
