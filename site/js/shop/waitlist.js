// @ts-check
// The waitlist page. Join opens the questions over the page, one on a screen, in the room the poster showed: each
// answer adds a piece of cake, and the last one sends them all without a reload. Answers are kept for this tab, so
// checking WhatsApp mid-way loses nothing. Also the copy button and the countdowns, which the confirmation page uses
// too. Without this script every question shows below the poster and the form posts as it is.

import { botCheck, newBotCheck } from "./bot-check.js";
import { browserStorage } from "./box.js";
import "./code.js";
import { detailsError, forgetDetails, isEmail, loadDetails, saveDetails, sessionStore } from "./details.js";
import { suggestEmail } from "./email-hint.js";
import { COVER, cameraOn, createRoom, ENTER, hurry, play, REVEAL, STATE } from "./waitlist-room.js";

const $ = (/** @type {string} */ id) => document.getElementById(id);
const KEEP = "bic.waitlist";
const JOINED = "bic.waitlist.joined";
/** How long the code on the thank-you works: CODE_TTL_MS in worker/account/session.js. */
const CODE_MS = 15 * 60_000;
/** The fields on the last screen, in order. */
const DETAILS = ["name", "email", "phone"];
const local = browserStorage();

/**
 * A thank-you without its "Change my answers" link: that carries the signup's secret, which mustn't stay on a phone
 * someone else may use. Their account has the same link.
 * @param {string} html
 */
const withoutOwnLink = (html) => {
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const link of template.content.querySelectorAll('[data-own-link], a[href*="&k="]')) link.remove();
  return template.innerHTML;
};

/** Keep someone's thank-you on this device, to show when they come back. @param {string} id @param {string} html */
const remember = (id, html) => {
  try {
    local?.setItem(JOINED, JSON.stringify({ id, html: withoutOwnLink(html), at: Date.now() }));
  } catch {}
};

// ---- Countdowns: on its last day, "Last day" becomes "5 hours, 3 minutes left" ----

const DAY = 86_400_000;

/** @param {number} ms */
function left(ms) {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const unit = (/** @type {number} */ n, /** @type {string} */ w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (hours) return `${unit(hours, "hour")}, ${unit(mins, "minute")}`;
  return unit(Math.max(1, mins), "minute");
}

for (const el of /** @type {HTMLElement[]} */ (Array.from(document.querySelectorAll("[data-countdown]")))) {
  const target = Date.parse(el.dataset.countdown ?? "");
  if (Number.isNaN(target)) continue;
  const word = el.textContent;
  // Opening or closing changes the whole page, so the server draws the new one: once, when the countdown runs out
  // while the page is open, and a few seconds late so a phone whose clock runs fast doesn't beat the server. A page
  // that loads already past its moment (a fast clock again) just keeps the word, so it can never reload in a loop.
  let ahead = false;
  /** @type {ReturnType<typeof setInterval>} */
  let timer;
  const tick = () => {
    const ms = target - Date.now();
    if (ms > 0) {
      ahead = true;
      if (ms < DAY) el.textContent = `${left(ms)} left`;
      return;
    }
    clearInterval(timer);
    el.textContent = word;
    if (ahead) setTimeout(() => location.reload(), 5_000);
  };
  timer = setInterval(tick, 30_000);
  tick();
}

// ---- Copy ----

document.addEventListener("click", async (event) => {
  const button = /** @type {HTMLElement} */ (event.target).closest("[data-copy]");
  if (!(button instanceof HTMLButtonElement)) return;
  const label = button.querySelector("span") ?? button;
  const word = button.dataset.word ?? label.textContent ?? "";
  button.dataset.word = word;
  const text = button.dataset.copy ?? "";
  try {
    await navigator.clipboard.writeText(text);
    label.textContent = "Copied";
  } catch {
    // No clipboard: show the link itself, to copy by hand.
    label.textContent = text;
    return;
  }
  setTimeout(() => {
    label.textContent = word;
  }, 2500);
});

/** Which signup a thank-you's markup is for. @param {string} html */
const signupIn = (html) => /data-signup="([0-9a-f-]{36})"/.exec(html)?.[1] ?? "";

// Their confirmation link opened here: from now on the waitlist page says they're confirmed, not to go and confirm.
// Only for the signup made on this device: anyone can be sent a link to someone else's.
const confirmed = /** @type {HTMLElement | null} */ (document.querySelector("[data-confirmed]"));
if (confirmed) {
  try {
    const kept = JSON.parse(local?.getItem(JOINED) ?? "null");
    const signup = signupIn(confirmed.innerHTML);
    if (signup && typeof kept?.html === "string" && signupIn(kept.html) === signup)
      remember(confirmed.dataset.confirmed ?? "", confirmed.innerHTML);
  } catch {}
}

// ---- The questions ----

const flow = $("wl-flow");
const form = /** @type {HTMLFormElement | null} */ ($("wl-form"));
if (flow && form) start(flow, form);

/** @param {HTMLElement} flow @param {HTMLFormElement} form */
function start(flow, form) {
  const steps = /** @type {HTMLFieldSetElement[]} */ (Array.from(form.querySelectorAll(".wlq-step")));
  const last = steps.length - 1;
  const area = /** @type {HTMLElement} */ ($("wlq-steps"));
  const foot = /** @type {HTMLElement} */ ($("wlq-foot"));
  const go = /** @type {HTMLButtonElement} */ ($("wlq-go"));
  const keys = /** @type {HTMLElement} */ ($("wlq-keys"));
  const count = /** @type {HTMLElement} */ ($("wlq-count"));
  const note = /** @type {HTMLElement} */ ($("wlq-note"));
  const error = /** @type {HTMLElement} */ ($("wl-error"));
  const why = /** @type {HTMLTextAreaElement} */ ($("why"));
  const whyCount = /** @type {HTMLElement} */ ($("why-count"));
  const slip = /** @type {HTMLElement} */ ($("email-suggest"));
  const panel = /** @type {HTMLElement} */ ($("wl-panel"));
  const opener = $("wl-open");
  const poster = document.querySelector(".billboard .scene__cake");
  /** The browser's own bars: one colour for a light phone and one for a dark one. */
  const bars = /** @type {HTMLMetaElement[]} */ (Array.from(document.querySelectorAll('meta[name="theme-color"]')));
  const paper = bars.map((bar) => bar.content);
  const maxFlavours = Number(form.querySelector(".wlq-cakes")?.getAttribute("data-max") ?? 3);
  /** @type {string[]} */
  const notes = JSON.parse(flow.dataset.notes ?? "[]");
  const room = createRoom(
    /** @type {SVGSVGElement} */ (flow.querySelector(".room")),
    (flow.dataset.tops ?? "").split(" ").map(Number),
  );
  // The same question the stylesheet asks: words left and cake right, or the phone's layout.
  const wide = window.matchMedia("(min-width: 640px) and (min-aspect-ratio: 8 / 7)");
  const store = sessionStore();

  /** Whose answers this tab keeps: a new signup's, or those of the one being changed, so neither fills in the other. */
  const draftId = [form.dataset.waitlist, new FormData(form).get("w")].filter(Boolean).join(" ");

  /** "Answer for them" is for someone else, so nothing this device remembers is theirs. */
  const forAnother = new URLSearchParams(location.search).has("new");

  /** The question on screen, from 0. */
  let current = 0;
  /** How many of the cake's eight pieces are there at a question: a fair share each, and joining adds what is left. */
  const pieces = (/** @type {number} */ i) => Math.round((i * 8) / steps.length);
  let open = false;
  let sending = false;
  /** When the question on screen can first be tapped, by the page's clock. */
  let ready = 0;
  /** How the form was last touched: a pointer's type, or "" for the keyboard. */
  let pointer = "";
  /** An address kept after we asked whether it was a typo, so we ask once. */
  let keptEmail = "";

  // Over everything else on the page, which goes quiet while it is open.
  flow.classList.add("is-live");
  flow.hidden = true;
  flow.setAttribute("role", "dialog");
  flow.setAttribute("aria-modal", "true");
  flow.setAttribute("aria-label", "Join the waitlist");
  document.body.append(flow);

  fetch(`/assets/art/pieces/${flow.dataset.cake}.svg`)
    .then((response) => (response.ok ? response.text() : ""))
    .then((markup) => markup && room.fill(markup))
    .catch(() => {});
  // The count's and the note's letters are used nowhere else on the page, so they are fetched before they are needed.
  for (const font of ["500 16px 'DM Mono'", "700 26px Caveat"]) document.fonts?.load(font).catch(() => {});

  // ---- Answers ----

  const input = (/** @type {string} */ name) =>
    /** @type {HTMLInputElement[]} */ (Array.from(form.querySelectorAll(`[name="${name}"]`)));
  const chosen = (/** @type {string} */ name) => input(name).filter((i) => i.checked);
  const box = (/** @type {string} */ id) => /** @type {HTMLInputElement} */ ($(id));
  const text = (/** @type {string} */ id) => box(id).value.trim();
  /** What each question asks for, by name. */
  const NAMES = steps.map((step) => step.dataset.name ?? "");
  /** Questions one tap answers. */
  const oneTap = (/** @type {number} */ i) => ["slices", "source"].includes(NAMES[i]);

  /** What a question sends: itself, or the three fields on the last screen. @param {number} i */
  const fieldsOf = (i) => (NAMES[i] === "details" ? DETAILS : [NAMES[i]]);
  /** The question a field is on, or -1. @param {string} name */
  const stepOf = (name) => steps.findIndex((_, i) => fieldsOf(i).includes(name));

  /** What's wrong with an answer, or "" when it's fine. @param {string} name */
  const problem = (name) => {
    if (name === "slices") return chosen(name).length ? "" : "Select an option.";
    if (name === "flavours") return chosen(name).length ? "" : "Select at least one option.";
    if (name === "name") return detailsError(name, text(name));
    if (name === "phone") return detailsError(name, text(name));
    if (name !== "email") return "";
    const email = text("email");
    if (!email || isEmail(email)) return detailsError("email", email);
    if (!email.includes("@")) return "Email address must include @, e.g. you@example.com.";
    if (/@[^.\s]+$/.test(email)) return "Email address is incomplete. Include the domain ending, e.g. .com or .my.";
    return "Enter a valid email address, e.g. you@example.com.";
  };

  /** The first field of a question that still needs an answer, or "". @param {number} i */
  const wrongAt = (i) => fieldsOf(i).find(problem) ?? "";

  /** Show or clear the message under an answer. @param {string} name @param {string} message */
  const flag = (name, message) => {
    const el = $(`${name}-error`);
    if (!el) return;
    if (el.textContent === message && el.hidden === !message) return;
    el.textContent = message;
    el.hidden = !message;
    if (message) play(el, [{ opacity: 0 }, { opacity: 1 }], STATE);
    const field = $(name);
    if (field) field.setAttribute("aria-invalid", String(Boolean(message)));
  };

  const fail = (/** @type {string} */ message) => {
    error.textContent = message;
    error.hidden = !message;
    if (message) error.scrollIntoView({ block: "nearest" });
  };

  const countWhy = () => {
    const n = why.maxLength - why.value.length;
    // Only news once it's nearly full.
    whyCount.hidden = n > 60;
    whyCount.textContent = whyCount.hidden ? "" : `${n} character${n === 1 ? "" : "s"} left`;
    // Browsers without field-sizing need telling how tall the answer is.
    if (!CSS.supports("field-sizing", "content") && !why.closest("fieldset")?.hidden) {
      why.style.height = "auto";
      why.style.height = `${why.scrollHeight + 3}px`;
    }
  };

  /** At the flavour limit, the rest wait until one is taken off, so the votes stay meaningful. */
  const limitFlavours = () => {
    const full = chosen("flavours").length >= maxFlavours;
    for (const box of input("flavours")) box.disabled = full && !box.checked;
  };

  const fields = () => {
    const data = new FormData(form);
    /** @type {Record<string, string | string[]>} */
    const out = {};
    for (const key of new Set(data.keys())) {
      if (key === "website" || key === "cf-turnstile-response") continue;
      const all = data.getAll(key).map(String);
      out[key] = key === "flavours" ? all : (all[0] ?? "");
    }
    return out;
  };

  const keep = () => {
    try {
      store?.setItem(KEEP, JSON.stringify({ id: draftId, step: current, fields: fields() }));
    } catch {}
  };
  const forget = () => {
    try {
      store?.removeItem(KEEP);
    } catch {}
  };

  /** Put back this tab's answers, or else the details last used on this device. Returns the question to open at. */
  const restore = () => {
    /** @type {{ id?: string, step?: number, fields?: Record<string, unknown> } | null} */
    let kept = null;
    try {
      kept = JSON.parse(store?.getItem(KEEP) ?? "null");
    } catch {}
    if (kept && kept.id === draftId) {
      for (const [key, value] of Object.entries(kept.fields ?? {})) {
        const values = Array.isArray(value) ? value.map(String) : [String(value)];
        for (const el of input(key)) {
          if (el.type === "radio" || el.type === "checkbox") el.checked = values.includes(el.value);
          else if (el.type !== "hidden") el.value = values[0] ?? "";
        }
      }
      return reachable(Number(kept.step) || 0);
    }
    const before = forAnother ? null : loadDetails(local);
    for (const id of /** @type {const} */ (["name", "email", "phone"])) {
      if (!box(id).value && before?.[id]) box(id).value = before[id];
    }
    return 0;
  };

  /** A question can be opened once every one before it is answered. @param {number} i */
  const reachable = (i) => {
    const to = Math.max(0, Math.min(Math.trunc(i), last));
    const stop = steps.findIndex((_, n) => n < to && wrongAt(n));
    return stop < 0 ? to : stop;
  };

  // ---- The room and the words ----

  /** The height the keyboard leaves, and whether it is up. */
  const screen = () => {
    const view = window.visualViewport;
    const full = document.documentElement.clientHeight;
    // Pinched in, the visible part says nothing about the keyboard.
    const height = view && view.scale <= 1.01 ? Math.min(view.height, full) : full;
    // Some browsers shrink the page itself for the keyboard, so a very short screen counts as well.
    return { width: flow.clientWidth, height, typing: !wide.matches && (full - height > 140 || height < 520) };
  };

  /** Where the room stands for the question on screen: clear of its words, and as close to the design as fits. */
  const frame = () => {
    const { width, height, typing } = screen();
    const footTop = area.getBoundingClientRect().bottom;
    const step = steps[current];
    const words = area.getBoundingClientRect().top + step.offsetTop + step.offsetHeight - area.offsetTop;
    const top = room.topAt(pieces(current));
    const tall = current ? 268 - top : 0;
    if (wide.matches) {
      const u = Math.max(0.45, Math.min(width / 1440, height / 900, 1.4));
      const camera = { k: 1.75 * u, x: width * 0.7535, y: height * 0.7422 };
      const glow = { x: camera.x - 279 * u, y: camera.y - 552 * u, size: 205 * u };
      return { camera, glow, words: 0, gap: 64 * u };
    }
    const grow = Math.max(1, Math.min(width / 390, height / 780, 1.7));
    let k = typing ? 0.55 : 0.95 * grow;
    let y = footTop - (typing ? 27 : 146 * grow);
    // Too close to the words: the table comes down first, then everything gets smaller, and on the shortest screens the
    // cake sinks behind the button rather than cover an answer.
    const lowest = footTop + (typing ? 24 : -60);
    y = Math.max(y, Math.min(lowest, words + 12 + tall * k));
    if (tall && y - tall * k < words - 6) k = Math.max(typing ? 0.34 : 0.6, (y - words) / tall);
    if (tall) y = Math.max(y, words + 6 + tall * k);
    const camera = { k, x: typing ? width - 94 : width / 2, y };
    const glow = typing
      ? { x: 20, y: y - 108, size: 80 }
      : { x: camera.x - 181 * grow, y: y - 158 * grow, size: 116 * grow };
    return { camera, glow, words: typing ? height : words, gap: 42 * grow };
  };

  /** Answers that go on below the button fade out there, so it shows there is more to scroll to. */
  const more = () => {
    area.classList.toggle("has-more", area.scrollHeight - area.clientHeight - area.scrollTop > 8);
  };

  /** Fit the screen as it is now. @param {import("./waitlist-room.js").Motion & { delay?: number }} [motion] */
  const layout = (motion) => {
    const { height, typing } = screen();
    flow.style.setProperty("--h", `${height}px`);
    flow.classList.toggle("is-typing", typing);
    flow.classList.toggle("is-tight", typing && height < 470);
    const { camera, glow, words, gap } = frame();
    room.move(camera, glow, motion);
    more();
    const top = current ? room.topAt(pieces(current)) : 262;
    const y = camera.y - (268 - top) * camera.k - gap;
    note.hidden = y < words + 4;
    note.style.transform = `translate(${camera.x}px, ${y}px) translateX(-50%)`;
  };

  /** The words around the question: the count, the button and what the keyboard can do. */
  const dress = () => {
    const name = NAMES[current];
    const answered = Boolean(chosen(name).length);
    const pass = (name === "source" && !answered) || (name === "why" && !text(name));
    // One tap moves on, so there is a button only to pass, or to go on with the answer already there.
    const action = current === last ? "Join the waitlist" : pass ? "Skip" : "Continue";
    flow.classList.toggle("has-go", !oneTap(current) || name === "source" || answered);
    flow.classList.toggle("is-first", current === 0);
    go.textContent = action;
    go.classList.toggle("btn--ink", !pass);
    count.textContent = `${current + 1} of ${steps.length}`;
    keys.textContent = steps[current].dataset.keys ?? "";
    note.textContent = notes[pieces(current)] ?? "";
  };

  /**
   * Put the cursor where the answer goes. On a phone that opens the keyboard, so only for the details at the end, and
   * only when one is missing: filled in from last time, they need reading, not typing.
   */
  const focusAnswer = () => {
    const step = steps[current];
    const field = /** @type {HTMLElement | null} */ (
      step.querySelector(".wlq-line, input:checked") ?? step.querySelector("input:not(:disabled)")
    );
    const missing = NAMES[current] === "details" ? wrongAt(current) : "";
    const target = missing ? box(missing) : pointer === "touch" ? step.querySelector("legend") : field;
    /** @type {HTMLElement | null} */ (target)?.focus({ preventScroll: true });
  };

  const rise = [
    { opacity: 0, transform: "translateY(20px)" },
    { opacity: 1, transform: "none" },
  ];
  const leave = [
    { opacity: 1, transform: "none" },
    { opacity: 0, transform: "translateY(-20px)" },
  ];

  /**
   * Go to another question. `tapped`: an answer was just picked, so it is seen filling before the words leave.
   * @param {number} to @param {{ tapped?: boolean }} [options]
   */
  const show = (to, { tapped = false } = {}) => {
    if (to === current) return;
    hurry();
    const old = steps[current];
    const next = steps[to];
    const back = to < current;
    const wait = tapped ? STATE.duration : 0;
    const out = back ? { ...ENTER, duration: 100 } : { ...ENTER, delay: wait };
    const enter = back ? { ...ENTER, duration: 140, delay: 100 } : { ...ENTER, delay: wait + ENTER.duration };
    current = to;
    next.hidden = false;
    // Before the old question goes quiet: a phone's keyboard closes the moment nothing it can type in has focus.
    focusAnswer();
    old.inert = true;
    play(old, back ? [...rise].reverse() : leave, out, () => {
      old.hidden = true;
      old.inert = false;
      dress();
      layout();
    });
    play(note, [{ opacity: 1 }, { opacity: 0 }], out, () => play(note, [{ opacity: 0 }, { opacity: 1 }], ENTER));
    play(next, back ? [...leave].reverse() : rise, enter);
    ready = performance.now() + enter.delay;
    area.scrollTop = 0;
    if (NAMES[to] === "why") countWhy();
    room.build(pieces(to), back ? ENTER : { ...COVER, delay: wait + 120 });
    keep();
  };

  // ---- The browser's Back button goes back a question, then out ----

  /** How many of this tab's history entries are ours. */
  const depth = () => Number(history.state?.waitlistDepth) || 0;
  const visit = (/** @type {number} */ step) => {
    // Coming back to the page's own entry, the browser would scroll it to where it was, under the thank-you.
    if (!depth()) history.scrollRestoration = "manual";
    history.pushState({ waitlist: step, waitlistDepth: depth() + 1 }, "", location.pathname + location.search);
  };
  /** Back to the page's own entry, which has the poster or the thank-you. */
  const unwind = () => {
    if (depth()) history.go(-depth());
  };

  /** @param {number} to @param {{ tapped?: boolean }} [options] */
  const forward = (to, options) => {
    visit(to);
    show(to, options);
  };
  const goBack = () => {
    if (current === 0) return;
    if (depth() > 1) history.back();
    else {
      history.replaceState({ waitlist: current - 1, waitlistDepth: depth() }, "");
      show(current - 1);
    }
  };
  window.addEventListener("popstate", (event) => {
    const step = event.state?.waitlist;
    if (sending) return;
    if (typeof step === "number") {
      if (open) show(reachable(step));
      else if (!panel.querySelector(".wl-done")) openAt(step);
    } else if (open) shut();
  });

  // ---- Opening and closing ----

  /** Where the poster's own light falls: CAMERAS in tools/art/room.mjs. @returns {import("./waitlist-room.js").Light} */
  const posterLight = (/** @type {import("./waitlist-room.js").Camera} */ { k, x, y }) => {
    const [lx, ly, size] = window.matchMedia("(min-width: 641px)").matches ? [-230, 22, 1.5] : [-56, -2, 1.55];
    return { x: x + (lx - 155) * k, y: y + (ly - 268) * k, size: size * 100 * k };
  };
  /** The poster, if it can be seen to open from or close to. */
  const posterCamera = () => {
    const box = poster?.getBoundingClientRect();
    return poster && box?.width && box.bottom > 0 && box.top < window.innerHeight ? cameraOn(poster) : null;
  };
  /** Quiet the page behind, or wake it. @param {boolean} on */
  const cover = (on) => {
    document.documentElement.classList.toggle("wl-open", on);
    for (const el of document.body.children) if (el !== flow && el instanceof HTMLElement) el.inert = on;
    tint();
  };
  /** The browser's bars take the wall's colour while the questions are open. */
  const tint = () => {
    const wall = getComputedStyle(flow).backgroundColor;
    bars.forEach((bar, i) => {
      bar.content = open ? wall : paper[i];
    });
  };
  // The phone can go dark while the questions are open, at sunset for one.
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", tint);

  /** Open at a question. `moving`: from a tap, so the poster's room becomes this one. @param {number} step @param {boolean} [moving] */
  const openAt = (step, moving = false) => {
    if (open) return;
    hurry();
    open = true;
    current = reachable(step);
    const from = moving ? posterCamera() : null;
    steps.forEach((s, i) => {
      s.hidden = i !== current;
    });
    flow.hidden = false;
    cover(true);
    dress();
    if (NAMES[current] === "why") countWhy();
    if (from) {
      // The room starts exactly over the poster with its cake whole; the cake fades and the stand moves to its place.
      room.set(8);
      room.move(from, posterLight(from));
      play(flow, [{ opacity: 0 }, { opacity: 1 }], { ...ENTER, duration: 120 });
      layout({ ...COVER, delay: 120 });
      room.build(pieces(current), { ...COVER, delay: 120 }, "fade");
    } else {
      room.set(pieces(current));
      layout();
    }
    const enter = { ...ENTER, delay: from ? 480 : 0 };
    if (moving)
      for (const el of [steps[current], note]) play(el, el === note ? [{ opacity: 0 }, { opacity: 1 }] : rise, enter);
    if (from)
      for (const el of [form.querySelector(".wlq__bar"), foot])
        if (el) play(el, [{ opacity: 0 }, { opacity: 1 }], { ...ENTER, delay: 240 });
    ready = performance.now() + enter.delay;
    focusAnswer();
  };

  const shut = () => {
    if (!open) return;
    hurry();
    open = false;
    cover(false);
    const to = posterCamera();
    if (to) {
      room.move(to, posterLight(to), COVER);
      room.build(8, COVER, "fade");
    }
    play(form, [{ opacity: 1 }, { opacity: 0 }], { ...ENTER, duration: 120 });
    play(note, [{ opacity: 1 }, { opacity: 0 }], { ...ENTER, duration: 120 });
    play(flow, [{ opacity: 1 }, { opacity: 0 }], { ...ENTER, delay: to ? 240 : 0, duration: 180 }, () => {
      flow.hidden = true;
    });
    opener?.focus({ preventScroll: true });
  };
  const close = () => {
    keep();
    shut();
    unwind();
  };

  // ---- Joined ----

  /**
   * The thank-you in place of the poster, with a way back to the questions: to fix the address just typed, or, coming
   * back later, for a second person on the same phone.
   * @param {string} markup @param {boolean} returning @param {boolean} [fresh]  Their code still works.
   */
  const showJoined = (markup, returning, fresh = false) => {
    panel.innerHTML = markup;
    const change = /** @type {HTMLElement | null} */ (panel.querySelector("[data-change]"));
    if (change && !returning) {
      change.hidden = false;
      change.addEventListener("click", () => {
        again(stepOf("email"));
        box("email").focus({ preventScroll: true });
        box("email").select();
      });
    }
    if (!returning) return;
    // Looking for the code in their email can reload this page, so its box stays while it works. After that the account
    // asks for a new one, or opens if they've signed in since.
    const code = panel.querySelector(".code-form, .wl-done__open");
    if (code && !fresh) {
      const words = panel.querySelector(".wl-done__words p + p");
      if (words)
        words.textContent =
          "If you haven’t entered your code yet, confirm your email in your account to improve your chance of an invitation.";
      for (const done of panel.querySelectorAll(".wl-done__resend, [data-last-step]")) done.remove();
      code.replaceWith(
        Object.assign(document.createElement("a"), {
          className: "btn btn--ink wl-done__open",
          href: "/account",
          textContent: "Go to my account",
        }),
      );
    }
    const other = document.createElement("p");
    other.className = "wl-other";
    const button = Object.assign(document.createElement("button"), {
      type: "button",
      className: "link-btn",
      textContent: "Use different details",
    });
    button.addEventListener("click", () => {
      form.reset();
      forgetDetails(local);
      limitFlavours();
      again(0);
    });
    // One kept since before accounts, or from the emailed link, has no way in of its own.
    if (!fresh && !panel.querySelector('a[href="/account"]'))
      other.append(
        Object.assign(document.createElement("a"), { href: "/account", textContent: "Go to my account" }),
        " ",
      );
    other.append("Not you? ", button);
    panel.append(other);
  };
  /** Forget the thank-you and ask again. @param {number} step */
  const again = (step) => {
    try {
      local?.removeItem(JOINED);
    } catch {}
    visit(step);
    openAt(step, true);
    panel.replaceChildren();
  };
  /** @returns {{ html: string, fresh: boolean } | null} */
  const remembered = () => {
    try {
      const kept = JSON.parse(local?.getItem(JOINED) ?? "null");
      if (kept?.id !== form.dataset.waitlist || typeof kept.html !== "string") return null;
      return { html: withoutOwnLink(kept.html), fresh: Date.now() - Number(kept.at ?? 0) < CODE_MS };
    } catch {
      return null;
    }
  };

  /** The answers are saved: the last piece lands and the room moves to the thank-you behind it. @param {string} markup */
  const celebrate = (markup) => {
    hurry();
    open = false;
    showJoined(markup, false);
    cover(false);
    window.scrollTo(0, 0);
    const done = $("wl-done");
    const cake = done?.querySelector(".room");
    const light = done?.querySelector(".room__light");
    const out = [form, note];
    for (const el of out) play(el, leave, ENTER);
    room.build(8, { ...COVER, delay: 120 });
    if (cake && light) {
      // Its light sits where the stylesheet puts it, so it is read back off the page.
      const camera = cameraOn(cake);
      const m = new DOMMatrixReadOnly(getComputedStyle(light).transform);
      const glow = {
        x: camera.x + (m.e - 155) * camera.k,
        y: camera.y + (m.f - 268) * camera.k,
        size: m.a * 100 * camera.k,
      };
      room.move(camera, glow, { ...COVER, delay: 240 });
    }
    play(flow, [{ opacity: 1 }, { opacity: 0 }], { ...ENTER, delay: 480, duration: 200 }, () => {
      flow.hidden = true;
    });
    const rises = (
      /** @type {string} */ part,
      /** @type {import("./waitlist-room.js").Motion & { delay: number }} */ m,
    ) => {
      const el = done?.querySelector(part);
      if (el) play(el, rise, m);
    };
    rises(".wl-done__title", { ...REVEAL, delay: 480 });
    rises(".wl-done__words", { ...ENTER, delay: 480 });
    // Apart, because the share button is fixed to a phone's screen, which it would leave inside a moving parent.
    rises(".wl-done__share > p", { ...ENTER, delay: 540 });
    rises(".wl-done__actions", { ...ENTER, delay: 540 });
    done?.focus({ preventScroll: true });
    unwind();
  };

  // ---- Answering ----

  /** Was that tap too soon? A tap never waits: it finishes the move, and counts if there was something to tap. */
  const tooSoon = () => {
    const soon = performance.now() < ready;
    if (soon) {
      ready = 0;
      hurry();
    }
    return soon;
  };

  /** The answer on screen is done: check it, then go on. @param {{ tapped?: boolean }} [options] */
  const advance = (options) => {
    if (sending) return;
    const wrong = wrongAt(current);
    if (wrong) {
      for (const name of fieldsOf(current)) flag(name, problem(name));
      layout(ENTER);
      ($(wrong) ?? input(wrong)[0])?.focus();
      $(`${wrong}-error`)?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (NAMES[current] === "details" && slipped(() => advance())) return;
    if (current === last) send();
    else forward(current + 1, options);
  };

  /** Enter in one of the details: on to the next that needs filling in, or join. @param {string} name */
  const onward = (name) => {
    const wrong = problem(name);
    flag(name, wrong);
    if (wrong) {
      layout(ENTER);
      $(`${name}-error`)?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (name === "email" && slipped(() => onward(name))) return;
    const next = DETAILS.slice(DETAILS.indexOf(name) + 1).find(problem) ?? wrongAt(current);
    if (next) box(next).focus();
    else advance();
  };

  /**
   * The invitation goes to this address, so a likely slip is worth one question. Going on again keeps it as typed.
   * @param {() => void} then  What to do once they take the suggestion. @returns {boolean} Whether it asked.
   */
  const slipped = (then) => {
    const email = text("email");
    const meant = email === keptEmail ? null : suggestEmail(email);
    if (!meant) return false;
    keptEmail = email;
    offer(meant, then);
    return true;
  };

  /** Ask about a likely slip in the address, or stop asking. @param {string} [meant] @param {() => void} [then] */
  const offer = (meant, then) => {
    slip.hidden = !meant;
    slip.replaceChildren();
    if (!meant) return;
    const ask = document.createElement("p");
    ask.textContent = "Did you mean this address?";
    const chip = Object.assign(document.createElement("button"), {
      type: "button",
      className: "chip",
      textContent: meant,
    });
    chip.addEventListener("click", () => {
      box("email").value = meant;
      offer();
      keep();
      then?.();
    });
    slip.append(ask, chip);
    play(slip, [{ opacity: 0 }, { opacity: 1 }], STATE);
    layout(ENTER);
    slip.scrollIntoView({ block: "nearest" });
  };

  const send = async () => {
    // Every answer is checked again, in order, in case one was changed by a restored tab.
    const wrong = steps.findIndex((_, i) => wrongAt(i));
    if (wrong >= 0) {
      flag(wrongAt(wrong), problem(wrongAt(wrong)));
      forward(wrong);
      return;
    }
    sending = true;
    go.disabled = true;
    go.textContent = "Joining…";
    fail("");
    const ready = () => {
      sending = false;
      go.disabled = false;
      go.textContent = "Join the waitlist";
    };
    const body = { ...fields(), website: box("website").value, ...(await botCheck(form)) };
    try {
      const response = await fetch("/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
      });
      const data = /** @type {{ ok?: boolean, html?: string, url?: string, error?: string, field?: string }} */ (
        await response.json().catch(() => ({}))
      );
      // Signed in, their account fills forms in, and there is no code to enter.
      if (response.ok && data.html)
        saveDetails(local, { name: text("name"), email: text("email"), phone: text("phone") });
      if (response.ok && data.url) {
        forget();
        location.assign(data.url);
        return;
      }
      ready();
      if (response.ok && data.ok && data.html) {
        forget();
        remember(form.dataset.waitlist ?? "", data.html);
        // They can send the form again from here, with a different email or for someone else.
        newBotCheck();
        celebrate(data.html);
        return;
      }
      const field = data.field ?? "";
      const at = stepOf(field);
      if (at >= 0 && $(`${field}-error`)) {
        if (at !== current) forward(at);
        flag(field, data.error ?? "Invalid entry.");
        $(field)?.focus();
      } else fail(data.error ?? "Something went wrong. Try again.");
    } catch {
      ready();
      fail("Connection failed. Check your connection and try again.");
    }
    layout(ENTER);
    newBotCheck();
  };

  // ---- Wiring ----

  flow.addEventListener(
    "pointerdown",
    (event) => {
      pointer = event.pointerType || "mouse";
    },
    true,
  );
  flow.addEventListener(
    "click",
    (event) => {
      const target = /** @type {HTMLElement} */ (event.target);
      if (target.closest("#wlq-close") || !tooSoon()) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  area.addEventListener("scroll", more, { passive: true });
  // Safari shows a tile or a button pressed only on a page that listens for touches.
  flow.addEventListener("touchstart", () => {}, { passive: true });
  // Tapping the button while typing leaves the cursor where it is, so the keyboard doesn't drop between questions.
  go.addEventListener("mousedown", (event) => {
    if (document.activeElement?.matches(".wlq-line")) event.preventDefault();
  });
  $("wlq-close")?.addEventListener("click", close);
  for (const button of flow.querySelectorAll("[data-back]")) button.addEventListener("click", goBack);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    advance();
  });

  form.addEventListener("click", (event) => {
    const target = event.target;
    // One tap answers and moves on, even on the answer already picked. Keyboards stay put: arrow keys change a radio
    // group's choice, and click it, as they move through it.
    if (target instanceof HTMLInputElement && target.type === "radio" && pointer) {
      flag(target.name, "");
      keep();
      advance({ tapped: true });
    }
  });
  form.addEventListener("change", (event) => {
    const target = /** @type {HTMLInputElement} */ (event.target);
    if (target.type !== "radio" && target.type !== "checkbox") return;
    flag(target.name, "");
    if (target.name === "flavours") limitFlavours();
    if (!pointer) dress();
    keep();
  });
  form.addEventListener("input", (event) => {
    const target = /** @type {HTMLInputElement} */ (event.target);
    if (target.type === "radio" || target.type === "checkbox") return;
    if (target.id === "why") {
      const tall = () => why.offsetHeight + whyCount.offsetHeight;
      const was = tall();
      countWhy();
      dress();
      if (tall() !== was) layout(ENTER);
    }
    if (target.id === "email" && !slip.hidden) offer();
    flag(target.id, "");
    fail("");
    keep();
  });

  document.addEventListener("keydown", (event) => {
    if (!open || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const target = /** @type {HTMLElement} */ (event.target);
    const typing = target.matches("textarea, input:not([type=radio], [type=checkbox])");
    if (event.key === "Escape") {
      // Left to itself, the browser takes Escape as "stop", and calls off the step back through its history.
      event.preventDefault();
      close();
      return;
    }
    pointer = "";
    if (event.key === "Enter") {
      // Shift makes a new line in the long answer, and Enter still presses a button or opens a link.
      if (target.closest("button, a") || (event.shiftKey && target === why)) return;
      event.preventDefault();
      if (event.repeat || tooSoon()) return;
      if (DETAILS.includes(target.id)) onward(target.id);
      else advance();
      return;
    }
    if (typing || event.repeat || event.key.length !== 1) return;
    const options = Array.from(steps[current].querySelectorAll(".wlq-answer input"));
    const at =
      NAMES[current] === "slices" ? Number(event.key) - 1 : event.key.toLowerCase().charCodeAt(0) - "a".charCodeAt(0);
    const option = options[at];
    if (!(option instanceof HTMLInputElement) || option.disabled) return;
    event.preventDefault();
    if (tooSoon()) return;
    if (option.type === "checkbox") {
      option.click();
      return;
    }
    option.checked = true;
    flag(option.name, "");
    keep();
    advance({ tapped: true });
  });

  // The keyboard coming up, a turned phone or a resized window. Moves already under way carry on.
  let queued = 0;
  const refit = () => {
    if (!open) return;
    cancelAnimationFrame(queued);
    queued = requestAnimationFrame(() => {
      layout(ENTER);
      // The keyboard can come up over the field it is for, now that there are three on a screen.
      const field = document.activeElement;
      if (field?.matches(".wlq-line")) field.scrollIntoView({ block: "nearest" });
    });
  };
  window.addEventListener("resize", refit);
  window.visualViewport?.addEventListener("resize", refit);
  // Safari slides the page up to show a field the keyboard would cover. The questions scroll to it themselves, so it slides back.
  window.visualViewport?.addEventListener("scroll", () => {
    if (open && window.scrollY) window.scrollTo(0, 0);
  });

  opener?.addEventListener("click", (event) => {
    event.preventDefault();
    pointer = /** @type {PointerEvent} */ (event).pointerType || (event.detail ? "mouse" : "");
    visit(current);
    openAt(current, true);
  });

  // ---- As the page loads ----

  // A post from before this script was ready can come back refused: open at the answer it is about.
  const refused = steps.findIndex((s) => s.querySelector(".wlq-help--error:not([hidden])"));
  current = refused >= 0 ? refused : restore();
  limitFlavours();
  countWhy();
  // The email's "Change my answers" link is for answering again, so it opens the questions.
  const changing = input("k").length > 0;
  const before = refused < 0 && !changing && !forAnother ? remembered() : null;
  // Someone who joined on this device sees their thank-you and share link when they come back, not the questions.
  if (before) showJoined(before.html, true, before.fresh);
  else if (refused >= 0) openAt(refused);
  // A reload stays on its question; #join is a tap on the button from before this script was ready.
  else if (typeof history.state?.waitlist === "number") openAt(history.state.waitlist);
  else if (location.hash === "#join") {
    history.replaceState(null, "", location.pathname + location.search);
    // Most come here from the pop-up's own button. On a phone, that was a tap.
    if (window.matchMedia("(pointer: coarse)").matches) pointer = "touch";
    visit(current);
    openAt(current, true);
  }
}
