// Wires the page together: renders content.js into the page and starts the interactive pieces.

import { CAKES, PRESS, SITE } from "../content.js";
import { icsFor } from "./calendar.js";
import { chapters, illustration } from "./illustrations.js";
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
    el.innerHTML = illustration(el.dataset.ill ?? "", { pose: el.dataset.pose, face: el.dataset.face });
  }
}

/* ---------- pop-ups ---------- */

function renderAnnouncement({ next, phase }, waitlist) {
  const bar = $("#announce");
  // While the waitlist is open it leads, unless a pop-up is happening right now.
  if (waitlist?.phase === "open" && phase !== "live") {
    bar.hidden = false;
    bar.href = waitlist.url;
    bar.innerHTML = `<b>${escapeHtml(waitlist.title)} waitlist</b> · open until ${format.short.format(new Date(waitlist.closesAt))} · Join`;
    return;
  }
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
        <h3 class="h2">No pop-up on the calendar yet.</h3>
        <p>You can still order a whole cake for any week.</p>
        <div class="actions"><a class="btn btn--ink" href="/shop">Order a cake</a></div>
      </div>
    </div>`;
}

const preorderLabel = (phase) =>
  phase === "open" || phase === "early"
    ? "Pre-order slices"
    : phase === "upcoming"
      ? "See the flavours"
      : "See what's left";

function unavailableState() {
  return `<p class="muted">We couldn't load the pop-up calendar just now. <a href="${escapeHtml(SITE.links.instagram)}" ${external}>Instagram</a> has the latest.</p>`;
}

/** Published pop-ups from the shop, or null if it can't be reached. */
async function loadPopups() {
  try {
    const response = await fetch("/api/popups", { headers: { accept: "application/json" } });
    if (!response.ok) return null;
    const data = await response.json();
    return Array.isArray(data?.popups) ? data.popups : null;
  } catch {
    return null;
  }
}

/** The waitlist for the next drop, or null when there's none or it can't be reached. */
async function loadWaitlist() {
  try {
    const response = await fetch("/api/waitlist", { headers: { accept: "application/json" } });
    if (!response.ok) return null;
    const data = await response.json();
    return data?.waitlist ?? null;
  } catch {
    return null;
  }
}

function renderWaitlist(waitlist) {
  const slot = $("#waitlist-slot");
  if (!waitlist || waitlist.phase === "closed") return;
  const open = waitlist.phase === "open";
  const when = open
    ? `Open until ${format.date.format(new Date(waitlist.closesAt))}`
    : `Opens ${format.date.format(new Date(waitlist.opensAt))}`;
  const count = waitlist.count ? ` · ${waitlist.count.toLocaleString("en-MY")} on the list` : "";
  slot.innerHTML = `
    <div class="waitlist-call__text">
      <p class="label">${escapeHtml(waitlist.title)} waitlist</p>
      <p class="waitlist-call__title">Slices are cut by hand, so we send invitations.</p>
      <p class="muted">${when}${count}. Four quick questions. We read every answer.</p>
    </div>
    <a class="btn btn--ink" href="${escapeHtml(waitlist.url)}">${open ? "Join the waitlist" : "See the waitlist"}</a>`;
  slot.hidden = false;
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
          ${next.preorders && next.url ? `<a class="btn btn--ink" href="${escapeHtml(next.url)}">${preorderLabel(next.phase)}</a>` : ""}
          <a class="btn${next.preorders ? "" : " btn--ink"}" href="${mapsUrl(next)}" ${external}>Directions <span aria-hidden="true">↗</span><span class="visually-hidden"> (opens in a new tab)</span></a>
          <button class="btn" type="button" id="add-cal">Add to calendar</button>
        </div>
      </div>
    </article>`;
}

function renderPopups({ next, later, past, phase }) {
  const slot = $("#event-slot");
  slot.innerHTML = next ? popupCard(next, phase) : emptyState();
  paintIllustrations(slot);
  if (next) {
    $("#add-cal").addEventListener("click", () => downloadCalendar(next));
    startCountdown(next, phase);
  }
  // Every pop-up after the next, each linked to its own page, so a second one's pre-orders are found from here too.
  if (later.length) {
    $("#later").hidden = false;
    $("#later-list").innerHTML = later
      .map((p) => {
        const what = `<strong>${escapeHtml(p.title)}</strong> · ${escapeHtml(p.venue)}`;
        const link = p.preorders && p.url ? ` <a href="${escapeHtml(p.url)}">${preorderLabel(p.phase)}</a>` : "";
        return `<li><time datetime="${p.start}">${format.date.format(p.startAt)}</time><span>${what}${link}</span><span class="muted">${timeRange(p)}</span></li>`;
      })
      .join("");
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
    organizer: { "@type": "Organization", name: SITE.name, url: "https://bakedinchelsea.com/" },
  };
  const script = Object.assign(document.createElement("script"), {
    type: "application/ld+json",
    textContent: JSON.stringify(data),
  });
  document.head.append(script);
}

/* ---------- cakes ---------- */

// The first and fourth frames of every six are the wide ones, on desktop and on phones.
const frameSizes = (i) =>
  i % 3 === 0
    ? "(max-width: 760px) 92vw, (max-width: 1240px) 56vw, 700px"
    : "(max-width: 760px) 78vw, (max-width: 1240px) 40vw, 500px";

function renderLookbook() {
  const list = $("#lookbook");
  list.innerHTML = CAKES.map((cake, i) => {
    const src = `assets/img/${escapeHtml(cake.image)}`;
    return `<li class="plate">
      <a class="plate__link" href="/shop/${escapeHtml(cake.slug)}">
        <span class="plate__frame"><img src="${src}_s.webp" srcset="${src}_s.webp 640w, ${src}.webp 1600w" sizes="${frameSizes(i)}" width="1600" height="2000" alt="" loading="lazy" decoding="async"></span>
        <span class="plate__cap"><span class="plate__no" aria-hidden="true">${String(i + 1).padStart(2, "0")}</span><span class="plate__name">${escapeHtml(cake.name)}</span><span class="plate__line">${escapeHtml(cake.line)}</span></span>
      </a>
    </li>`;
  }).join("");

  if (reducedMotion) return;
  const reveal = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-in");
        reveal.unobserve(entry.target);
      }
    },
    { rootMargin: "0px 0px -12% 0px" },
  );
  for (const plate of list.children) reveal.observe(plate);
}

/* ---------- press ---------- */

function renderPress() {
  if (!PRESS.length) return;
  $("#press").hidden = false;
  $("#press-list").innerHTML = PRESS.map((p) => {
    const source = p.url
      ? `<a href="${escapeHtml(p.url)}" ${external}>${escapeHtml(p.outlet)} <span aria-hidden="true">↗</span><span class="visually-hidden"> (opens in a new tab)</span></a>`
      : escapeHtml(p.outlet);
    return `<li class="press__item"><div><p class="press__quote">“${escapeHtml(p.quote)}”</p><p class="press__src">${source} · ${escapeHtml(p.date)}</p></div></li>`;
  }).join("");
}

/* ---------- the mascot ---------- */

function bringMascotsToLife() {
  const hero = $(".hero__mascot");
  // With reduced motion there is no hop, so the mascot answers with a surprised face instead.
  let faceTimer = 0;
  const hop = () => {
    if (!reducedMotion) return hero.classList.add("is-hopping");
    clearTimeout(faceTimer);
    hero.innerHTML = illustration("mascot", { pose: hero.dataset.pose, face: "wow" });
    faceTimer = setTimeout(() => {
      hero.innerHTML = illustration("mascot", { pose: hero.dataset.pose, face: hero.dataset.face });
    }, 900);
  };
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
    button.dataset.playing = String(playing);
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

paintIllustrations();
Promise.all([loadPopups(), loadWaitlist()]).then(([popups, waitlist]) => {
  renderWaitlist(waitlist);
  if (!popups) {
    $("#event-slot").innerHTML = unavailableState();
    renderAnnouncement({ next: null, phase: null }, waitlist);
    return;
  }
  const state = stateAt(schedule(popups), now());
  renderAnnouncement(state, waitlist);
  renderPopups(state);
  addEventSchema(state);
});
renderLookbook();
renderPress();
bringMascotsToLife();
syncThemeColor();
startStory();
startMusic();
$("#year").textContent = format.year.format(now());
