import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../public/recording-sw.js", import.meta.url), "utf8");
function worker(client = {}) {
  const events = {}, shown = [], closed = [], opened = [], commands = [];
  const page = { async focus() { commands.push("focus"); }, postMessage(command, ports) { commands.push(command); if (ports) queueMicrotask(() => ports[0].peer.onmessage?.({ data: { accepted: client.accepted !== false } })); }, ...client };
  const self = { addEventListener(name, handler) { events[name] = handler; }, skipWaiting: async () => {}, clients: { claim: async () => {}, get: async () => client.missing ? undefined : page, matchAll: async () => [], openWindow: async url => opened.push(url) }, registration: { getNotifications: async ({ tag }) => [{ close: () => closed.push(tag) }], showNotification: async (title, options) => shown.push({ title, options }) } };
  class MessageChannel { constructor() { this.port1 = { close() {} }; this.port2 = { peer: this.port1 }; } }
  vm.runInNewContext(source, { self, MessageChannel, setTimeout: client.instantTimeout ? fn => { queueMicrotask(fn); return 1; } : setTimeout, clearTimeout, encodeURIComponent });
  const dispatch = async (name, event) => { let completion; events[name]({ ...event, waitUntil(promise) { completion = promise; } }); await completion; };
  return { dispatch, shown, closed, opened, commands };
}

test("web notifications reflect capture, pause, completion and explicit cleanup", async () => {
  const { dispatch, shown, closed } = worker();
  for (const status of ["recording", "paused", "ready", "idle"]) await dispatch("message", { source: { id: "tab-a" }, data: { type: "hianoter-recording-state", sessionId: "session-a", status } });
  assert.equal(shown.length, 3); assert.match(shown[0].title, /Gravação no navegador/);
  assert.deepEqual(Array.from(shown[0].options.actions, action => action.action), ["pause", "stop"]);
  assert.deepEqual(Array.from(shown[1].options.actions, action => action.action), ["resume", "stop"]);
  assert.equal(shown[2].options.actions.length, 0); assert.equal(shown[0].options.silent, true);
  assert.deepEqual(closed, ["hianoter-recording-session-a"]);
});

test("a notification controls its own tab and session without opening a second window", async () => {
  const { dispatch, commands, opened } = worker();
  await dispatch("notificationclick", { action: "pause", notification: { data: { ownerClientId: "tab-a", sessionId: "session-a" }, close() {} } });
  assert.equal(commands.length, 1); assert.equal(commands[0].action, "pause"); assert.equal(commands[0].sessionId, "session-a"); assert.equal(opened.length, 0);
});

test("suspended tabs are focused when notification commands are not acknowledged", async () => {
  const { dispatch, commands } = worker({ accepted: false });
  await dispatch("notificationclick", { action: "stop", notification: { data: { ownerClientId: "tab-a", sessionId: "session-a" }, close() {} } });
  assert.equal(commands[1], "focus"); assert.equal(commands[2].action, "stop");
});

test("closed tabs reopen the explicit local recovery URL", async () => {
  const { dispatch, opened } = worker({ missing: true });
  await dispatch("notificationclick", { action: "stop", notification: { data: { ownerClientId: "tab-a", sessionId: "session a" }, close() {} } });
  assert.deepEqual(opened, ["/?recoverRecording=session%20a"]);
});

test("unsupported or malformed worker messages cannot create notifications", async () => {
  const { dispatch, shown } = worker();
  for (const data of [null, {}, { type: "hianoter-recording-state", sessionId: "a", status: "unexpected" }]) await dispatch("message", { data, source: { id: "tab-a" } });
  assert.equal(shown.length, 0);
});

test("transcription result notifications open the recording and report failure", async () => {
  const { dispatch, opened, shown } = worker();
  for (const success of [true, false]) {
    await dispatch("message", { source: { id: "tab-a" }, data: {
      type: "hianoter-transcription-result", recordingId: "aula 1", success,
    } });
  }
  assert.match(shown[0].title, /concluída/);
  assert.match(shown[1].options.body, /áudio está salvo/);
  assert.equal(shown[1].options.tag, shown[0].options.tag);
  await dispatch("notificationclick", { notification: { data: shown[1].options.data, close() {} } });
  assert.deepEqual(opened, ["/#/recording/aula%201"]);
});
