const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const dir = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(dir, "index.html"), "utf8").replace(/<script src="[^"]+"><\/script>/g, "");
const scripts = ["figure.js", "examples/sample.js", "app.js"].map((f) => fs.readFileSync(path.join(dir, f), "utf8"));

function open() {
  const dom = new JSDOM(html, { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  const downloads = [];
  w.Blob = class { constructor(parts, opts) { this.text = parts.join(""); this.type = opts && opts.type; } };
  w.URL.createObjectURL = (b) => { downloads.push(b); return "blob:test"; };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () { downloads[downloads.length - 1].name = this.download; };
  for (const s of scripts) w.eval(s);
  const d = w.document;
  const $ = (id) => d.getElementById(id);
  const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  const row = (id) => d.querySelector(`#channelRows tr[data-channel="${id}"]`);
  return { w, d, $, click, row, app: w.__figureLab, downloads };
}

test("opens with the sample show, five channels and no safety problems", () => {
  const p = open();
  assert.equal(p.d.querySelectorAll("#channelRows tr").length, 5);
  assert.match(p.$("message").textContent, /Pip says hello/);
  assert.equal(p.$("checksOk").hidden, false);
  assert.equal(p.d.querySelectorAll("#problems li").length, 0);
  assert.equal(p.row("lids").querySelector(".count").textContent, "9");
});

test("scrubbing moves the figure: head turned, eyes shut mid-blink, wing up", () => {
  const p = open();
  p.app.seek(1.5);
  assert.equal(p.$("face").getAttribute("transform"), "translate(-12.83 0)");
  assert.equal(p.row("headYaw").querySelector(".now").textContent, "-35°");
  p.app.seek(2.6);
  assert.equal(p.$("lidL").getAttribute("height"), "48.00");
  p.app.seek(5.2);
  assert.equal(p.$("wing").getAttribute("transform"), "rotate(-70.00 205 190)");
  assert.equal(p.row("wing").querySelector("input").value, "70", "slider follows the playhead");
});

test("posing with a slider and setting a key adds it in time order", () => {
  const p = open();
  p.app.seek(7);
  const slider = p.row("headYaw").querySelector("input");
  slider.value = "45";
  slider.dispatchEvent(new p.w.Event("input"));
  assert.equal(p.$("face").getAttribute("transform"), "translate(16.50 0)", "preview shows the pose before it's keyed");
  p.click(p.row("headYaw").querySelector("td:last-child button"));
  const keys = p.app.state.show.tracks.headYaw;
  assert.equal(keys.length, 6);
  assert.deepEqual([keys[5].t, keys[5].v, keys[5].ease], [7, 45, "ease"]);
  assert.match(p.$("message").textContent, /Key set: Head turn 45° at 7.00 s/);
  assert.equal(p.d.querySelectorAll("#keyList li").length, 6);
});

test("a key that makes the head whip around shows a speed warning, and deleting it clears it", () => {
  const p = open();
  p.app.seek(5.6);
  const slider = p.row("headYaw").querySelector("input");
  slider.value = "-60";
  slider.dispatchEvent(new p.w.Event("input"));
  p.click(p.row("headYaw").querySelector("td:last-child button"));
  assert.equal(p.$("checksOk").hidden, true);
  assert.match(p.$("problems").textContent, /Head turn moves at \d+°\/s/);
  const keyButtons = [...p.d.querySelectorAll("#keyList button")];
  const idx = p.app.state.show.tracks.headYaw.findIndex((k) => k.t === 5.6);
  p.click(keyButtons[idx]);
  assert.equal(p.d.querySelectorAll("#problems li").length, 0);
  assert.equal(p.$("checksOk").hidden, false);
});

test("Add natural blinks replaces the lid track and is repeatable with a seed", () => {
  const p = open();
  p.$("seed").value = "9";
  p.click(p.$("blinks"));
  const a = JSON.stringify(p.app.state.show.tracks.lids);
  assert.match(p.$("message").textContent, /Added \d+ blinks \(seed 9\)/);
  p.click(p.$("blinks"));
  assert.equal(JSON.stringify(p.app.state.show.tracks.lids), a);
  assert.equal(p.$("selectedName").textContent, "Eyelids");
});

test("lip-sync from audio samples writes beak keys and stretches a short show to fit", () => {
  const p = open();
  const rate = 8000;
  const s = new Float32Array(rate * 10);
  for (let i = rate * 9; i < rate * 9.3; i++) s[i] = Math.sin(i / 3);
  const keys = p.app.applyLipSync(s, rate);
  assert.ok(keys.length > 2);
  assert.equal(p.app.state.show.duration, 10);
  assert.equal(p.$("scrub").max, "10");
  p.app.seek(9.2);
  assert.ok(Number(p.row("beak").querySelector(".now").textContent.replace("°", "")) > 10);
});

test("Download Arduino sketch gives an .ino with the whole show", () => {
  const p = open();
  p.click(p.$("exportIno"));
  assert.equal(p.downloads[0].name, "pip_show.ino");
  assert.match(p.downloads[0].text, /const uint16_t FRAMES = 401;/);
  assert.match(p.$("message").textContent, /Sketch ready: 401 frames, 4010 bytes/);
});

test("Save then load round-trips the show; a bad file is refused and the show kept", () => {
  const p = open();
  p.click(p.$("save"));
  const saved = JSON.parse(p.downloads[0].text);
  const q = open();
  q.app.load({ name: "x", duration: 3, tracks: {} });
  assert.equal(q.app.state.show.duration, 3);
  assert.equal(q.app.load(saved), true);
  assert.deepEqual(JSON.parse(JSON.stringify(q.app.state.show)), saved);
  assert.equal(q.app.load({ duration: 5, tracks: { tail: [] } }), false);
  assert.match(q.$("message").textContent, /wasn't loaded: Unknown channel "tail"/);
  assert.equal(q.app.state.show.name, "Pip says hello");
});

test("playback runs in real time and stops at the end", async () => {
  const p = open();
  p.app.seek(7.7);
  p.click(p.$("play"));
  assert.equal(p.$("play").textContent, "Pause");
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(p.app.state.playing, false);
  assert.equal(p.$("time").textContent, "8.00 s");
});
