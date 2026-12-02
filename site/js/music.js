// An original lullaby in 3/4 for music box, synthesised with Web Audio. No audio files, nothing licensed.
// Plays only after a tap, fades in and out, and pauses when the tab is hidden.

const BPM = 66;
const BEAT = 60 / BPM;
const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function freq(name) {
  const [, letter, accidental, octave] = name.match(/^([A-G])(b|#)?(\d)$/);
  const midi = 12 * (Number(octave) + 1) + STEPS[letter] + (accidental === "#" ? 1 : accidental === "b" ? -1 : 0);
  return 440 * 2 ** ((midi - 69) / 12);
}

// [chord, melody as [note, beats]] per bar. Sixteen bars, F major.
const CHORDS = {
  F: ["F3", "A3", "C4"],
  Dm: ["D3", "F3", "A3"],
  Bb: ["Bb2", "D3", "F3"],
  C: ["C3", "E3", "G3"],
  Am: ["A2", "C3", "E3"],
  Gm: ["G2", "Bb2", "D3"],
};
const SCORE = [
  [
    "F",
    [
      ["A4", 1],
      ["C5", 1],
      ["F5", 1],
    ],
  ],
  [
    "Dm",
    [
      ["E5", 2],
      ["D5", 1],
    ],
  ],
  [
    "Bb",
    [
      ["D5", 1],
      ["C5", 1],
      ["Bb4", 1],
    ],
  ],
  [
    "C",
    [
      ["G4", 2],
      ["C5", 1],
    ],
  ],
  [
    "F",
    [
      ["A4", 1],
      ["C5", 1],
      ["A5", 1],
    ],
  ],
  [
    "Am",
    [
      ["G5", 1],
      ["E5", 1],
      ["C5", 1],
    ],
  ],
  [
    "Gm",
    [
      ["D5", 1],
      ["Bb4", 1],
      ["G4", 1],
    ],
  ],
  ["F", [["F4", 3]]],
  [
    "F",
    [
      ["C5", 1],
      ["F5", 1],
      ["A5", 1],
    ],
  ],
  [
    "Bb",
    [
      ["G5", 2],
      ["F5", 1],
    ],
  ],
  [
    "Gm",
    [
      ["D5", 1],
      ["Bb4", 1],
      ["G4", 1],
    ],
  ],
  [
    "C",
    [
      ["C5", 2],
      ["E5", 1],
    ],
  ],
  [
    "F",
    [
      ["F5", 1],
      ["E5", 1],
      ["D5", 1],
    ],
  ],
  [
    "Dm",
    [
      ["C5", 1],
      ["A4", 1],
      ["D5", 1],
    ],
  ],
  [
    "C",
    [
      ["C5", 1],
      ["G4", 1],
      ["E5", 1],
    ],
  ],
  ["F", [["F5", 3]]],
];

// Flatten to timed events, in beats from the top of the loop.
const EVENTS = [];
SCORE.forEach(([chord, melody], bar) => {
  const start = bar * 3;
  const [root, third, fifth] = CHORDS[chord];
  EVENTS.push({ at: start, kind: "bass", note: root });
  EVENTS.push({ at: start, kind: "pad", notes: CHORDS[chord] });
  EVENTS.push({ at: start + 1, kind: "arp", note: third.replace(/\d$/, (o) => String(Number(o) + 1)) });
  EVENTS.push({ at: start + 2, kind: "arp", note: fifth.replace(/\d$/, (o) => String(Number(o) + 1)) });
  let beat = start;
  for (const [note, length] of melody) {
    EVENTS.push({ at: beat, kind: "tine", note });
    beat += length;
  }
});
EVENTS.sort((a, b) => a.at - b.at);
const LOOP_BEATS = SCORE.length * 3;

function impulse(ctx, seconds = 3.2) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
  }
  return buffer;
}

export function createMusic(onChange = () => {}) {
  let ctx = null;
  let master, bus;
  let timer = 0;
  let index = 0;
  let loopStart = 0;
  let playing = false;

  function setup() {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0;
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 5200;
    const glue = ctx.createDynamicsCompressor();
    master.connect(tone).connect(glue).connect(ctx.destination);

    bus = ctx.createGain();
    const reverb = ctx.createConvolver();
    reverb.buffer = impulse(ctx);
    const wet = ctx.createGain();
    wet.gain.value = 0.32;
    bus.connect(master);
    bus.connect(reverb).connect(wet).connect(master);
  }

  function partial(t, f, peak, decay, type = "sine") {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.value = f;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    osc.connect(env).connect(bus);
    osc.start(t);
    osc.stop(t + decay + 0.05);
  }

  function tine(t, f, velocity) {
    partial(t, f, velocity, 2.6);
    partial(t, f * 2, velocity * 0.22, 1.1);
    partial(t, f * 3.01, velocity * 0.12, 0.45);
  }

  function pad(t, notes) {
    const length = BEAT * 3;
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq(n);
      filter.type = "lowpass";
      filter.frequency.value = 700;
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.022, t + 0.9);
      env.gain.linearRampToValueAtTime(0, t + length + 0.6);
      osc.connect(filter).connect(env).connect(bus);
      osc.start(t);
      osc.stop(t + length + 0.7);
    }
  }

  function schedule(event, t) {
    if (event.kind === "tine") tine(t, freq(event.note), 0.16);
    else if (event.kind === "arp") tine(t, freq(event.note), 0.045);
    else if (event.kind === "bass") partial(t, freq(event.note), 0.09, 3.2);
    else pad(t, event.notes);
  }

  function tick() {
    const horizon = ctx.currentTime + 0.35;
    for (;;) {
      const event = EVENTS[index];
      const t = loopStart + event.at * BEAT;
      if (t > horizon) break;
      schedule(event, t);
      index += 1;
      if (index === EVENTS.length) {
        index = 0;
        loopStart += LOOP_BEATS * BEAT + BEAT;
      }
    }
  }

  async function play() {
    if (!ctx) setup();
    await ctx.resume();
    playing = true;
    onChange(true);
    const now = ctx.currentTime;
    const nextEventAt = loopStart + EVENTS[index].at * BEAT;
    if (nextEventAt < now) loopStart += now + 0.15 - nextEventAt;
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(0.55, now, 0.4);
    clearInterval(timer);
    timer = setInterval(tick, 50);
    tick();
  }

  function pause() {
    if (!ctx || !playing) return;
    playing = false;
    onChange(false);
    clearInterval(timer);
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(0, now, 0.15);
    setTimeout(() => {
      if (!playing) ctx.suspend();
    }, 700);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
  });

  return {
    play,
    pause,
    get playing() {
      return playing;
    },
  };
}
