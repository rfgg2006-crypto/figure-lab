const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const FL = require("../figure.js");

const PIP = FL.PIP;
const loadSample = () => {
  const s = JSON.parse(fs.readFileSync(path.join(__dirname, "../examples/pip-hello.json"), "utf8"));
  assert.deepEqual(FL.checkShow(PIP, s), []);
  return s;
};
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

test("sample() holds before the first key and after the last", () => {
  const keys = FL.normalizeTrack([{ t: 1, v: 10 }, { t: 2, v: 20 }]);
  assert.equal(FL.sample(keys, 0), 10);
  assert.equal(FL.sample(keys, 5), 20);
  assert.equal(FL.sample([], 1), null);
});

test("linear, ease and hold shape the move that starts at a key", () => {
  const lin = FL.normalizeTrack([{ t: 0, v: 0, ease: "linear" }, { t: 1, v: 100 }]);
  const eas = FL.normalizeTrack([{ t: 0, v: 0, ease: "ease" }, { t: 1, v: 100 }]);
  const hold = FL.normalizeTrack([{ t: 0, v: 0, ease: "hold" }, { t: 1, v: 100 }]);
  near(FL.sample(lin, 0.25), 25);
  near(FL.sample(eas, 0.5), 50);
  near(FL.sample(eas, 0.25), 15.625); // 3u^2 - 2u^3
  assert.ok(FL.sample(eas, 0.05) < FL.sample(lin, 0.05), "ease starts slower");
  assert.equal(FL.sample(hold, 0.99), 0);
  assert.equal(FL.sample(hold, 1), 100);
});

test("ease never overshoots and is monotonic between two keys", () => {
  const k = FL.normalizeTrack([{ t: 0, v: -30, ease: "ease" }, { t: 2, v: 50 }]);
  let prev = -Infinity;
  for (let i = 0; i <= 200; i++) {
    const v = FL.sample(k, i / 100);
    assert.ok(v >= -30 && v <= 50);
    assert.ok(v >= prev);
    prev = v;
  }
});

test("normalizeTrack sorts, keeps the last of two keys at one time, and refuses bad keys", () => {
  const k = FL.normalizeTrack([{ t: 2, v: 1 }, { t: 0, v: 5 }, { t: 2, v: 9 }]);
  assert.deepEqual(k.map((x) => [x.t, x.v]), [[0, 5], [2, 9]]);
  assert.throws(() => FL.normalizeTrack([{ t: -1, v: 0 }]), /0 seconds or more/);
  assert.throws(() => FL.normalizeTrack([{ t: 0, v: "x" }]), /numbers/);
  assert.throws(() => FL.normalizeTrack([{ t: 0, v: 1, ease: "bounce" }]), /Unknown ease/);
});

test("valueAt clamps to joint limits and uses rest with no keys", () => {
  const show = FL.emptyShow(PIP, 5);
  show.tracks.beak = FL.normalizeTrack([{ t: 0, v: -10 }, { t: 1, v: 99 }]);
  assert.equal(FL.valueAt(PIP, show, "beak", 0), 0);
  assert.equal(FL.valueAt(PIP, show, "beak", 1), 30);
  assert.equal(FL.valueAt(PIP, show, "headYaw", 2), 0);
  assert.throws(() => FL.valueAt(PIP, show, "tail", 0), /Unknown channel/);
  const problems = FL.limitProblems(PIP, show);
  assert.equal(problems.length, 2);
  assert.match(problems[1].message, /Beak at 1.00 s asks for 99°, limit is 0° to 30°/);
});

test("bake gives one frame per tick including both ends, all inside limits", () => {
  const s = loadSample();
  const frames = FL.bake(PIP, s, 50);
  assert.equal(frames.length, 8 * 50 + 1);
  for (const f of frames) for (const ch of PIP.channels) assert.ok(f[ch.id] >= ch.min && f[ch.id] <= ch.max);
  near(frames[60].headYaw, -35);   // 1.2 s
  near(frames[400].headYaw, 0);
});

test("the sample show has no limit or speed problems", () => {
  const s = loadSample();
  assert.deepEqual(FL.limitProblems(PIP, s), []);
  assert.deepEqual(FL.speedProblems(PIP, s), []);
});

test("speedProblems flags a whip-fast head turn with its time and peak speed", () => {
  const show = FL.emptyShow(PIP, 3);
  show.tracks.headYaw = FL.normalizeTrack([{ t: 1, v: -60, ease: "linear" }, { t: 1.2, v: 60 }]); // 600°/s
  const p = FL.speedProblems(PIP, show, 100);
  assert.equal(p.length, 1);
  assert.equal(p[0].channel, "headYaw");
  near(p[0].start, 1, 0.011);
  near(p[0].end, 1.2, 0.011);
  near(p[0].peak, 600, 1);
  assert.match(p[0].message, /Head turn moves at 600°\/s from 1.00 s to 1.20 s, limit is 180°\/s/);
  show.tracks.headYaw = FL.normalizeTrack([{ t: 1, v: -60, ease: "linear" }, { t: 1.7, v: 60 }]); // ~171°/s
  assert.deepEqual(FL.speedProblems(PIP, show, 100), []);
});

test("ease peaks at 1.5x the linear speed, so a move that's fine linear can be too fast eased", () => {
  const show = FL.emptyShow(PIP, 3);
  show.tracks.headYaw = FL.normalizeTrack([{ t: 0, v: -60, ease: "linear" }, { t: 0.9, v: 60 }]); // 133°/s
  assert.deepEqual(FL.speedProblems(PIP, show, 200), []);
  show.tracks.headYaw = FL.normalizeTrack([{ t: 0, v: -60, ease: "ease" }, { t: 0.9, v: 60 }]); // peak 200°/s
  const p = FL.speedProblems(PIP, show, 200);
  assert.equal(p.length, 1);
  near(p[0].peak, 200, 1);
  assert.ok(p[0].start > 0.2 && p[0].end < 0.7, "only the middle of the move is too fast");
});

test("autoBlinks: same seed same blinks, gaps inside the range, every blink closes and opens", () => {
  const a = FL.autoBlinks(30, { seed: 4 });
  const b = FL.autoBlinks(30, { seed: 4 });
  const c = FL.autoBlinks(30, { seed: 5 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  const starts = a.filter((k, i) => i > 0 && (i - 1) % 4 === 0).map((k) => k.t);
  assert.ok(starts.length >= 5);
  for (let i = 1; i < starts.length; i++) {
    const gap = starts[i] - starts[i - 1] - 0.24;
    assert.ok(gap >= 2 - 1e-9 && gap <= 5 + 1e-9, `gap ${gap}`);
  }
  const show = FL.emptyShow(PIP, 30);
  show.tracks.lids = FL.normalizeTrack(a);
  assert.equal(FL.valueAt(PIP, show, "lids", starts[0] + 0.1), 80, "closed in the middle of a blink");
  assert.equal(FL.valueAt(PIP, show, "lids", starts[0] + 0.5), 0, "open after");
  assert.deepEqual(FL.speedProblems(PIP, show), [], "blinks respect the lid speed limit");
  assert.ok(a[a.length - 1].t < 30);
});

function tone(seconds, rate, bursts) {
  // Silence with loud "syllables" at the given times, like a short line of speech.
  const s = new Float32Array(Math.round(seconds * rate));
  for (const [start, len, amp] of bursts) {
    for (let i = Math.round(start * rate); i < Math.round((start + len) * rate); i++) s[i] = amp * Math.sin(2 * Math.PI * 220 * i / rate);
  }
  return s;
}

test("envelope measures loudness per frame", () => {
  const rate = 8000;
  const s = tone(1, rate, [[0.5, 0.5, 1]]);
  const env = FL.envelope(s, rate, 10);
  assert.equal(env.length, 10);
  for (let i = 0; i < 5; i++) assert.equal(env[i], 0);
  for (let i = 5; i < 10; i++) near(env[i], Math.SQRT1_2, 0.01); // RMS of a sine
});

test("lipSync opens the beak on syllables, stays shut in silence and on quiet noise", () => {
  const rate = 16000;
  const s = tone(3, rate, [[0.5, 0.25, 0.9], [1.2, 0.3, 0.6], [2.0, 0.2, 1]]);
  for (let i = 0; i < s.length; i++) s[i] += 0.01 * Math.sin(i * 1.7); // room hum below the gate
  const keys = FL.lipSync(s, rate, { fps: 30 });
  const show = FL.emptyShow(PIP, 3);
  show.tracks.beak = FL.normalizeTrack(keys);
  const at = (t) => FL.valueAt(PIP, show, "beak", t);
  assert.equal(at(0.2), 0);
  assert.ok(at(1.0) < 1, `settles shut between syllables, got ${at(1.0)}`);
  assert.ok(at(1.85) < 1, `and again, got ${at(1.85)}`);
  assert.ok(at(0.65) > 15, `open on the first syllable, got ${at(0.65)}`);
  assert.ok(at(1.4) > 8 && at(1.4) < at(0.65), "the quieter syllable opens less");
  assert.ok(at(2.15) > 20, "the loudest opens widest");
  assert.ok(keys.length < 3 * 30 / 2, `simplified to ${keys.length} keys`);
  for (const k of keys) assert.ok(k.v >= 0 && k.v <= 30);
  assert.equal(keys[keys.length - 1].v, 0, "ends closed");
});

test("lipSync on pure silence gives a closed beak, never NaN", () => {
  const keys = FL.lipSync(new Float32Array(8000), 8000, { fps: 25 });
  assert.ok(keys.every((k) => k.v === 0 && Number.isFinite(k.t)));
});

test("simplify keeps ends and stays within tolerance of the original curve", () => {
  const rand = FL.mulberry32(11);
  const pts = Array.from({ length: 300 }, (_, i) => ({ t: i / 30, v: 15 + 10 * Math.sin(i / 9) + rand() }));
  const tol = 0.75;
  const out = FL.simplify(pts, tol);
  assert.ok(out.length < pts.length / 2);
  assert.equal(out[0], pts[0]);
  assert.equal(out[out.length - 1], pts[pts.length - 1]);
  const keys = FL.normalizeTrack(out.map((p) => ({ ...p, ease: "linear" })));
  for (const p of pts) assert.ok(Math.abs(FL.sample(keys, p.t) - p.v) <= tol + 1e-9);
});

test("toMicros maps the joint range onto the servo pulse, with invert", () => {
  const yaw = PIP.channels[0];
  assert.equal(FL.toMicros(yaw, -60), 1000);
  assert.equal(FL.toMicros(yaw, 0), 1500);
  assert.equal(FL.toMicros(yaw, 60), 2000);
  assert.equal(FL.toMicros(yaw, 500), 2000, "clamped");
  assert.equal(FL.toMicros({ ...yaw, invert: true }, -60), 2000);
});

test("exportArduino: right size, rest pose, warnings for long shows", () => {
  const s = loadSample();
  const out = FL.exportArduino(PIP, s, { fps: 50 });
  assert.equal(out.frames, 401);
  assert.equal(out.bytes, 401 * 5 * 2);
  assert.match(out.code, /const uint16_t FRAMES = 401;/);
  assert.match(out.code, /const uint16_t REST\[CHANNELS\] = \{1500, 1467, 1500, 1000, 1000\};/);
  assert.deepEqual(out.warnings, []);
  const long = FL.emptyShow(PIP, 60);
  assert.equal(FL.exportArduino(PIP, long, { fps: 50 }).warnings.length, 1);
});

test("the exported sketch compiles and, run against a fake Arduino, plays the show frame by frame", () => {
  const s = loadSample();
  const fps = 50;
  const out = FL.exportArduino(PIP, s, { fps });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "figurelab-"));
  const ino = path.join(tmp, "show.cpp");
  fs.writeFileSync(ino, out.code);
  const exe = path.join(tmp, "show");
  const mock = path.join(__dirname, "mock");
  execFileSync("g++", ["-std=c++17", "-Wall", "-Wextra", "-Werror", "-I", mock, ino, path.join(mock, "harness.cpp"), "-o", exe]);
  const lines = execFileSync(exe, { maxBuffer: 1 << 24 }).toString().trim().split("\n");
  const setupEnd = lines.indexOf("SETUP_DONE");
  const idleEnd = lines.indexOf("IDLE_DONE");
  const showEnd = lines.indexOf("SHOW_DONE");
  const parse = (l) => l.split(" ").map(Number);
  // setup parks every servo at rest
  assert.deepEqual(lines.slice(0, setupEnd).map((l) => parse(l).slice(1)), PIP.channels.map((c) => [c.pin, FL.toMicros(c, c.rest)]));
  assert.equal(idleEnd, setupEnd + 1, "nothing moves until the button is pressed");
  const writes = lines.slice(idleEnd + 1, showEnd).map(parse);
  const C = PIP.channels.length;
  assert.equal(writes.length, (out.frames + 1) * C, "every frame plus the final park");
  const frames = FL.bake(PIP, s, fps);
  const start = writes[0][0];
  for (let f = 0; f < out.frames; f++) {
    for (let c = 0; c < C; c++) {
      const [ms, pin, us] = writes[f * C + c];
      assert.equal(pin, PIP.channels[c].pin);
      assert.equal(us, FL.toMicros(PIP.channels[c], frames[f][PIP.channels[c].id]), `frame ${f} channel ${c}`);
      assert.ok(ms - start >= f * 20 - 1, "never early");
    }
  }
  const park = writes.slice(out.frames * C).map((w) => w[2]);
  assert.deepEqual(park, PIP.channels.map((c) => FL.toMicros(c, c.rest)), "parks at rest after the show");
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("checkShow reports bad files", () => {
  assert.ok(FL.checkShow(PIP, null).length);
  assert.match(FL.checkShow(PIP, { duration: 500, tracks: {} }).join(), /duration/);
  assert.match(FL.checkShow(PIP, { duration: 5, tracks: { tail: [] } }).join(), /Unknown channel "tail"/);
  assert.match(FL.checkShow(PIP, { duration: 5, tracks: { beak: [{ t: -2, v: 0 }] } }).join(), /beak: Key times/);
});

test("sample.js holds the same show as pip-hello.json", () => {
  const code = fs.readFileSync(path.join(__dirname, "../examples/sample.js"), "utf8");
  const win = {};
  new Function("window", code)(win);
  assert.deepEqual(win.FigureLabSample, JSON.parse(fs.readFileSync(path.join(__dirname, "../examples/pip-hello.json"), "utf8")));
});
