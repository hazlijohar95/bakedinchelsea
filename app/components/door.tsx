// Door mode. The guest list is downloaded when the screen opens and kept in IndexedDB, and every tap is queued there
// before it is sent, so the door keeps working without signal and nothing is lost if the page reloads. The server
// applies each queued tap once, by its id, and answers with the fresh guest list (worker/popups/door.js).
//
// React draws the frame once. Inside it, the parts that change with every sync are drawn from the markup in
// app/lib/door-view.js, and replaced only when their markup changes, so a background sync never resets what Marina is
// doing: focus, a half-chosen swap, the camera. startDoor holds that state, the queue and the camera.

import { useBlocker } from "@tanstack/react-router";
import { memo, useEffect, useRef } from "react";
import { ask } from "../lib/ask.js";
import {
  CAMERA_FAILED,
  type Device,
  NO_STORAGE,
  notesFor,
  outcomeIn,
  outgoing,
  type Queued,
  REFUSED,
  resultsIn,
  SIGNED_OUT,
  snapshotIn,
  syncLine,
} from "../lib/door-queue.js";
import * as store from "../lib/door-store.js";
import {
  checkText,
  codeInLink,
  doorHours,
  doorIsDone,
  findGuests,
  guestPanel,
  type Item,
  issuesList,
  linesList,
  onEnter,
  resultsList,
  type Selection,
  type Snapshot,
  tally,
  type View,
  view,
  walkinBar,
} from "../lib/door-view.js";
import { qrReader } from "../lib/qr-reader.js";
import { screenAwake } from "../lib/screen-awake.js";
import { A, headingOf } from "./ui";

const LEAVE = "You have unsynced check-ins on this device. Exit anyway?";

/** Whether the camera stays on between passes, kept on this phone. It does until she says otherwise. */
const KEEP = "bic.door.keep";

const FOCUS_KEYS = ["walkin", "unwalkin", "check", "guest", "swap"];
const FOCUS_FLAGS = ["data-undo", "data-redeem", "data-close", "data-sync", "data-clear-issues"];

/** A selector that finds the same control again after a redraw. */
function selectorFor(el: Element): string | null {
  if (!(el instanceof HTMLElement)) return null;
  for (const key of FOCUS_KEYS) {
    const value = el.dataset[key];
    if (value !== undefined) return `[data-${key}="${CSS.escape(value)}"]`;
  }
  const flag = FOCUS_FLAGS.find((f) => el.hasAttribute(f));
  return flag ? `[${flag}]` : null;
}

/** Whether the shop itself answered with its sign-in page. A venue's own Wi-Fi page isn't a reason to lose the list. */
const sentToSignIn = (response: Response) =>
  response.redirected && response.url.startsWith(`${location.origin}/admin/login`);

/** An element of the door's frame, which React drew before startDoor runs. */
function part<T extends HTMLElement>(id: string, kind: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof kind)) throw new Error(`The check-in screen is missing #${id}`);
  return el;
}

/**
 * Run door mode in the frame React drew. Answers how many taps are still waiting, for leaving the screen, and a
 * stop for when it goes away.
 */
function startDoor(popupId: string): { waiting: () => number; stop: () => void } {
  const root = part("door", HTMLElement);
  const query = part("door-query", HTMLInputElement);
  const codeForm = part("door-code", HTMLFormElement);
  const syncEl = part("door-sync", HTMLElement);
  const scanning = part("door-scanning", HTMLElement);
  const scanButton = part("door-scan", HTMLButtonElement);
  const keep = part("door-keep", HTMLInputElement);
  const cameraEl = part("door-camera", HTMLElement);
  const video = part("door-video", HTMLVideoElement);
  const cameraClose = part("door-camera-close", HTMLButtonElement);
  const results = part("door-results", HTMLElement);
  const found = part("door-found", HTMLElement);
  const panel = part("door-guest", HTMLElement);
  const issuesEl = part("door-issues", HTMLElement);
  const alertEl = part("door-alert", HTMLElement);
  const tallyEl = part("door-tally", HTMLElement);
  const walkinsEl = part("door-walkins", HTMLElement);

  // ---- State ----

  let gone = false;
  let snap: Snapshot | null = null;
  let queue: Queued[] = [];
  let selection: Selection | null = null;
  let syncing = false;
  /** Whether Marina asked for this sync herself; only then does the status say it is checking. */
  let manualSync = false;
  /** Where this browser can't store anything, door mode still works while there is signal, and says so. */
  let noStorage = false;
  const scrollMode: ScrollBehavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  let lastSync: { at: number; problem: string | null } = { at: 0, problem: null };
  let device: Device = { walkins: [], issues: [], handed: [] };
  /** Taps this page queued and hasn't posted yet. Only these can be dropped on undo; once posted, the server may already have applied one. */
  const unsent = new Set<string>();
  /** What asking CHIP about the open pass has said, keyed by its code, so a redraw keeps it. */
  let checking = { id: "", text: "" };
  /** When the open pass last changed state, so a tap meant for the button that was just there is ignored. */
  let panelChangedAt = 0;
  const newId = () => crypto.randomUUID();

  const saveDevice = () => store.saveDevice(popupId, device).catch(() => {});
  /** Once the door has closed and every tap is in, the guest list goes from the phone and stays only on this screen. */
  const saveSnapshot = (s: Snapshot) =>
    (doorIsDone(s, Date.now()) && queue.length === 0
      ? store.forgetSnapshot(popupId)
      : store.saveSnapshot(popupId, s)
    ).catch(() => {});

  /** Signed out: the guest list leaves the screen and the phone. Taps not yet sent stay, and sync once she's back. */
  function forgetGuests() {
    snap = null;
    selection = null;
    checking = { id: "", text: "" };
    device.handed = [];
    saveDevice();
    store.forgetSnapshot(popupId).catch(() => {});
    query.value = "";
    for (const el of [panel, results, tallyEl, walkinsEl]) setHtml(el, "");
    found.textContent = "";
  }

  function warn(issue: string) {
    device.issues.push(issue);
    saveDevice();
    alertEl.textContent = issue;
  }

  // ---- Rendering ----

  const drawn = new WeakMap<HTMLElement, string>();

  /**
   * Replace an element's markup only when it changed. A control that had keyboard focus keeps it across the redraw;
   * if it is gone or disabled, focus stays in the section. `restore` puts back state the markup doesn't carry, such
   * as an open <details>, before focus looks for the control inside it.
   */
  function setHtml(el: HTMLElement, markup: string, restore?: () => void) {
    if (drawn.get(el) === markup) return false;
    drawn.set(el, markup);
    const focused = document.activeElement;
    const hadFocus = Boolean(focused && el.contains(focused));
    const refocus = focused && hadFocus ? selectorFor(focused) : null;
    el.innerHTML = markup;
    restore?.();
    if (hadFocus) {
      const again = refocus ? el.querySelector(refocus) : null;
      if (again instanceof HTMLElement && !again.matches(":disabled")) again.focus({ preventScroll: true });
      else el.focus({ preventScroll: true });
    }
    return true;
  }

  function renderSync() {
    const line = syncLine({
      loaded: snap !== null,
      problem: lastSync.problem,
      syncing,
      manual: manualSync,
      waiting: queue.length,
      at: lastSync.at,
    });
    // The line is a live region: it is written only when its words change, and a background check leaves it alone.
    if (!line) return;
    syncEl.dataset.state = line.state;
    if (syncEl.textContent !== line.text) syncEl.textContent = line.text;
  }

  function renderGuest(v: View | null) {
    const shown = selection;
    const panelView =
      snap && shown && v
        ? guestPanel({
            selection: shown,
            view: v,
            popup: snap.popup,
            now: Date.now(),
            handedHere: shown.kind === "guest" && device.handed.includes(shown.id),
            checking: checking.id === (shown.kind === "guest" ? shown.id : shown.code) ? checking.text : "",
          })
        : null;
    if (!panelView) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    if (panel.dataset.status !== panelView.status) panelChangedAt = Date.now();
    panel.dataset.status = panelView.status;
    // A swap half chosen survives a redraw: the open section and each picked flavour are carried across.
    const swap = panel.querySelector("details.door-swap");
    const open = swap instanceof HTMLDetailsElement && swap.open;
    const picked = new Map(
      Array.from(panel.querySelectorAll("select[data-swap]"), (s) => [
        s instanceof HTMLSelectElement ? (s.dataset.swap ?? "") : "",
        s instanceof HTMLSelectElement ? s.value : "",
      ]),
    );
    setHtml(panel, panelView.html, () => {
      const fresh = panel.querySelector("details.door-swap");
      if (fresh instanceof HTMLDetailsElement) fresh.open = open;
      for (const s of panel.querySelectorAll("select[data-swap]")) {
        if (!(s instanceof HTMLSelectElement)) continue;
        const value = picked.get(s.dataset.swap ?? "") ?? "";
        const option = Array.from(s.options).find((o) => o.value === value);
        if (option && !option.disabled) s.value = value;
      }
      showMix();
    });
  }

  /** The swaps picked on the open pass. */
  function pickedSwaps() {
    return Array.from(panel.querySelectorAll("select[data-swap]"))
      .map((s) => (s instanceof HTMLSelectElement ? { from: s.dataset.swap ?? "", to: s.value } : { from: "", to: "" }))
      .filter((s) => s.from && s.to);
  }

  /** The open pass's slices with the picked swaps applied, so she hands over what the list says. */
  function showMix() {
    const list = panel.querySelector(".door-lines");
    const shown = selection;
    const guest = snap && shown?.kind === "guest" ? view(snap, queue).guests.find((g) => g.id === shown.id) : undefined;
    if (!list || !snap || guest?.status !== "paid") return;
    list.innerHTML = linesList(guest.lines, pickedSwaps(), snap.popup.flavours);
  }

  function onSwapChange(event: Event) {
    if (event.target instanceof HTMLSelectElement && event.target.matches("[data-swap]")) showMix();
  }

  function render() {
    const v = snap ? view(snap, queue) : null;
    renderSync();
    renderGuest(v);
    issuesEl.hidden = device.issues.length === 0;
    setHtml(issuesEl, device.issues.length ? issuesList(device.issues) : "");
    if (!snap || !v) return;
    setHtml(walkinsEl, walkinBar(v, snap.popup, Date.now(), device.walkins));
    setHtml(tallyEl, tally(v, device.walkins));
    if (setHtml(results, resultsList(query.value, v))) {
      const hits = findGuests(query.value, v.guests).length;
      found.textContent =
        query.value.trim().length < 2
          ? ""
          : hits
            ? `${hits} ${hits === 1 ? "pass matches" : "passes match"}`
            : "No pass matches";
    }
  }

  // ---- Queue and sync ----

  /**
   * Queue a tap. It joins the in-memory queue before anything is awaited, so the screen redraws from it at once and
   * a second tap in the same moment sees the first.
   */
  function enqueue(item: Item) {
    const row: Queued = { ...item, popupId, queuedAt: Date.now() };
    queue.push(row);
    unsent.add(row.uid);
    render();
    store
      .saveTap(row)
      .catch(() => {})
      .then(() => sync());
  }

  /** Take back a tap not yet posted. */
  function drop(uid: string) {
    unsent.delete(uid);
    queue = queue.filter((i) => i.uid !== uid);
    render();
    store.forgetTap(uid).catch(() => {});
  }

  async function sync(manual = false) {
    if (syncing || gone) return;
    syncing = true;
    manualSync = manual;
    renderSync();
    try {
      do {
        const { batch, payload } = outgoing(queue);
        for (const i of batch) unsent.delete(i.uid);
        const body = new FormData();
        body.set("payload", payload);
        const response = await fetch(`/admin/popups/${popupId}/door/sync`, {
          method: "POST",
          body,
          headers: { accept: "application/json" },
        });
        if (gone) return;
        if (!(response.headers.get("content-type") ?? "").includes("application/json")) {
          if (sentToSignIn(response)) forgetGuests();
          lastSync = { at: lastSync.at, problem: SIGNED_OUT };
          break;
        }
        const data: unknown = response.ok ? await response.json() : null;
        const fresh = snapshotIn(data);
        if (gone) return;
        if (!fresh) {
          lastSync = { at: lastSync.at, problem: REFUSED };
          break;
        }
        const byUid = new Map(batch.map((i) => [i.uid, i]));
        const answers = resultsIn(data);
        for (const r of answers) {
          const { issues, forgetWalkin } = notesFor(r, byUid.get(r.uid));
          if (forgetWalkin) {
            device.walkins = device.walkins.filter((w) => w.uid !== r.uid);
            saveDevice();
          }
          for (const issue of issues) warn(issue);
          await store.forgetTap(r.uid).catch(() => {});
        }
        const done = new Set(answers.map((r) => r.uid));
        queue = queue.filter((i) => !done.has(i.uid));
        snap = fresh;
        await saveSnapshot(fresh);
        lastSync = { at: Date.now(), problem: noStorage ? NO_STORAGE : null };
        const awaited = selection?.kind === "missing" ? selection.code : null;
        if (awaited && fresh.guests.some((g) => g.id === awaited))
          openPass({ kind: "guest", id: awaited }, { quiet: true });
        render();
        // The server answers as many taps as it can each time; a reply that answers none means try again later.
        if (batch.length && !done.size) break;
      } while (queue.length > 0);
    } catch {
      lastSync = { at: lastSync.at, problem: navigator.onLine ? "Server unavailable." : "Offline." };
    } finally {
      syncing = false;
      manualSync = false;
      if (!gone) render();
    }
  }

  /**
   * Ask CHIP whether a pass is paid. Online only: the answer brings the fresh guest list, so a pass confirmed now
   * opens ready to hand over.
   */
  async function checkPayment(id: string) {
    checking = { id, text: "Checking payment…" };
    render();
    try {
      const body = new FormData();
      body.set("order", id);
      const response = await fetch(`/admin/popups/${popupId}/door/check`, {
        method: "POST",
        body,
        headers: { accept: "application/json" },
      });
      if (gone) return;
      if (!(response.headers.get("content-type") ?? "").includes("application/json")) {
        if (sentToSignIn(response)) {
          forgetGuests();
          lastSync = { at: lastSync.at, problem: SIGNED_OUT };
        } else checking = { id, text: SIGNED_OUT };
      } else {
        const data: unknown = await response.json();
        if (gone) return;
        const fresh = snapshotIn(data);
        if (fresh) {
          snap = fresh;
          await saveSnapshot(fresh);
          if (selection?.kind === "missing" && fresh.guests.some((g) => g.id === id)) selection = { kind: "guest", id };
        }
        checking = { id, text: checkText(outcomeIn(data)) };
      }
    } catch {
      checking = { id, text: checkText("offline") };
    }
    if (!gone) render();
  }

  // ---- Camera ----

  let camera: "off" | "starting" | "on" = "off";
  let stream: MediaStream | null = null;
  /** The last code read and when it was last in view, so the camera doesn't reopen the pass still in front of it. */
  let lastRead = { code: "", at: 0 };
  let tickTimer: ReturnType<typeof setTimeout> | undefined;
  /** Goes up each time the camera starts, so a start or a read left over from before it stopped does nothing. */
  let turn = 0;
  /** The camera was on, and stays on between passes, when the page was hidden: it starts again when she's back. */
  let resume = false;

  /** Whether the open pass is still to be handed over. */
  function handing() {
    const shown = selection;
    if (!snap || shown?.kind !== "guest") return false;
    return view(snap, queue).guests.find((g) => g.id === shown.id)?.status === "paid";
  }

  function stopCamera() {
    camera = "off";
    clearTimeout(tickTimer);
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
    cameraEl.hidden = true;
  }

  /** quiet: starting again by itself, so the page doesn't move and a refusal isn't a warning. */
  async function startCamera({ quiet = false } = {}) {
    if (camera !== "off") return;
    camera = "starting";
    const mine = ++turn;
    const read = await qrReader();
    try {
      if (!read) throw new Error("no QR reader");
      const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      // Closed, or the page hidden or left, while the permission prompt was up.
      if (camera !== "starting" || mine !== turn || gone) {
        for (const track of opened.getTracks()) track.stop();
        return;
      }
      stream = opened;
      video.srcObject = stream;
      cameraEl.hidden = false;
      await video.play();
      // Stopped while it was starting: its tracks have gone already.
      if (camera !== "starting" || mine !== turn) return;
    } catch {
      if (gone || mine !== turn) return;
      stopCamera();
      if (quiet) return;
      warn(CAMERA_FAILED);
      render();
      return;
    }
    camera = "on";
    if (!quiet) cameraEl.scrollIntoView({ block: "start", behavior: scrollMode });
    const reading = () => camera === "on" && mine === turn;
    const tick = async () => {
      if (!reading()) return;
      try {
        const code = (await read(video)).map(codeInLink).find(Boolean);
        const now = Date.now();
        if (code && code === lastRead.code && now - lastRead.at < 4000) lastRead.at = now;
        // The next person's pass waits until this one is handed over or closed, so it can't slip in under her tap.
        else if (code && reading() && !handing()) {
          lastRead = { code, at: now };
          if (!keep.checked) stopCamera();
          openPass(snap?.guests.some((g) => g.id === code) ? { kind: "guest", id: code } : { kind: "missing", code });
        }
      } catch {}
      if (reading()) tickTimer = setTimeout(tick, 150);
    };
    tick();
  }

  // ---- The screen ----

  const awake = screenAwake(navigator.wakeLock);
  /** Keep the screen on while passes can be handed over. Opened the night before to look, it sleeps as usual. */
  const stayAwake = () =>
    void awake(!gone && !document.hidden && snap !== null && doorHours(snap.popup, Date.now()).open);

  // ---- Opening a pass ----

  /** quiet: opened by a background sync, so focus stays put. */
  function openPass(next: Selection, { quiet = false } = {}) {
    selection = next;
    if (next.kind === "missing") sync();
    else navigator.vibrate?.(60);
    render();
    if (quiet) return;
    panel.scrollIntoView({ block: "start", behavior: scrollMode });
    // Focus goes to the pass's heading, so a screen reader reads who it is once instead of the whole panel.
    panel.querySelector("h2")?.focus({ preventScroll: true });
  }

  /**
   * Ready for the next person: the box cleared, or the camera back in view when it stays on. With the camera on,
   * focus goes to its Close button rather than the box, which would raise the phone's keyboard over the viewfinder.
   */
  function nextPerson() {
    query.value = "";
    render();
    if (camera === "on") {
      cameraEl.scrollIntoView({ block: "start", behavior: scrollMode });
      cameraClose.focus({ preventScroll: true });
    } else query.focus();
  }

  // ---- Events ----

  function onClick(event: MouseEvent) {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || button.disabled) return;
    const at = new Date().toISOString();
    const v = snap ? view(snap, queue) : null;
    const chosen = selection;
    const open = chosen?.kind === "guest" ? v?.guests.find((g) => g.id === chosen.id) : undefined;
    const hoursOpen = snap ? doorHours(snap.popup, Date.parse(at)).open : false;
    const { check, guest, walkin, unwalkin } = button.dataset;
    if (button === scanButton) startCamera();
    else if (button === cameraClose) {
      stopCamera();
      scanButton.focus();
    } else if (button.hasAttribute("data-sync")) sync(true);
    else if (check) checkPayment(check);
    else if (guest) openPass({ kind: "guest", id: guest });
    else if (button.hasAttribute("data-close")) {
      selection = null;
      nextPerson();
    } else if (button.hasAttribute("data-redeem")) {
      // The view already has any queued hand-over applied, so a second tap on the same pass finds it collected.
      if (open?.status !== "paid" || !hoursOpen) return;
      const replace = pickedSwaps();
      device.handed = [...device.handed.filter((id) => id !== open.id), open.id];
      saveDevice();
      enqueue({ uid: newId(), type: "redeem", orderId: open.id, at, replace });
      nextPerson();
    } else if (button.hasAttribute("data-undo")) {
      if (open?.status !== "collected" || Date.now() - panelChangedAt < 1000) return;
      device.handed = device.handed.filter((id) => id !== open.id);
      saveDevice();
      const pending = queue.find((i) => i.type === "redeem" && i.orderId === open.id && unsent.has(i.uid));
      if (pending) drop(pending.uid);
      else enqueue({ uid: newId(), type: "undo_redeem", orderId: open.id, at });
    } else if (walkin) {
      if (!hoursOpen) return;
      const uid = newId();
      device.walkins.push({ uid, slug: walkin, at });
      saveDevice();
      enqueue({ uid, type: "walkin", slug: walkin, at });
    } else if (unwalkin) {
      const index = device.walkins.map((w) => w.slug).lastIndexOf(unwalkin);
      if (index < 0) return;
      const [mine] = device.walkins.splice(index, 1);
      saveDevice();
      if (unsent.has(mine.uid)) drop(mine.uid);
      else enqueue({ uid: newId(), type: "undo_walkin", target: mine.uid, slug: unwalkin, at });
    } else if (button.hasAttribute("data-clear-issues")) {
      device.issues = [];
      saveDevice();
      render();
      // The warnings card is hidden now, so focus moves on to the section after it.
      tallyEl.focus({ preventScroll: true });
    }
  }

  function onSubmit(event: SubmitEvent) {
    event.preventDefault();
    const next = snap ? onEnter(query.value, view(snap, queue).guests) : null;
    if (next) openPass(next);
  }

  const onOnline = () => void sync();
  function onVisibility() {
    if (document.hidden) {
      resume = camera !== "off" && keep.checked;
      stopCamera();
    } else {
      sync();
      if (resume) startCamera({ quiet: true });
      resume = false;
    }
    stayAwake();
  }
  function onBeforeUnload(event: BeforeUnloadEvent) {
    if (queue.length > 0) event.preventDefault();
  }

  function onKeep() {
    try {
      localStorage.setItem(KEEP, keep.checked ? "1" : "0");
    } catch {}
  }

  try {
    keep.checked = localStorage.getItem(KEEP) !== "0";
  } catch {}
  root.addEventListener("click", onClick);
  keep.addEventListener("change", onKeep);
  query.addEventListener("input", render);
  panel.addEventListener("change", onSwapChange);
  codeForm.addEventListener("submit", onSubmit);
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", stopCamera);
  window.addEventListener("beforeunload", onBeforeUnload);
  const poll = setInterval(() => {
    if (!document.hidden) sync();
    stayAwake();
  }, 20_000);

  (async () => {
    try {
      const saved = await store.loadSaved(popupId);
      if (gone) return;
      snap = saved.snap;
      queue = saved.queue;
      device = { ...device, ...saved.device };
    } catch {
      noStorage = true;
      lastSync = { at: 0, problem: NO_STORAGE };
    }
    if (await qrReader()) scanning.hidden = false;
    if (gone) return;
    render();
    await sync();
    stayAwake();
  })();

  return {
    waiting: () => queue.length,
    stop() {
      gone = true;
      stopCamera();
      stayAwake();
      clearInterval(poll);
      root.removeEventListener("click", onClick);
      keep.removeEventListener("change", onKeep);
      query.removeEventListener("input", render);
      panel.removeEventListener("change", onSwapChange);
      codeForm.removeEventListener("submit", onSubmit);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stopCamera);
      window.removeEventListener("beforeunload", onBeforeUnload);
    },
  };
}

/** The door's frame, drawn once: startDoor fills it in, so React never redraws it. */
const Frame = memo(function Frame({ id, title }: { id: string; title: string }) {
  return (
    <div className="door" id="door" data-popup={id}>
      <header className="door-head">
        <div>
          <p className="crumb">
            <A href={`/admin/popups/${id}`}>Exit check-in</A>
          </p>
          <h1>{headingOf(title)}</h1>
        </div>
        <div className="door-head__sync">
          <p className="door-sync" id="door-sync" role="status" aria-live="polite">
            Loading passes…
          </p>
          <button className="btn small" type="button" data-sync="">
            Sync now
          </button>
        </div>
      </header>
      <p className="muted door-note">Keep this page open. Check-ins work offline and sync when you reconnect.</p>
      <section className="door-find card" aria-label="Find pass">
        <div className="door-scanning" id="door-scanning" hidden>
          <button className="btn primary big" type="button" id="door-scan">
            Scan pass
          </button>
          <label className="door-keep">
            <input type="checkbox" id="door-keep" defaultChecked /> Keep camera on between scans
          </label>
        </div>
        <div className="door-camera" id="door-camera" hidden>
          <video id="door-video" playsInline muted aria-label="Camera view" />
          <button className="btn" type="button" id="door-camera-close">
            Close camera
          </button>
        </div>
        <form className="door-code" id="door-code" autoComplete="off">
          <label className="field">
            <span>Pass number, name or phone</span>
            <input
              type="search"
              id="door-query"
              inputMode="search"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="go"
              placeholder="BIC-7K2M9Q, Aisha, 4567"
            />
          </label>
        </form>
        <ul className="door-results" id="door-results" />
        <p className="sr-only" role="status" id="door-found" />
      </section>
      <section className="door-guest card" id="door-guest" tabIndex={-1} hidden aria-label="Pass" />
      <section className="door-issues card" id="door-issues" tabIndex={-1} hidden />
      <p className="sr-only" role="alert" id="door-alert" />
      <section className="card" aria-labelledby="tally-title">
        <h2 id="tally-title">Stock</h2>
        <p className="muted">Record walk-in sales using the flavour buttons below. One tap = one slice.</p>
        <div id="door-tally" tabIndex={-1} />
      </section>
      <section className="door-walkins" id="door-walkins" tabIndex={-1} aria-label="Walk-ins" />
    </div>
  );
});

/** Door mode for one pop-up. Leaving it with taps not yet synced asks first, as closing the tab does. */
export function Door({ id, title }: { id: string; title: string }) {
  const waiting = useRef<() => number>(() => 0);
  useEffect(() => {
    const door = startDoor(id);
    waiting.current = door.waiting;
    return () => {
      waiting.current = () => 0;
      door.stop();
    };
  }, [id]);
  useBlocker({
    shouldBlockFn: async () => waiting.current() > 0 && !(await ask(LEAVE)),
    enableBeforeUnload: false,
  });
  return <Frame key={id} id={id} title={title} />;
}
