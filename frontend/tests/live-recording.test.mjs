import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const bundle = await build({ entryPoints: [fileURLToPath(new URL("../src/services/liveRecordingService.ts", import.meta.url))], bundle: true, write: false, format: "esm", tsconfig: fileURLToPath(new URL("../tsconfig.json", import.meta.url)) });
const { liveRecordingService } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };

function environment(t, getUserMedia, options = {}) {
  const originals = new Map();
  const replace = (key, value) => { originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }); };
  const timers = new Map(), frames = new Map(), intervals = new Map(), recorders = [], handlers = new Map();
  let nextId = 0, now = 10000;
  const window = new EventTarget();
  Object.assign(window, { location: { hostname: "localhost", protocol: "http:" }, isSecureContext: true,
    setTimeout: (fn, delay) => { const id = ++nextId; timers.set(id, { fn, delay }); return id; }, clearTimeout: id => timers.delete(id),
    setInterval: fn => { const id = ++nextId; intervals.set(id, fn); return id; }, clearInterval: id => intervals.delete(id) });
  class Recorder {
    static isTypeSupported() { return true; }
    constructor(stream, options = {}) { this.stream = stream; this.state = "inactive"; this.mimeType = options.mimeType || "audio/webm"; recorders.push(this); }
    start() { this.state = "recording"; }
    pause() { this.state = "paused"; }
    resume() { this.state = "recording"; }
    stop() { this.state = "inactive"; queueMicrotask(() => { this.ondataavailable?.({ data: new Blob(["tail"]) }); this.onstop?.(new Event("stop")); }); }
    data(text) { this.ondataavailable?.({ data: new Blob([text]) }); }
  }
  class AudioContext {
    state = "running";
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return { frequencyBinCount: 32, getByteFrequencyData(data) { data.fill(96); } }; }
    resume() { this.state = "running"; return Promise.resolve(); }
    suspend() { this.state = "suspended"; return Promise.resolve(); }
    close() { this.state = "closed"; return Promise.resolve(); }
  }
  window.AudioContext = AudioContext;
  replace("window", window);
  if (options.document) replace("document", options.document);
  replace("navigator", { mediaDevices: { getUserMedia }, permissions: { query: async () => ({ state: "granted" }) }, mediaSession: { setActionHandler: (key, cb) => handlers.set(key, cb) } });
  replace("MediaRecorder", Recorder); replace("MediaMetadata", class {});
  replace("Audio", class { play() { return Promise.resolve(); } pause() {} });
  replace("performance", { now: () => now });
  replace("requestAnimationFrame", fn => { const id = ++nextId; frames.set(id, fn); return id; });
  replace("cancelAnimationFrame", id => frames.delete(id));
  replace("clearInterval", window.clearInterval);
  const dateNow = Date.now; Date.now = () => now;
  const service = new liveRecordingService.constructor();
  t.after(() => { service.cancel(); Date.now = dateNow; for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  return { service, recorders, timers, frames, handlers, advance(ms) { now += ms; for (const fn of intervals.values()) fn(); }, frame() { const current = [...frames.values()]; frames.clear(); for (const fn of current) fn(now); } };
}

function stream() {
  const track = new EventTarget(); Object.assign(track, { readyState: "live", stopCount: 0, stop() { this.stopCount++; this.readyState = "ended"; } });
  return { track, getTracks: () => [track], getAudioTracks: () => [track] };
}

test("repeated start while permission is pending requests the microphone once", async t => {
  const permission = deferred(); let calls = 0;
  const { service } = environment(t, () => { calls++; return permission.promise; });
  const first = service.start(), second = service.start(); await flush();
  const microphone = stream(); permission.resolve(microphone); await Promise.all([first, second]);
  assert.equal(calls, 1); assert.equal(service.getStatus(), "recording");
});

test("permission granted after cancellation cannot replace a newer recording", async t => {
  const oldPermission = deferred(), newPermission = deferred(); let calls = 0;
  const { service, recorders } = environment(t, () => (++calls === 1 ? oldPermission : newPermission).promise);
  const first = service.start(); await flush(); service.cancel();
  const second = service.start(); await flush();
  const current = stream(), obsolete = stream(); newPermission.resolve(current); await second;
  oldPermission.resolve(obsolete); await first;
  assert.equal(obsolete.track.stopCount, 1); assert.equal(current.track.stopCount, 0);
  assert.equal(recorders.length, 1); assert.equal(recorders[0].stream, current);
});

test("simultaneous finalization keeps the complete recording and returns the same file", async t => {
  const { service, recorders } = environment(t, async () => stream()); await service.start();
  recorders[0].data("header"); const first = service.stop(), second = service.stop();
  const files = await Promise.all([first, second]);
  assert.equal(files[0], files[1]); assert.equal(await files[0].text(), "headertail");
});

test("pause and resume restart the volume meter and retain fractional seconds", async t => {
  const { service, frame, advance } = environment(t, async () => stream()); await service.start(); frame();
  assert.ok(service.getVolumeLevel() > 0);
  advance(600); service.pause(); frame(); assert.equal(service.getVolumeLevel(), 0); advance(2000); service.resume(); frame();
  assert.ok(service.getVolumeLevel() > 0);
  advance(600); service.pause(); assert.equal(service.getDuration(), 1);
});

test("an unanswered permission prompt times out and a late grant releases the microphone", async t => {
  const permission = deferred(); let calls = 0;
  const { service, timers } = environment(t, () => ++calls === 1 ? permission.promise : Promise.resolve(stream()));
  const first = service.start();
  [...timers.values()].find(timer => timer.delay === 30000).fn();
  await assert.rejects(first, /demorou demais/); assert.equal(service.getStatus(), "idle");
  await service.start(); const obsolete = stream(); permission.resolve(obsolete); await flush();
  assert.equal(obsolete.track.stopCount, 1); assert.equal(service.getStatus(), "recording");
});

test("permission denial does not request the microphone again and retry needs no reload", async t => {
  let calls = 0;
  const { service } = environment(t, async () => { if (++calls === 1) throw new DOMException("Denied", "NotAllowedError"); return stream(); });
  await assert.rejects(service.start("old-device"), /Acesso ao microfone negado/);
  assert.equal(calls, 1); assert.equal(service.getStatus(), "idle");
  await service.start(); assert.equal(service.getStatus(), "recording");
});

test("a stalled Permissions API never blocks the actual microphone request", async t => {
  const { service } = environment(t, async () => stream());
  navigator.permissions.query = () => new Promise(() => {});
  await service.start(); assert.equal(service.getStatus(), "recording");
});

test("OS stop preserves the file until upload acknowledgement", async t => {
  const { service, recorders, handlers } = environment(t, async () => stream()); await service.start(); recorders[0].data("header");
  handlers.get("stop")(); await flush();
  assert.equal(service.getStatus(), "ready"); const file = await service.stop(); assert.equal(await file.text(), "headertail");
  await service.start(); assert.equal(recorders.length, 1); assert.equal(await service.stop(), file);
  await service.acknowledge(); assert.equal(service.getStatus(), "idle"); await service.start(); assert.equal(recorders.length, 2);
});

test("reopening an interrupted session retains earlier audio even if microphone access fails first", async t => {
  let requests = 0;
  const { service, recorders } = environment(t, async () => {
    if (++requests === 2) throw new DOMException("Denied", "NotAllowedError");
    return stream();
  });
  await service.start();
  recorders[0].data("first");
  await service.stop();
  await assert.rejects(service.continueRecording(), /Acesso ao microfone negado/);
  assert.equal(service.getStatus(), "ready");
  await service.continueRecording();
  recorders[1].data("second");
  const files = await service.finalizeParts();
  assert.deepEqual(await Promise.all(files.map(file => file.text())), ["firsttail", "secondtail"]);
});

test("an interrupted microphone keeps the last audio chunk and explains the interruption", async t => {
  const microphone = stream(), { service, recorders } = environment(t, async () => microphone); const errors = [];
  service.on("error", error => errors.push(error)); await service.start(); recorders[0].data("header");
  microphone.track.dispatchEvent(new Event("ended")); await flush();
  assert.equal(service.getStatus(), "ready"); assert.equal(await (await service.stop()).text(), "headertail"); assert.match(errors[0], /desconectado/);
});

test("late events from a discarded recorder cannot enter a new recording", async t => {
  const { service, recorders } = environment(t, async () => stream()); await service.start();
  const lateData = recorders[0].ondataavailable; service.cancel(); await service.start();
  lateData({ data: new Blob(["obsolete"]) }); recorders[1].data("new");
  assert.equal(await (await service.stop()).text(), "newtail");
});

test("empty audio and a recorder that never confirms stop leave a recoverable state", async t => {
  const { service, recorders, timers } = environment(t, async () => stream()); const errors = [];
  service.on("error", error => errors.push(error)); await service.start(); recorders[0].stop = function() { this.state = "inactive"; queueMicrotask(() => this.onstop?.()); };
  assert.equal(await service.stop(), null); assert.equal(service.getStatus(), "idle"); assert.match(errors[0], /não produziu áudio/);
  await service.start(); recorders[1].data("retained"); recorders[1].stop = function() { this.state = "inactive"; };
  const stop = service.stop(); [...timers.values()].find(timer => timer.delay === 5000).fn();
  assert.equal(await (await stop).text(), "retained"); assert.equal(service.getStatus(), "ready");
});

test("locked-screen finalization waits for delayed audio instead of discarding the last chunk", async t => {
  const document = new EventTarget(); document.visibilityState = "hidden";
  const { service, recorders, timers } = environment(t, async () => stream(), { document });
  await service.start(); recorders[0].data("header"); recorders[0].stop = function() { this.state = "inactive"; };
  const stopped = service.stop(); [...timers.values()].find(timer => timer.delay === 5000).fn();
  assert.equal(service.getStatus(), "finishing");
  document.visibilityState = "visible"; document.dispatchEvent(new Event("visibilitychange"));
  recorders[0].data("delayed-tail"); recorders[0].onstop();
  assert.equal(await (await stopped).text(), "headerdelayed-tail"); assert.equal(service.getStatus(), "ready");
});

test("HTTP over a network IP explains the HTTPS requirement without leaving a loading state", async t => {
  const { service } = environment(t, async () => stream());
  navigator.mediaDevices = undefined; window.isSecureContext = false;
  await assert.rejects(service.start(), /HTTPS.*HTTP pelo IP da rede/); assert.equal(service.getStatus(), "idle");
});

test("unsupported MediaRecorder fails before requesting microphone permission", async t => {
  let requests = 0;
  const { service } = environment(t, async () => { requests++; return stream(); });
  globalThis.MediaRecorder = undefined;
  await assert.rejects(service.start(), /não suporta gravação/); assert.equal(requests, 0); assert.equal(service.getStatus(), "idle");
});

test("recording profiles pass matching audio constraints and bitrate to web capture", async t => {
  const seen = [];
  const { service, recorders } = environment(t, async constraints => { seen.push(constraints); return stream(); });
  service.setProfile("classroom");
  await service.start();
  assert.equal(seen[0].audio.echoCancellation, false);
  assert.equal(seen[0].audio.noiseSuppression, false);
  assert.equal(seen[0].audio.autoGainControl, false);
  service.cancel();

  service.setProfile("noisy_room");
  await service.start();
  assert.equal(seen[1].audio.echoCancellation, false);
  assert.equal(seen[1].audio.noiseSuppression, true);
  assert.equal(seen[1].audio.autoGainControl, true);
  service.cancel();

  service.setProfile("studio");
  await service.start();
  assert.equal(seen[2].audio.autoGainControl, false);
  assert.equal(recorders.length, 3);
});
