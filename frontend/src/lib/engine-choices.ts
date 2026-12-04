import type { SettingsResponse } from "@/types";
import { TRANSCRIPTION_PROVIDERS, type TranscriptionProvider } from "@/lib/transcription";

export type SummaryAiProvider = "hianoter" | "openrouter" | "openai" | "gemini" | "freellmapi" | "custom";
export type PersonalAiProvider = Exclude<SummaryAiProvider, "hianoter">;
export type AudioAiProvider = SummaryAiProvider | "none";

export interface EngineChoice<T extends string> {
  id: T;
  label: string;
  subtitle: string;
  model?: string;
  configured: boolean;
}

export const TEXT_ENGINES = {
  openrouter: { label: "OpenRouter", key: "openrouter_api_key", model: "openrouter_model", endpoint: "openrouter_base_url", defaultModel: "anthropic/claude-3.5-sonnet" },
  openai: { label: "OpenAI", key: "openai_api_key", model: "openai_llm_model", endpoint: "openai_llm_base_url", defaultModel: "gpt-4o-mini" },
  gemini: { label: "Google Gemini", key: "gemini_api_key", model: "gemini_llm_model", endpoint: "gemini_llm_base_url", defaultModel: "gemini-2.0-flash" },
  freellmapi: { label: "FreeLLMAPI", key: "freellmapi_api_key", model: "freellmapi_model", endpoint: "freellmapi_base_url", defaultModel: "auto" },
  custom: { label: "API Personalizada / Local", key: "custom_llm_api_key", model: "custom_llm_model", endpoint: "custom_llm_base_url", defaultModel: "llama3.2" },
} as const;

export function settingsValues(data?: SettingsResponse): Record<string, string> {
  return Object.fromEntries((data?.settings ?? []).map((item) => [item.key, item.secret ? "" : String(item.value ?? "")]));
}

export function hasSavedKey(data: SettingsResponse | undefined, key: string) {
  return Boolean(data?.keys_status?.[key]?.configured || data?.settings.some((item) => item.key === key && item.secret && item.set));
}

const hianoter = {
  id: "hianoter",
  label: "API do HiAnoter",
  subtitle: "Nuvem gratuita com anúncios",
  configured: true,
} as const;

export const NO_AUTO_SUMMARY = {
  id: "none",
  label: "Somente transcrever",
  subtitle: "Você pode gerar um resumo depois.",
  configured: true,
} as const;

export function getTranscriptionChoices(data?: SettingsResponse) {
  const values = settingsValues(data);
  const choices: EngineChoice<TranscriptionProvider>[] = TRANSCRIPTION_PROVIDERS.map((engine) => {
    const model = values[engine.modelKey] || engine.defaultModel;
    const configured = engine.value === "local" || (engine.value === "custom"
      ? Boolean(values.custom_transcription_base_url?.trim() && model.trim())
      : hasSavedKey(data, engine.keyName) || (engine.value === "openrouter"
        && values.llm_provider === "openrouter" && hasSavedKey(data, "llm_api_key")));
    return { id: engine.value, label: engine.label, subtitle: model, model, configured };
  });
  if (data?.sponsored_available) choices.unshift(hianoter);
  const preferred = values.default_transcription_provider ||
    (values.usage_mode === "sponsored" ? "hianoter" : values.transcription_provider);
  const defaultId = choices.find((choice) => choice.id === preferred && choice.configured)?.id ?? "local";
  return { choices, defaultId };
}

export function getSummaryAiChoices(data?: SettingsResponse) {
  const values = settingsValues(data);
  const choices: EngineChoice<SummaryAiProvider>[] = (Object.keys(TEXT_ENGINES) as PersonalAiProvider[]).map((id) => {
    const engine = TEXT_ENGINES[id];
    const legacy = values.llm_provider === id;
    const legacyModel = legacy ? values.llm_model : "";
    const model = (id === "openrouter" ? legacyModel || values[engine.model] : values[engine.model] || legacyModel) || engine.defaultModel;
    const configured = id === "custom"
      ? Boolean(values[engine.endpoint]?.trim() || legacy)
      : id === "freellmapi"
      ? (values.freellmapi_mode || "embedded") === "embedded" || hasSavedKey(data, engine.key) || (legacy && hasSavedKey(data, "llm_api_key"))
      : hasSavedKey(data, engine.key) || (legacy && hasSavedKey(data, "llm_api_key"));
    const subtitle = id === "freellmapi" && (values.freellmapi_mode || "embedded") === "embedded"
      ? `${model} · Grátis sem chave`
      : model;
    return { id, label: engine.label, subtitle, model, configured };
  });
  if (data?.sponsored_available) choices.unshift(hianoter);
  const preferred = values.default_llm_provider || (values.usage_mode === "sponsored" ? "hianoter" : values.llm_provider);
  const defaultId = preferred === "hianoter" ? preferred :
    choices.find((choice) => choice.id === preferred)?.id ?? "openrouter";
  return { choices, defaultId };
}

export function buildDefaultTranscriptionPatch(provider: TranscriptionProvider): Record<string, string> {
  return { default_transcription_provider: provider };
}

export function buildDefaultSummaryAiPatch(provider: SummaryAiProvider): Record<string, string> {
  return { default_llm_provider: provider };
}
