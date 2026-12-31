// Figure Lab core: keyframes, joint limits, speed checks, auto blinks, lip-sync and Arduino export.
// Works in the browser (window.FigureLab) and in Node (require).
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FigureLab = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Pip, the lantern owl: five servos. Degrees are the figure's own angles, not raw servo angles.
  // maxSpeed is what the joint can safely do (degrees per second); faster moves get flagged.
  const PIP = {
    name: "Pip the lantern owl",
    channels: [
      { id: "headYaw", name: "Head turn", min: -60, max: 60, rest: 0, maxSpeed: 180, pin: 3, pulse: [1000, 2000] },
      { id: "headPitch", name: "Head tilt", min: -20, max: 25, rest: 0, maxSpeed: 120, pin: 5, pulse: [1200, 1800] },
      { id: "beak", name: "Beak", min: 0, max: 30, rest: 0, maxSpeed: 400, pin: 6, pulse: [1500, 1900] },
      { id: "lids", name: "Eyelids", min: 0, max: 80, rest: 0, maxSpeed: 1200, pin: 9, pulse: [1000, 1700] },
      { id: "wing", name: "Wing", min: 0, max: 90, rest: 0, maxSpeed: 150, pin: 10, pulse: [1000, 2000] },
    ],
  };

  const EASES = ["linear", "ease", "hold"];

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const channelById = (figure, id) => {
    const ch = figure.channels.find((c) => c.id === id);
    if (!ch) throw new Error(`Unknown channel "${id}"`);
    return ch;
  };

  // ---------- tracks ----------
  // A track is a list of keys {t, v, ease}. ease shapes the move that STARTS at this key.
  function normalizeTrack(keys) {
    const out = keys.map((k) => ({ t: Number(k.t), v: Number(k.v), ease: k.ease || "ease" }));
    for (const k of out) {
      if (!Number.isFinite(k.t) || k.t < 0) throw new Error("Key times must be 0 seconds or more");
      if (!Number.isFinite(k.v)) throw new Error("Key values must be numbers");
      if (!EASES.includes(k.ease)) throw new Error(`Unknown ease "${k.ease}"`);
    }
    out.sort((a, b) => a.t - b.t);
    // Two keys at the same time: the later one in the list wins.
    const dedup = [];
    for (const k of out) {
      if (dedup.length && Math.abs(dedup[dedup.length - 1].t - k.t) < 1e-9) dedup[dedup.length - 1] = k;
      else dedup.push(k);
    }
    return dedup;
  }

  function sample(keys, t) {
    if (!keys.length) return null;
    if (t <= keys[0].t) return keys[0].v;
    const last = keys[keys.length - 1];
    if (t >= last.t) return last.v;
    // binary search for the segment
    let lo = 0, hi = keys.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (keys[mid].t <= t) lo = mid; else hi = mid;
    }
    const a = keys[lo], b = keys[hi];
    const u = (t - a.t) / (b.t - a.t);
    if (a.ease === "hold") return a.v;
    const w = a.ease === "ease" ? u * u * (3 - 2 * u) : u;
    return a.v + (b.v - a.v) * w;
  }

  // Value of a channel at time t: rest when there are no keys, and always inside the joint limits.
  function valueAt(figure, show, id, t) {
    const ch = channelById(figure, id);
    const keys = show.tracks[id] || [];
    const v = sample(keys, t);
    return clamp(v === null ? ch.rest : v, ch.min, ch.max);
  }

  // Every channel at a fixed frame rate: frames[i] = {channelId: degrees}.
  function bake(figure, show, fps) {
    const rate = fps || 50;
    const n = Math.round(show.duration * rate) + 1;
    const frames = new Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      const f = {};
      for (const ch of figure.channels) f[ch.id] = valueAt(figure, show, ch.id, t);
      frames[i] = f;
    }
    return frames;
  }

  // ---------- safety checks ----------
  // Keys outside the limits get clamped on playback, but the animator should know.
  function limitProblems(figure, show) {
    const out = [];
    for (const ch of figure.channels) {
      for (const k of show.tracks[ch.id] || []) {
        if (k.v < ch.min || k.v > ch.max) out.push({ channel: ch.id, t: k.t, v: k.v, message: `${ch.name} at ${k.t.toFixed(2)} s asks for ${k.v}°, limit is ${ch.min}° to ${ch.max}°` });
      }
    }
    return out;
  }

  // Moves faster than the joint's maxSpeed, found by sampling at fps.
  // Returns one entry per stretch of too-fast frames, with the peak speed.
  function speedProblems(figure, show, fps) {
    const rate = fps || 100;
    const frames = bake(figure, show, rate);
    const out = [];
    for (const ch of figure.channels) {
      let run = null;
      for (let i = 1; i < frames.length; i++) {
        const speed = Math.abs(frames[i][ch.id] - frames[i - 1][ch.id]) * rate;
        if (speed > ch.maxSpeed + 1e-6) {
          if (!run) run = { channel: ch.id, start: (i - 1) / rate, end: i / rate, peak: speed };
          else { run.end = i / rate; run.peak = Math.max(run.peak, speed); }
        } else if (run) { out.push(run); run = null; }
      }
      if (run) out.push(run);
    }
    for (const r of out) {
      const ch = channelById(figure, r.channel);
      r.message = `${ch.name} moves at ${Math.round(r.peak)}°/s from ${r.start.toFixed(2)} s to ${r.end.toFixed(2)} s, limit is ${ch.maxSpeed}°/s`;
    }
    return out;
  }

  // ---------- generators ----------
  // Natural blinks: random gaps, but the same seed always gives the same blinks.
  function autoBlinks(duration, options) {
    const o = Object.assign({ seed: 1, minGap: 2, maxGap: 5, close: 0.08, hold: 0.04, open: 0.12, closed: 80 }, options);
    const rand = mulberry32(o.seed);
    const keys = [{ t: 0, v: 0, ease: "linear" }];
    let t = o.minGap + rand() * (o.maxGap - o.minGap);
    while (t + o.close + o.hold + o.open < duration) {
      keys.push({ t, v: 0, ease: "linear" });
      keys.push({ t: t + o.close, v: o.closed, ease: "hold" });
      keys.push({ t: t + o.close + o.hold, v: o.closed, ease: "linear" });
      keys.push({ t: t + o.close + o.hold + o.open, v: 0, ease: "linear" });
      t += o.close + o.hold + o.open + o.minGap + rand() * (o.maxGap - o.minGap);
    }
    return keys;
  }

  // Loudness per frame (root mean square of the samples in that frame's window).
  function envelope(samples, sampleRate, fps) {
    const per = sampleRate / fps;
    const n = Math.floor(samples.length / per);
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * per), b = Math.floor((i + 1) * per);
      let sum = 0;
      for (let j = a; j < b; j++) sum += samples[j] * samples[j];
      out[i] = Math.sqrt(sum / Math.max(1, b - a));
    }
    return out;
  }

  // Keep only the keys needed to stay within `tolerance` degrees of the curve (Ramer-Douglas-Peucker).
  function simplify(points, tolerance) {
    if (points.length <= 2) return points.slice();
    const keep = new Uint8Array(points.length);
    keep[0] = keep[points.length - 1] = 1;
    const stack = [[0, points.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const pa = points[a], pb = points[b];
      let worst = -1, worstD = 0;
      for (let i = a + 1; i < b; i++) {
        const p = points[i];
        const u = (p.t - pa.t) / (pb.t - pa.t);
        const d = Math.abs(p.v - (pa.v + (pb.v - pa.v) * u)); // vertical distance: what the servo would be off by
        if (d > worstD) { worstD = d; worst = i; }
      }
      if (worst !== -1 && worstD > tolerance) {
        keep[worst] = 1;
        stack.push([a, worst], [worst, b]);
      }
    }
    return points.filter((_, i) => keep[i]);
  }

  // Beak keys from a voice recording: louder means wider open.
  // gate cuts room noise, attack/release smooth the motion so the beak doesn't chatter.
  function lipSync(samples, sampleRate, options) {
    const o = Object.assign({ fps: 30, maxOpen: 30, gate: 0.08, attack: 0.6, release: 0.4, tolerance: 0.75, offset: 0 }, options);
    const env = envelope(samples, sampleRate, o.fps);
    let peak = 0;
    for (const v of env) peak = Math.max(peak, v);
    const points = [];
    let smooth = 0;
    for (let i = 0; i < env.length; i++) {
      const level = peak > 0 ? env[i] / peak : 0;
      const target = level < o.gate ? 0 : (level - o.gate) / (1 - o.gate);
      const k = target > smooth ? o.attack : o.release;
      smooth += (target - smooth) * k;
      if (target === 0 && smooth < 0.03) smooth = 0; // settle fully shut instead of creeping
      points.push({ t: i / o.fps + o.offset, v: Math.round(smooth * o.maxOpen * 100) / 100 });
    }
    if (points.length && points[points.length - 1].v !== 0) points.push({ t: env.length / o.fps + o.offset, v: 0 });
    return simplify(points, o.tolerance).map((p) => ({ t: Math.round(p.t * 1000) / 1000, v: p.v, ease: "linear" }));
  }

  // ---------- servo output ----------
  function toMicros(ch, deg) {
    const [lo, hi] = ch.pulse;
    const u = (clamp(deg, ch.min, ch.max) - ch.min) / (ch.max - ch.min);
    return Math.round(lo + (hi - lo) * (ch.invert ? 1 - u : u));
  }

  // An Arduino sketch that plays the show on real servos. The show lives in flash (PROGMEM).
  // A button on pin 2 starts it, and the figure always parks at rest before and after.
  function exportArduino(figure, show, options) {
    const o = Object.assign({ fps: 50, buttonPin: 2 }, options);
    const frames = bake(figure, show, o.fps);
    const C = figure.channels.length;
    const bytes = frames.length * C * 2;
    const rows = frames.map((f) => "  {" + figure.channels.map((ch) => toMicros(ch, f[ch.id])).join(", ") + "}");
    const rest = figure.channels.map((ch) => toMicros(ch, ch.rest));
    const name = String(show.name || "show").replace(/[^\w .-]/g, "");
    const code = `// ${name} for ${figure.name}. Made with Figure Lab.
// ${frames.length} frames at ${o.fps} fps (${show.duration} s), ${C} servos, ${bytes} bytes of flash.
// Wiring: servo signals on pins ${figure.channels.map((c) => `${c.pin} (${c.name})`).join(", ")}.
// Power the servos from their own 5-6 V supply, not the Arduino's 5V pin, and join the grounds.
// Press the button on pin ${o.buttonPin} (to GND) to play.
#include <Arduino.h>
#include <Servo.h>
#include <avr/pgmspace.h>

const uint8_t CHANNELS = ${C};
const uint16_t FRAMES = ${frames.length};
const uint16_t FRAME_MS = ${Math.round(1000 / o.fps)};
const uint8_t PINS[CHANNELS] = {${figure.channels.map((c) => c.pin).join(", ")}};
const uint16_t REST[CHANNELS] = {${rest.join(", ")}};
const uint8_t BUTTON_PIN = ${o.buttonPin};

const uint16_t SHOW[FRAMES][CHANNELS] PROGMEM = {
${rows.join(",\n")}
};

Servo servos[CHANNELS];

void park() {
  for (uint8_t c = 0; c < CHANNELS; c++) servos[c].writeMicroseconds(REST[c]);
}

void setup() {
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  for (uint8_t c = 0; c < CHANNELS; c++) servos[c].attach(PINS[c]);
  park();
}

void playShow() {
  unsigned long start = millis();
  for (uint16_t f = 0; f < FRAMES; f++) {
    while (millis() - start < (unsigned long)f * FRAME_MS) { }
    for (uint8_t c = 0; c < CHANNELS; c++) {
      servos[c].writeMicroseconds(pgm_read_word(&SHOW[f][c]));
    }
  }
  park();
}

void loop() {
  if (digitalRead(BUTTON_PIN) == LOW) {
    delay(30);  // ignore switch bounce
    if (digitalRead(BUTTON_PIN) == LOW) playShow();
  }
}
`;
    const warnings = [];
    if (bytes > 24000) warnings.push(`The show needs ${bytes} bytes of flash. An Arduino Uno has about 30,000 free, so shorten it or lower the fps.`);
    return { code, frames: frames.length, bytes, warnings };
  }

  function emptyShow(figure, duration) {
    const tracks = {};
    for (const ch of figure.channels) tracks[ch.id] = [];
    return { name: "Untitled", duration: duration || 10, tracks };
  }

  function checkShow(figure, show) {
    const errors = [];
    if (!show || typeof show !== "object") return ["The show file is empty"];
    if (!(typeof show.duration === "number" && show.duration > 0 && show.duration <= 120)) errors.push("duration must be 0 to 120 seconds");
    if (!show.tracks || typeof show.tracks !== "object") errors.push("The show needs tracks");
    else {
      for (const id of Object.keys(show.tracks)) {
        if (!figure.channels.some((c) => c.id === id)) errors.push(`Unknown channel "${id}"`);
        else {
          try { show.tracks[id] = normalizeTrack(show.tracks[id]); } catch (e) { errors.push(`${id}: ${e.message}`); }
        }
      }
    }
    return errors;
  }

  return { PIP, EASES, mulberry32, normalizeTrack, sample, valueAt, bake, limitProblems, speedProblems, autoBlinks, envelope, simplify, lipSync, toMicros, exportArduino, emptyShow, checkShow };
});
