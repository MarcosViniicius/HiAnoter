import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const bundle = await build({ entryPoints: [fileURLToPath(new URL("../src/lib/api.ts", import.meta.url))], bundle: true, write: false, format: "esm", define: { "import.meta.env.VITE_API_BASE": '""' } });
const { api } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
const result = { ok: true, checks: [{ id: "llm", label: "IA", ok: true, detail: "Conexão verificada" }] };

function environment(t, fetcher) {
  const previous = { window: globalThis.window, fetch: globalThis.fetch };
  const window = new EventTarget(), timers = new Map(); let nextTimer = 0;
  window.setTimeout = callback => { const id = ++nextTimer; timers.set(id, callback); return id; };
  window.clearTimeout = id => timers.delete(id);
  globalThis.window = window; globalThis.fetch = fetcher;
  t.after(() => Object.assign(globalThis, previous));
  return { window, timers };
}

test("configuration test sends unsaved values as JSON and releases its deadline", async t => {
  let request;
  const { timers } = environment(t, async (url, options) => { request = { url, options }; return Response.json(result); });
  const values = { llm_provider: "custom", llm_model: "draft-model" };
  assert.deepEqual(await api.testSettings(values), result);
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.get("Content-Type"), "application/json");
  assert.deepEqual(JSON.parse(request.options.body), { values });
  assert.equal(timers.size, 0);
});

test("configuration test deadline ends a stalled request with a readable error", async t => {
  const { timers } = environment(t, (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))));
  const pending = api.testSettings();
  [...timers.values()][0]();
  await assert.rejects(pending, /demorou demais/);
  assert.equal(timers.size, 0);
});

test("configuration test can be cancelled without reporting a timeout", async t => {
  const { timers } = environment(t, (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))));
  const controller = new AbortController();
  const pending = api.testSettings({}, controller.signal);
  controller.abort();
  await assert.rejects(pending, error => error.name === "AbortError");
  assert.equal(timers.size, 0);
});

test("unexpected diagnostic responses reject instead of crashing the settings screen", async t => {
  let data;
  environment(t, async () => Response.json(data));
  for (data of [null, {}, { ok: true }, { ok: true, checks: [] }, { ok: true, checks: [{ id: "llm" }] }]) {
    await assert.rejects(api.testSettings(), /resultado de teste inválido/);
  }
});

test("diagnostic authentication failure opens authentication and retains its error", async t => {
  const { window, timers } = environment(t, async () => Response.json({ detail: "Sessão expirada" }, { status: 401 }));
  let unauthorized = 0;
  window.addEventListener("hinoter:unauthorized", () => unauthorized++);
  await assert.rejects(api.testSettings(), /Sessão expirada/);
  assert.equal(unauthorized, 1);
  assert.equal(timers.size, 0);
});
