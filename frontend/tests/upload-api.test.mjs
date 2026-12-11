import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const result = await build({
  entryPoints: [fileURLToPath(new URL("../src/lib/api.ts", import.meta.url))],
  bundle: true, write: false, format: "esm", define: { "import.meta.env.VITE_API_BASE": '""' },
});
const { api, getAuthToken, setAuthToken, switchApiServer } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

test("expired authentication during an XHR upload opens authentication and rejects the request", async (t) => {
  const oldWindow = globalThis.window, oldXhr = globalThis.XMLHttpRequest;
  const window = new EventTarget();
  let unauthorized = 0;
  window.addEventListener("hinoter:unauthorized", () => unauthorized++);
  class Xhr {
    upload = {};
    status = 401;
    response = { detail: "Sessão expirada" };
    open() {}
    setRequestHeader() {}
    send() { queueMicrotask(() => this.onload()); }
  }
  globalThis.window = window;
  globalThis.XMLHttpRequest = Xhr;
  t.after(() => { globalThis.window = oldWindow; globalThis.XMLHttpRequest = oldXhr; });
  const file = new File(["áudio"], "aula.wav");
  await assert.rejects(api.upload(file, { onProgress() {} }), /Sessão expirada/);
  assert.equal(unauthorized, 1);
  assert.equal(file.name, "aula.wav");
});

test("switching the Android server drops the old session token before requests can resume", (t) => {
  const storage = () => {
    const values = new Map();
    return {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    };
  };
  for (const name of ["localStorage", "sessionStorage", "window"]) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value: name === "window" ? new EventTarget() : storage(), configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  switchApiServer("https://server-a.example");
  setAuthToken("test-session-token");
  switchApiServer("https://server-a.example/");
  assert.equal(getAuthToken(), "test-session-token");
  switchApiServer("https://server-b.example");
  assert.equal(getAuthToken(), "");
});
