// Figure Lab page: posing, keys, playback, tools and export.
(function () {
  "use strict";
  const FL = window.FigureLab;
  const FIG = FL.PIP;
  const $ = (id) => document.getElementById(id);

  const state = {
    show: FL.emptyShow(FIG, 8),
    t: 0,
    selected: FIG.channels[0].id,
    pose: Object.fromEntries(FIG.channels.map((c) => [c.id, c.rest])),
    playing: false,
    raf: null,
    startedAt: 0,
    startT: 0,
  };

  const round2 = (n) => Math.round(n * 100) / 100;
  const message = (text) => { $("message").textContent = text; };

  function buildRows() {
    const body = $("channelRows");
    body.textContent = "";
    for (const ch of FIG.channels) {
      const tr = document.createElement("tr");
      tr.dataset.channel = ch.id;
      const name = document.createElement("td");
      const pick = document.createElement("button");
      pick.type = "button";
      pick.className = "ghost";
      pick.textContent = ch.name;
      pick.addEventListener("click", () => select(ch.id));
      name.appendChild(pick);
      const poseTd = document.createElement("td");
      const slider = document.createElement("input");
      slider.type = "range";
      slider.min = String(ch.min);
      slider.max = String(ch.max);
      slider.step = "1";
      slider.value = String(ch.rest);
      slider.setAttribute("aria-label", `${ch.name} pose, ${ch.min} to ${ch.max} degrees`);
      slider.addEventListener("input", () => { state.pose[ch.id] = Number(slider.value); select(ch.id); renderFigure(posePreview()); });
      poseTd.appendChild(slider);
      const now = document.createElement("td");
      now.className = "mono now";
      const count = document.createElement("td");
      count.className = "count";
      const keyTd = document.createElement("td");
      const set = document.createElement("button");
      set.type = "button";
      set.textContent = "Set key";
      set.addEventListener("click", () => setKey(ch.id));
      keyTd.appendChild(set);
      tr.append(name, poseTd, now, count, keyTd);
      body.appendChild(tr);
    }
  }

  function posePreview() {
    const v = {};
    for (const ch of FIG.channels) v[ch.id] = FL.valueAt(FIG, state.show, ch.id, state.t);
    v[state.selected] = state.pose[state.selected];
    return v;
  }

  function select(id) {
    state.selected = id;
    for (const tr of $("channelRows").children) tr.classList.toggle("selected", tr.dataset.channel === id);
    renderKeys();
  }

  function setKey(id) {
    const ch = FIG.channels.find((c) => c.id === id);
    const keys = state.show.tracks[id].concat([{ t: round2(state.t), v: state.pose[id], ease: $("ease").value }]);
    state.show.tracks[id] = FL.normalizeTrack(keys);
    select(id);
    message(`Key set: ${ch.name} ${state.pose[id]}° at ${round2(state.t).toFixed(2)} s.`);
    render();
  }

  function deleteKey(id, index) {
    state.show.tracks[id].splice(index, 1);
    render();
  }

  function renderKeys() {
    const ch = FIG.channels.find((c) => c.id === state.selected);
    $("selectedName").textContent = ch.name;
    const list = $("keyList");
    list.textContent = "";
    state.show.tracks[ch.id].forEach((k, i) => {
      const li = document.createElement("li");
      li.textContent = `${k.t.toFixed(2)} s · ${round2(k.v)}° · ${k.ease}`;
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "×";
      del.setAttribute("aria-label", `Delete key at ${k.t.toFixed(2)} seconds`);
      del.addEventListener("click", () => deleteKey(ch.id, i));
      li.appendChild(del);
      list.appendChild(li);
    });
    if (!state.show.tracks[ch.id].length) {
      const li = document.createElement("li");
      li.textContent = "No keys yet: the figure holds its rest pose.";
      list.appendChild(li);
    }
  }

  function renderFigure(v) {
    const yaw = v.headYaw / 60;  // -1..1
    $("face").setAttribute("transform", `translate(${(yaw * 22).toFixed(2)} 0)`);
    $("head").setAttribute("transform", `rotate(${(-v.headPitch * 0.6).toFixed(2)} 150 140)`);
    $("lowerBeak").setAttribute("transform", `translate(0 ${(v.beak / 30 * 10).toFixed(2)})`);
    const lid = (v.lids / 80) * 48;
    $("lidL").setAttribute("height", lid.toFixed(2));
    $("lidR").setAttribute("height", lid.toFixed(2));
    $("wing").setAttribute("transform", `rotate(${(-v.wing).toFixed(2)} 205 190)`);
  }

  function renderChecks() {
    const problems = FL.limitProblems(FIG, state.show).concat(FL.speedProblems(FIG, state.show));
    const ul = $("problems");
    ul.textContent = "";
    for (const p of problems) {
      const li = document.createElement("li");
      li.textContent = p.message;
      ul.appendChild(li);
    }
    $("checksOk").hidden = problems.length > 0;
    return problems;
  }

  function render() {
    const v = {};
    for (const ch of FIG.channels) v[ch.id] = FL.valueAt(FIG, state.show, ch.id, state.t);
    renderFigure(v);
    $("time").textContent = `${state.t.toFixed(2)} s`;
    $("scrub").max = String(state.show.duration);
    $("scrub").value = String(state.t);
    for (const tr of $("channelRows").children) {
      const id = tr.dataset.channel;
      tr.querySelector(".now").textContent = `${Math.round(v[id])}°`;
      tr.querySelector(".count").textContent = String(state.show.tracks[id].length);
    }
    renderKeys();
    renderChecks();
  }

  function seek(t) {
    state.t = Math.max(0, Math.min(state.show.duration, t));
    // When the playhead moves, the sliders follow the show so the next key starts from what you see.
    for (const ch of FIG.channels) state.pose[ch.id] = Math.round(FL.valueAt(FIG, state.show, ch.id, state.t));
    for (const tr of $("channelRows").children) tr.querySelector("input").value = String(state.pose[tr.dataset.channel]);
    if (state.playing) { state.startT = state.t; state.startedAt = performance.now(); }
    render();
  }

  function tick(now) {
    if (!state.playing) return;
    const t = state.startT + (now - state.startedAt) / 1000;
    if (t >= state.show.duration) { stop(); seek(state.show.duration); return; }
    state.t = t;
    render();
    state.raf = requestAnimationFrame(tick);
  }

  function play() {
    if (state.t >= state.show.duration) state.t = 0;
    state.playing = true;
    state.startT = state.t;
    state.startedAt = performance.now();
    $("play").textContent = "Pause";
    state.raf = requestAnimationFrame(tick);
  }

  function stop() {
    state.playing = false;
    if (state.raf) cancelAnimationFrame(state.raf);
    $("play").textContent = "Play";
  }

  function load(show) {
    const copy = JSON.parse(JSON.stringify(show));
    const errors = FL.checkShow(FIG, copy);
    if (errors.length) { message(`That show wasn't loaded: ${errors.join("; ")}`); return false; }
    for (const ch of FIG.channels) if (!copy.tracks[ch.id]) copy.tracks[ch.id] = [];
    stop();
    state.show = copy;
    message(`Loaded "${copy.name}" (${copy.duration} s).`);
    seek(0);
    return true;
  }

  function addBlinks() {
    const seed = Math.max(1, Math.floor(Number($("seed").value) || 1));
    state.show.tracks.lids = FL.normalizeTrack(FL.autoBlinks(state.show.duration, { seed }));
    select("lids");
    message(`Added ${Math.floor((state.show.tracks.lids.length - 1) / 4)} blinks (seed ${seed}).`);
    render();
  }

  function applyLipSync(samples, sampleRate) {
    const keys = FL.lipSync(samples, sampleRate, { fps: 30 });
    state.show.tracks.beak = FL.normalizeTrack(keys);
    const seconds = samples.length / sampleRate;
    if (seconds > state.show.duration) state.show.duration = Math.min(120, Math.ceil(seconds));
    select("beak");
    message(`Beak synced to ${seconds.toFixed(1)} s of audio with ${keys.length} keys.`);
    render();
    return keys;
  }

  function download(name, text, type) {
    const blob = new Blob([text], { type });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function exportIno() {
    const out = FL.exportArduino(FIG, state.show, { fps: 50 });
    download("pip_show.ino", out.code, "text/plain");
    const problems = renderChecks();
    const notes = out.warnings.concat(problems.length ? ["Fix the safety check warnings before running it on real servos."] : []);
    message(`Sketch ready: ${out.frames} frames, ${out.bytes} bytes. ${notes.join(" ")}`.trim());
    return out;
  }

  $("play").addEventListener("click", () => (state.playing ? stop() : play()));
  $("scrub").addEventListener("input", (e) => seek(Number(e.target.value)));
  $("blinks").addEventListener("click", addBlinks);
  $("clear").addEventListener("click", () => { state.show.tracks[state.selected] = []; render(); });
  $("exportIno").addEventListener("click", exportIno);
  $("save").addEventListener("click", () => download("figure-show.json", JSON.stringify(state.show, null, 2), "application/json"));
  $("file").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try { load(JSON.parse(await f.text())); } catch (err) { message(`Couldn't read that file: ${err.message}`); }
  });
  $("audio").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { message("This browser can't decode audio."); return; }
    try {
      const ctx = new Ctx();
      const buf = await ctx.decodeAudioData(await f.arrayBuffer());
      applyLipSync(buf.getChannelData(0), buf.sampleRate);
      ctx.close();
    } catch (err) { message(`Couldn't read that audio: ${err.message}`); }
  });

  buildRows();
  select(state.selected);
  if (window.FigureLabSample) load(window.FigureLabSample); else render();
  window.__figureLab = { state, load, seek, play, stop, setKey, deleteKey, addBlinks, applyLipSync, exportIno, render };
})();
