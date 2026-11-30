import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const result = await build({ entryPoints: [fileURLToPath(new URL("../src/lib/transcription.ts", import.meta.url))], bundle: true, write: false, format: "esm" });
const { configuredTranscription, transcriptionChoice, transcriptionEngineLabel } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

test("OpenRouter is the default and existing explicit local settings are preserved", () => {
  assert.equal(configuredTranscription().provider, "openrouter");
  assert.equal(configuredTranscription({ settings: [{ key: "transcription_provider", value: "local" }, { key: "whisper_model", value: "small" }] }).model, "small");
});

test("provider changes use each provider's own model", () => {
  const previous = { whisper_model: "large-v3", openrouter_whisper_model: "vendor/audio" };
  assert.equal(transcriptionChoice({ ...previous, transcription_provider: "groq" }).model, "whisper-large-v3-turbo");
  assert.equal(transcriptionChoice({ ...previous, transcription_provider: "openai" }).model, "gpt-transcribe");
  assert.equal(transcriptionChoice({ ...previous, transcription_provider: "custom", custom_transcription_model: "asr" }).model, "asr");
  assert.equal(transcriptionChoice({ ...previous, transcription_provider: "local" }).model, "large-v3");
});

test("transcription history identifies every cloud engine", () => {
  for (const provider of ["openrouter", "openai", "groq", "custom"]) assert.match(transcriptionEngineLabel(provider), /Nuvem/);
  assert.equal(transcriptionEngineLabel("faster-whisper"), "Whisper Local");
});
