// Wires the page together: renders content.js into the page and starts the interactive pieces.

import { CAKES, POPUPS, PRESS, SITE } from "../content.js";
import { icsFor } from "./calendar.js";
import { cakeStand, chapters, mascot, spots, squiggle } from "./illustrations.js";
import { createMusic } from "./music.js";
import { countdown, format, schedule, shortTime, stateAt, timeRange } from "./schedule.js";

document.documentElement.classList.add("js");

const $ = (selector, root = document) => root.querySelector(selector);
const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const pad = (n) => String(n).padStart(2, "0");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const external = 'target="_blank" rel="noopener"';

// ?now=2026-12-05T16:00:00%2B08:00 previews the page at another moment.
const bootedAt = performance.now();
const previewAt = new Date(new URLSearchParams(location.search).get("now") ?? Number.NaN);
const now = () =>
  Number.isNaN(previewAt.getTime()) ? new Date() : new Date(previewAt.getTime() + performance.now() - bootedAt);

/* ---------- illustrations ---------- */

function paintIllustrations(root = document) {
  for (const el of root.querySelectorAll("[data-ill]")) {
    const kind = el.dataset.ill;
    if (kind === "mascot") el.innerHTML = mascot({ pose: el.dataset.pose, face: el.dataset.face });
    else if (kind === "stand") el.innerHTML = cakeStand();
    else if (kind === "squiggle") el.innerHTML = squiggle("#C33D68");
    else if (spots[kind]) el.innerHTML = spots[kind]();
  }
}

/* ---------- pop-ups ---------- */

function renderAnnouncement({ next, phase }) {
  const bar = $("#announce");
  if (!next) return;
  bar.hidden = false;
  bar.innerHTML =
    phase === "live"
      ? `<span class="dot"></span><b>Open now</b> · ${escapeHtml(next.venue)} until ${shortTime(next.endAt)}`
      : `<b>${format.short.format(next.startAt)}</b> · ${timeRange(next)} · ${escapeHtml(next.venue)}`;
}

const mapsUrl = (popup) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(popup.mapsQuery || `${popup.venue} ${popup.area}`)}`;

const fact = (icon, body) =>
  `<div class="fact"><span class="fact__ill" data-ill="${icon}" aria-hidden="true"></span><span>${body}</span></div>`;

function emptyState() {
  return `
    <div class="event empty">
      <div data-ill="mascot" data-pose="rest" data-face="sleep" aria-hidden="true"></div>
      <div>
        <h3 class="h2">No pop-up scheduled.</h3>
        <p>New dates are shared on Instagram first.</p>
        <div class="actions"><a class="btn btn--ink" href="${SITE.links.instagram}" ${external}>Instagram ↗</a></div>
      </div>
    </div>`;
}

function popupCard(next, phase) {
  const live = phase === "live";
  const notes = next.notes.map((n) => fact(escapeHtml(n.icon), escapeHtml(n.text))).join("");
  const partners = next.partners
    .map(
      (p) =>
        `<a class="partner" href="${escapeHtml(p.url)}" ${external}><span class="partner__ill" data-ill="${escapeHtml(p.icon)}" aria-hidden="true"></span><span>${escapeHtml(p.label)} <strong>@${escapeHtml(p.handle)}</strong></span></a>`,
    )
    .join("");
  return `
    <article class="event" aria-labelledby="event-title">
      <div class="event__date">
        <span class="event__day">${format.weekday.format(next.startAt)}</span>
        <div><div class="event__big">${format.dayOfMonth.format(next.startAt)}</div><div class="event__month">${format.month.format(next.startAt)}</div></div>
        <div class="event__mascot" data-ill="mascot" data-pose="point" data-face="${live ? "wow" : "happy"}" aria-hidden="true"></div>
      </div>
      <div class="event__body">
        <div class="event__title">
          <h3 class="h2" id="event-title">${escapeHtml(next.title)}</h3>
          <span class="badge${live ? " badge--live" : ""}">${live ? "Open now" : "Upcoming"}</span>
        </div>
        <div class="event__facts">
          ${fact("clock", `<span class="fact__k">When</span><span class="fact__v">${format.date.format(next.startAt)}, ${timeRange(next)}</span>`)}
          ${fact("pin", `<span class="fact__k">Where</span><span class="fact__v">${escapeHtml(next.venue)}</span><br><span class="muted">${escapeHtml(next.area)}</span>`)}
          ${notes}
        </div>
        <div>
          <p class="label" id="cd-label">${live ? "Ends in" : "Starts in"}</p>
          <div class="countdown" role="timer" aria-labelledby="cd-label">
            <div><b data-unit>--</b><span>days</span></div>
            <div><b data-unit>--</b><span>hrs</span></div>
            <div><b data-unit>--</b><span>min</span></div>
            <div><b data-unit>--</b><span>sec</span></div>
          </div>
        </div>
        ${partners ? `<div class="event__partners">${partners}</div>` : ""}
        <div class="actions">
          <a class="btn btn--ink" href="${mapsUrl(next)}" ${external}>Directions ↗</a>
          <button class="btn" type="button" id="add-cal">Add to calendar</button>
        </div>
      </div>
    </article>`;
}

function renderPopups({ next, past, phase }) {
  const slot = $("#event-slot");
  slot.innerHTML = next ? popupCard(next, phase) : emptyState();
  paintIllustrations(slot);
  if (next) {
    $("#add-cal").addEventListener("click", () => downloadCalendar(next));
    startCountdown(next, phase);
  }
  if (past.length) {
    $("#past").hidden = false;
    $("#past-list").innerHTML = past
      .map(
        (p) =>
          `<li><time datetime="${p.start}">${format.date.format(p.startAt)}</time><span><strong>${escapeHtml(p.title)}</strong> · ${escapeHtml(p.venue)}</span><span class="muted">${timeRange(p)}</span></li>`,
      )
      .join("");
  }
}

function startCountdown(next, phase) {
  const target = phase === "live" ? next.endAt : next.startAt;
  const units = [...document.querySelectorAll("[data-unit]")];
  const tick = () => {
    const at = now();
    if (at >= target) return location.reload();
    countdown(at, target).forEach((value, i) => {
      units[i].textContent = pad(value);
    });
  };
  tick();
  setInterval(tick, 1000);
}

function downloadCalendar(popup) {
  const pageUrl = `${location.origin}${location.pathname}#popups`;
  const ics = icsFor(popup, { siteName: SITE.name, pageUrl, now: new Date() });
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: `${popup.id}.ics` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Search engines read the next pop-up as an Event.
function addEventSchema({ next }) {
  if (!next) return;
  const data = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: `${SITE.name} ${next.title}`,
    startDate: next.start,
    endDate: next.end,
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location: { "@type": "Place", name: next.venue, address: next.area },
    organizer: { "@type": "Organization", name: SITE.name, url: SITE.links.instagram },
  };
  const script = Object.assign(document.createElement("script"), {
    type: "application/ld+json",
    textContent: JSON.stringify(data),
  });
  document.head.append(script);
}

/* ---------- cakes ---------- */

const cakeAlt = (cake) => (cake.name ? `${cake.name}, a Baked in Chelsea cake` : "A Baked in Chelsea layer cake");

function renderGallery() {
  const list = $("#gallery");
  list.innerHTML = CAKES.map((cake, i) => {
    const big = i % 6 === 0;
    const caption =
      cake.name || cake.price
        ? `<span class="tile__cap"><span>${escapeHtml(cake.name)}</span><span>${escapeHtml(cake.price)}</span></span>`
        : "";
    return `<li><button class="tile" type="button" data-i="${i}" aria-label="Open photo ${i + 1}${cake.name ? `: ${escapeHtml(cake.name)}` : ""}">
      <img src="assets/img/${escapeHtml(cake.image)}${big ? "" : "_s"}.webp" alt="${escapeHtml(cakeAlt(cake))}" loading="lazy" width="${big ? 900 : 390}" height="${big ? 1200 : 520}">${caption}</button></li>`;
  }).join("");

  const dialog = $("#lightbox");
  const img = $("#lightbox-img");
  const caption = $("#lightbox-cap");
  let current = 0;
  const show = (i) => {
    current = (i + CAKES.length) % CAKES.length;
    const cake = CAKES[current];
    img.src = `assets/img/${cake.image}.webp`;
    img.alt = cakeAlt(cake);
    caption.textContent = [cake.name, cake.price].filter(Boolean).join(" · ");
  };

  list.addEventListener("click", (e) => {
    const tile = e.target.closest(".tile");
    if (!tile) return;
    show(Number(tile.dataset.i));
    dialog.showModal();
  });
  $("#lb-prev").addEventListener("click", () => show(current - 1));
  $("#lb-next").addEventListener("click", () => show(current + 1));
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") show(current - 1);
    if (e.key === "ArrowRight") show(current + 1);
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });

  // Swipe between photos. The figure leaves vertical panning and pinch-zoom to the browser.
  const figure = $(".lightbox__fig");
  let start = null;
  figure.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse") start = { x: e.clientX, y: e.clientY };
  });
  figure.addEventListener("pointerup", (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) show(current + (dx < 0 ? 1 : -1));
  });
  figure.addEventListener("pointercancel", () => {
    start = null;
  });
}

/* ---------- press and contact ---------- */

function renderPress() {
  if (!PRESS.length) return;
  $("#press").hidden = false;
  $("#press-list").innerHTML = PRESS.map((p) => {
    const source = p.url
      ? `<a href="${escapeHtml(p.url)}" ${external}>${escapeHtml(p.outlet)} ↗</a>`
      : escapeHtml(p.outlet);
    return `<li class="press__item"><div><p class="press__quote">“${escapeHtml(p.quote)}”</p><p class="press__src">${source} · ${escapeHtml(p.date)}</p></div></li>`;
  }).join("");
}

function renderContact() {
  const links = [];
  if (SITE.orderUrl) {
    const url = escapeHtml(SITE.orderUrl);
    const away = /^https?:/.test(SITE.orderUrl);
    links.push(`<a class="btn btn--berry" href="${url}" ${away ? external : ""}>Order a cake${away ? " ↗" : ""}</a>`);
    if (!away)
      $(".hero .actions").insertAdjacentHTML("afterbegin", `<a class="btn btn--berry" href="${url}">Order a cake</a>`);
  }
  if (SITE.contact.whatsapp) {
    links.push(
      `<a class="btn btn--light" href="https://wa.me/${escapeHtml(SITE.contact.whatsapp)}" ${external}>WhatsApp ↗</a>`,
    );
  }
  if (SITE.contact.email)
    links.push(`<a class="btn btn--light" href="mailto:${escapeHtml(SITE.contact.email)}">Email</a>`);
  $("#follow-actions").insertAdjacentHTML("beforeend", links.join(""));
}

/* ---------- the mascot ---------- */

function bringMascotsToLife() {
  const hero = $(".hero__mascot");
  const hop = () => hero.classList.add("is-hopping");
  hero.addEventListener("pointerdown", hop);
  hero.addEventListener("click", (e) => {
    if (e.detail === 0) hop();
  });
  hero.addEventListener("animationend", (e) => {
    if (e.animationName === "hop") hero.classList.remove("is-hopping");
  });

  if (reducedMotion || !matchMedia("(pointer: fine)").matches) return;
  let frame = 0;
  addEventListener("pointermove", (e) => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      for (const eyes of document.querySelectorAll(".mascot .m-eyes")) {
        const r = eyes.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight) continue;
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        const d = Math.hypot(dx, dy) || 1;
        eyes.style.translate = `${(dx / d) * 2.5}px ${(dy / d) * 2.5}px`;
      }
    });
  });
}

// The status bar matches the dark announcement bar until it scrolls away, then the paper nav.
function syncThemeColor() {
  const meta = $('meta[name="theme-color"]');
  const bar = $("#announce");
  if (bar.hidden) return;
  const paper = meta.content;
  const sync = () => {
    const color = bar.getBoundingClientRect().bottom > 0 ? "#1A1714" : paper;
    if (meta.content !== color) meta.content = color;
  };
  sync();
  addEventListener("scroll", sync, { passive: true });
}

/* ---------- the story ---------- */

function startStory() {
  const body = $("#story-body");
  for (const figure of body.querySelectorAll("[data-scene]")) {
    figure.insertAdjacentHTML("afterbegin", chapters[figure.dataset.scene]());
    figure.querySelectorAll(".s-ink > *").forEach((stroke, i) => {
      stroke.style.setProperty("--d", `${i * 0.09}s`);
    });
  }

  const reveal = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-drawn");
        entry.target.closest(".chapter").classList.add("is-drawn");
        reveal.unobserve(entry.target);
      }
    },
    { threshold: 0.35 },
  );
  for (const figure of body.querySelectorAll(".chapter__art")) reveal.observe(figure);

  // The thread draws down the margin in step with the reader.
  const thread = $("#thread");
  const follow = () => {
    const r = body.getBoundingClientRect();
    const progress = Math.min(1, Math.max(0, (innerHeight * 0.6 - r.top) / r.height));
    thread.style.setProperty("--thread", String(1 - progress));
  };
  follow();
  addEventListener("scroll", follow, { passive: true });
  addEventListener("resize", follow, { passive: true });
}

function startMusic() {
  if (!("AudioContext" in window)) return;
  const button = $("#music");
  const label = $(".music__label", button);
  const music = createMusic((playing) => {
    button.setAttribute("aria-pressed", String(playing));
    label.textContent = playing ? "Pause music" : "Play music";
  });
  button.hidden = false;
  button.dataset.away = "true";
  button.addEventListener("click", () => (music.playing ? music.pause() : music.play()));
  new IntersectionObserver(
    ([entry]) => {
      button.dataset.away = String(!entry.isIntersecting);
    },
    { rootMargin: "-20% 0px -20% 0px" },
  ).observe($("#story"));
}

/* ---------- start ---------- */

const state = stateAt(schedule(POPUPS), now());
paintIllustrations();
renderAnnouncement(state);
renderPopups(state);
addEventSchema(state);
renderGallery();
renderPress();
renderContact();
bringMascotsToLife();
syncThemeColor();
startStory();
startMusic();
$("#year").textContent = format.year.format(now());
