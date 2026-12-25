// @ts-check
// Saving as she types, without React: waits for a pause, sends one save at a time, tries again by itself when the
// connection drops, and says at every moment whether what is on the screen is stored.

/**
 * What a save came back with: stored, or refused with what to say.
 * @template R
 * @typedef {{ ok: true, value: R } | { ok: false, error: string, field?: string }} Outcome
 */

/**
 * Where the typing stands. "clean" is untouched since the page opened; "refused" waits for her to fix something;
 * "offline" is trying again by itself.
 * @typedef {{ is: "clean" } | { is: "waiting" } | { is: "saving" } | { is: "saved" } | { is: "refused", error: string, field?: string } | { is: "offline" }} SaveState
 */

/** A pause in typing before a save goes. */
export const PAUSE_MS = 900;
/** Between tries while the connection is down; the last repeats. */
export const RETRY_MS = [3_000, 8_000, 20_000];

/** @template R */
export class Autosaver {
  /** Counts changes, so a save knows whether she typed on while it was away. */
  #typed = 0;
  #stored = 0;
  #tries = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  #timer;
  /** @type {Promise<boolean> | null} */
  #running = null;
  #stopped = false;
  #save;
  #onSaved;
  #onState;

  /**
   * @param {object} p
   * @param {() => Promise<Outcome<R>>} p.save  Sends what is on the screen now. Throws when it didn't get through.
   * @param {(value: R) => void} p.onSaved
   * @param {(state: SaveState) => void} p.onState
   */
  constructor({ save, onSaved, onState }) {
    this.#save = save;
    this.#onSaved = onSaved;
    this.#onState = onState;
  }

  /** Whether everything typed is stored. */
  get done() {
    return this.#typed === this.#stored;
  }

  /** She typed something. */
  touch() {
    if (this.#stopped) return;
    this.#typed++;
    this.#tries = 0;
    if (!this.#running) this.#onState({ is: "waiting" });
    this.#later(PAUSE_MS);
  }

  /** Save now rather than after the pause. Resolves to whether everything typed is stored. */
  async flush() {
    clearTimeout(this.#timer);
    if (this.#running) await this.#running;
    while (!this.done && !this.#stopped) if (!(await this.#run())) return false;
    return this.done;
  }

  /** Hold off and let a save on its way land, before something else saves the same form. */
  async settle() {
    clearTimeout(this.#timer);
    if (this.#running) await this.#running;
    clearTimeout(this.#timer);
  }

  /** What held it off didn't go through: carry on with what still isn't stored. */
  resume() {
    if (this.done || this.#stopped || this.#running) return;
    this.#onState({ is: "waiting" });
    this.#later(PAUSE_MS);
  }

  /** The editor has gone away. */
  stop() {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  /** @param {number} ms */
  #later(ms) {
    clearTimeout(this.#timer);
    if (this.#stopped) return;
    this.#timer = setTimeout(() => void this.#run(), ms);
  }

  /** @returns {Promise<boolean>} Whether this save was stored. */
  #run() {
    this.#running ??= this.#send().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #send() {
    clearTimeout(this.#timer);
    const sent = this.#typed;
    this.#onState({ is: "saving" });
    /** @type {Outcome<R>} */
    let outcome;
    try {
      outcome = await this.#save();
    } catch {
      if (this.#stopped) return false;
      this.#onState({ is: "offline" });
      this.#later(RETRY_MS[Math.min(this.#tries++, RETRY_MS.length - 1)]);
      return false;
    }
    this.#tries = 0;
    const typedOn = this.#typed !== sent;
    if (outcome.ok) {
      this.#stored = sent;
      this.#onSaved(outcome.value);
      this.#onState({ is: typedOn ? "waiting" : "saved" });
    } else this.#onState(typedOn ? { is: "waiting" } : { is: "refused", error: outcome.error, field: outcome.field });
    if (typedOn) this.#later(PAUSE_MS);
    return outcome.ok;
  }
}
