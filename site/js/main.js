// Wires the page together: renders content.js into the page and starts the interactive pieces.

import { CAKES, PRESS, SITE } from "../content.js";
import { icsFor } from "./calendar.js";
import { icon } from "./icons.js";
import { createMusic } from "./music.js";
import { countdown, format, schedule, shortTime, stateAt, timeRange } from "./schedule.js";

document.documentElement.classList.add("js");

const $ = (selector, root = document) => root.querySelector(selector);
const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const external = 'target="_blank" rel="noopener"';

// ?now=2026-12-05T16:00:00%2B08:00 previews the page at another moment.
const bootedAt = performance.now();
const previewAt = new Date(new URLSearchParams(location.search).get("now") ?? Number.NaN);
const now = () =>
  Number.isNaN(previewAt.getTime()) ? new Date() : new Date(previewAt.getTime() + performance.now() - bootedAt);

/* ---------- pop-ups ---------- */

function renderAnnouncement({ next, phase }, waitlist) {
  const bar = $("#announce");
  // While the waitlist is open it leads, unless a pop-up is happening right now.
  if (waitlist?.phase === "open" && phase !== "live") {
    bar.href = waitlist.url;
    bar.innerHTML = `<span>${escapeHtml(waitlist.title)}</span> <b>Join the waitlist</b>`;
  } else if (next) {
    bar.innerHTML =
      phase === "live"
        ? `<span>${escapeHtml(next.venue)}</span> <b>Open now until ${shortTime(next.endAt)}</b>`
        : `<span>${escapeHtml(next.title)}</span> <b>${format.short.format(next.startAt)}, ${timeRange(next)}</b>`;
  } else return;
  bar.hidden = false;
}

const mapsUrl = (popup) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(popup.mapsQuery || `${popup.venue} ${popup.area}`)}`;

const fact = (name, body) => `<li class="row">${icon(name)}<span>${body}</span></li>`;

const emptyState = () => `
  <div class="event event--quiet">
    <div>
      <h3 class="h3">No pop-up on the calendar yet</h3>
      <p class="muted">Whole cakes are in the shop.</p>
    </div>
    <a class="btn" href="/shop">See the cakes</a>
  </div>`;

const preorderLabel = (phase) =>
  phase === "open"
    ? "Pre-order slices"
    : phase === "upcoming" || phase === "early"
      ? "See the flavours"
      : "See what's left";

/** The waitlist a pop-up's card should lead with: its own, until it closes. */
const joinable = (popup) => (popup?.waitlist && popup.waitlist.phase !== "closed" ? popup.waitlist : null);
const waitlistLabel = (waitlist) => (waitlist.phase === "open" ? "Join the waitlist" : "See the waitlist");
const waitlistWhen = (waitlist) =>
  waitlist.phase === "open"
    ? `Open until ${format.date.format(new Date(waitlist.closesAt))}`
    : `Opens ${format.date.format(new Date(waitlist.opensAt))}`;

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

/** The waitlist's poster: the words at the top of its own page, always over the red velvet cake. */
function renderWaitlist(waitlist) {
  const slot = $("#waitlist-slot");
  if (!waitlist || waitlist.phase === "closed") return;
  slot.innerHTML = `
    <div class="billboard">
      <div class="scene scene--blush scene--post scene--wide">
        <picture class="scene__room">
          <source media="(min-width: 641px)" srcset="/assets/art/room-blush-hero.svg">
          <img src="/assets/art/room-blush-post.svg" alt="" loading="lazy">
        </picture>
        <img class="scene__cake" src="/assets/art/cakes/red-velvet-rose-table.svg" width="310" height="326" alt="" loading="lazy">
        <div class="scene__words">
          <h3 class="scene__title">Save me<br>a slice.</h3>
          <p class="scene__line">${escapeHtml(waitlist.title)}.</p>
        </div>
      </div>
      <div class="billboard__actions">
        <a class="btn btn--ink btn--lg" href="${escapeHtml(waitlist.url)}">${waitlistLabel(waitlist)}</a>
        <p class="billboard__note">${waitlistWhen(waitlist)}.</p>
      </div>
    </div>`;
  slot.hidden = false;
}

function popupCard(next, phase) {
  const live = phase === "live";
  const notes = next.notes.map((n) => fact(n.icon, escapeHtml(n.text))).join("");
  const partners = next.partners
    .map((p) =>
      fact(
        p.icon,
        `${escapeHtml(p.label)} <a href="${escapeHtml(p.url)}" ${external}><strong>@${escapeHtml(p.handle)}</strong></a>`,
      ),
    )
    .join("");
  const waitlist = joinable(next);
  const day = [format.weekday, format.dayOfMonth, format.month].map((f) => f.format(next.startAt));
  // The cover takes the date's place, so the date moves in with the time.
  const cover = next.cover ? `/assets/img/${escapeHtml(next.cover)}` : "";
  const early = next.phase === "upcoming" || next.phase === "early";
  const opens = early && next.preorders && next.opensAt ? new Date(next.opensAt) : null;
  return `
    <article class="event" aria-labelledby="event-title">
      ${
        cover
          ? `<a class="event__cover" href="${escapeHtml(next.url)}" tabindex="-1" aria-hidden="true"><img src="${cover}.webp" alt="" loading="lazy" decoding="async"></a>`
          : `<p class="event__date"><span>${day[0]}</span><b>${day[1]}</b><span>${day[2]}</span></p>`
      }
      <div class="event__body">
        <div>
          <h3 class="h2" id="event-title">${escapeHtml(next.title)}</h3>
          <p class="event__when" id="event-when"></p>
        </div>
        <ul class="rows">
          ${fact("clock", cover ? `${day.join(" ")}, ${timeRange(next)}` : timeRange(next))}
          ${fact("pin", `${escapeHtml(next.venue)}<br><span class="muted">${escapeHtml(next.area)}</span>`)}
          ${notes}${partners}
          ${waitlist ? fact("mail", `Waitlist<br><span class="muted">${waitlistWhen(waitlist)}. Invited guests choose first.</span>`) : ""}
          ${opens ? fact("slice", `Pre-orders open to everyone<br><span class="muted">${format.short.format(opens)}, ${shortTime(opens)}</span>`) : ""}
        </ul>
        <div class="actions">
          ${waitlist ? `<a class="btn btn--ink" href="${escapeHtml(waitlist.url)}">${waitlistLabel(waitlist)}</a>` : ""}
          ${next.url && (next.preorders || waitlist) ? `<a class="btn${waitlist ? "" : " btn--ink"}" href="${escapeHtml(next.url)}">${next.preorders ? preorderLabel(next.phase) : "See the pop-up"}</a>` : ""}
          ${waitlist ? "" : `<a class="btn${next.preorders || live ? "" : " btn--ink"}" href="${mapsUrl(next)}" ${external}>Directions<span class="visually-hidden"> (opens in a new tab)</span></a>`}
          <button class="btn" type="button" id="add-cal">Add to calendar</button>
        </div>
      </div>
    </article>`;
}

function renderPopups({ next, later, past, phase }) {
  const slot = $("#event-slot");
  slot.innerHTML = next ? popupCard(next, phase) : emptyState();
  // One card, one button: the pop-up's card carries its own waitlist, and without a pop-up the waitlist's poster
  // already says what comes next.
  if (joinable(next)) $("#waitlist-slot").hidden = true;
  slot.hidden = !next && !$("#waitlist-slot").hidden;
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

/** "Starts in 3 days, 4 hours", kept right while the page is open; the page reloads when the moment comes. */
function startCountdown(next, phase) {
  const target = phase === "live" ? next.endAt : next.startAt;
  const unit = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const tick = () => {
    const at = now();
    if (at >= target) return location.reload();
    const [days, hours, minutes] = countdown(at, target);
    const left = days
      ? `${unit(days, "day")}${hours ? `, ${unit(hours, "hour")}` : ""}`
      : hours
        ? `${unit(hours, "hour")}${minutes ? `, ${unit(minutes, "minute")}` : ""}`
        : unit(Math.max(1, minutes), "minute");
    $("#event-when").textContent = phase === "live" ? `Open now, ${left} left` : `Starts in ${left}`;
  };
  tick();
  setInterval(tick, 10_000);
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

function renderCakes() {
  $("#lookbook").innerHTML = CAKES.map((cake) => {
    const src = `/assets/img/${escapeHtml(cake.image)}`;
    return `<li class="card">
        <div class="card__photo"><img src="${src}_s.webp" srcset="${src}_s.webp 520w, ${src}.webp 1200w" sizes="(max-width: 899px) 46vw, 320px" width="1200" height="1200" alt="" loading="lazy" decoding="async"></div>
        <h3 class="card__name"><a class="card__link" href="/shop/${escapeHtml(cake.slug)}">${escapeHtml(cake.name)}</a></h3>
        <p class="card__line">${escapeHtml(cake.line)}</p>
      </li>`;
  }).join("");
}

/* ---------- press ---------- */

function renderPress() {
  if (!PRESS.length) return;
  $("#press").hidden = false;
  $("#press-list").innerHTML = PRESS.map((p) => {
    const source = p.url
      ? `<a href="${escapeHtml(p.url)}" ${external}>${escapeHtml(p.outlet)}<span class="visually-hidden"> (opens in a new tab)</span></a>`
      : escapeHtml(p.outlet);
    return `<li><p class="press__quote">“${escapeHtml(p.quote)}”</p><p class="press__src">${source}, ${escapeHtml(p.date)}</p></li>`;
  }).join("");
}

/* ---------- the story ---------- */

/** Each drawing rises into place the first time it's scrolled to. */
function revealStory() {
  const reveal = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-in");
        reveal.unobserve(entry.target);
      }
    },
    { threshold: 0.2 },
  );
  for (const art of document.querySelectorAll(".chapter__art")) reveal.observe(art);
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
renderCakes();
renderPress();
revealStory();
startMusic();
$("#year").textContent = format.year.format(now());
