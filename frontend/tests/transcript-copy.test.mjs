import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    contents: 'export { formatTranscript } from "./src/lib/transcript"; export { copyText } from "./src/lib/clipboard";',
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
  },
  bundle: true,
  write: false,
  format: "esm",
});
const { formatTranscript, copyText } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`
);

test("copies plain text and preserves paragraphs and accents", () => {
  assert.equal(formatTranscript({ raw_transcript: "  Introdução.\n\nConclusão!  " }, false), "Introdução.\n\nConclusão!");
});

test("copies every segment, including those beyond the first 150", () => {
  const transcript_segments = Array.from({ length: 301 }, (_, i) => ({
    start: i * 15, end: i * 15 + 10, text: `Trecho ${i + 1}`,
  }));
  const recording = { raw_transcript: "Texto completo", transcript_segments };
  const timestamped = formatTranscript(recording, true).split("\n");
  assert.equal(timestamped.length, 301);
  assert.equal(timestamped[0], "[0:00] Trecho 1");
  assert.equal(timestamped[240], "[1:00:00] Trecho 241");
  assert.equal(timestamped[300], "[1:15:00] Trecho 301");
  assert.equal(formatTranscript({ transcript_segments }, false).split("\n").length, 301);
});

test("handles empty transcriptions and does not invent timestamps", () => {
  assert.equal(formatTranscript({}, false), "");
  assert.equal(formatTranscript({ raw_transcript: "Sem horários" }, true), "");
  assert.equal(formatTranscript({ transcript_segments: [
    { start: 5.99, end: 6, text: "  Olá!  " },
    { start: 6, end: 7, text: " " },
    { start: NaN, end: 8, text: "Sem horário válido" },
  ] }, true), "[0:05] Olá!\nSem horário válido");
});

test("uses the Clipboard API when available", async (t) => {
  let copied;
  stubGlobal(t, "navigator", { clipboard: { writeText: async (text) => { copied = text; } } });
  await copyText("Transcrição completa");
  assert.equal(copied, "Transcrição completa");
});

for (const mode of ["missing", "denied", "failed", "throws"]) {
  test(`clipboard fallback: ${mode}`, async (t) => {
    stubGlobal(t, "navigator", mode === "missing" ? {} : {
      clipboard: { writeText: async () => { throw new Error("NotAllowedError"); } },
    });
    class Element {
      focus() { this.focused = true; }
    }
    stubGlobal(t, "HTMLElement", Element);
    const previousFocus = new Element();
    let removed = false;
    let selected = false;
    const textarea = {
      style: {},
      focus() {},
      select() { selected = true; },
      setSelectionRange(start, end) { assert.deepEqual([start, end], [0, this.value.length]); },
      remove() { removed = true; },
    };
    const range = {};
    const restoredRanges = [];
    stubGlobal(t, "document", {
      activeElement: previousFocus,
      getSelection: () => ({
        rangeCount: 1,
        getRangeAt: () => range,
        removeAllRanges() {},
        addRange: (value) => restoredRanges.push(value),
      }),
      createElement: () => textarea,
      body: { appendChild() {} },
      execCommand(command) {
        assert.equal(command, "copy");
        assert.ok(selected);
        assert.equal(textarea.value, "[0:00] Transcrição completa");
        if (mode === "throws") throw new Error("Copy unavailable");
        return mode !== "failed";
      },
    });

    const result = copyText("[0:00] Transcrição completa");
    if (mode === "failed" || mode === "throws") await assert.rejects(result);
    else await result;
    assert.ok(removed, "temporary textarea must be removed even on failure");
    assert.ok(previousFocus.focused, "keyboard focus must be restored");
    assert.deepEqual(restoredRanges, [range], "text selection must be restored");
  });
}

function stubGlobal(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  });
}
