export const TRANSCRIPTION_PROVIDERS = [
  { value: "openrouter", label: "OpenRouter", badge: "Padrão", description: "Modelos de transcrição de diferentes fabricantes em uma única API.", modelKey: "openrouter_whisper_model", keyName: "openrouter_api_key", defaultModel: "openai/whisper-large-v3-turbo" },
  { value: "openai", label: "OpenAI", description: "Transcrição diretamente na API da OpenAI.", modelKey: "openai_transcription_model", keyName: "openai_api_key", defaultModel: "gpt-transcribe" },
  { value: "groq", label: "Groq", description: "Modelos Whisper na API Groq.", modelKey: "groq_transcription_model", keyName: "groq_api_key", defaultModel: "whisper-large-v3-turbo" },
  { value: "custom", label: "API de áudio personalizada", description: "Endpoint compatível com OpenAI que ofereça transcrição de áudio.", modelKey: "custom_transcription_model", keyName: "custom_transcription_api_key", defaultModel: "" },
  { value: "local", label: "Whisper Local (Offline)", badge: "Privado", description: "Transcreva no seu computador ou aparelho, sem API de nuvem.", modelKey: "whisper_model", keyName: "", defaultModel: "large-v3" },
] as const;
export type TranscriptionProvider = typeof TRANSCRIPTION_PROVIDERS[number]["value"] | "hianoter";

const SPONSORED_TRANSCRIPTION = {
  provider: "hianoter",
  label: "API do HiAnoter",
  engineLabel: "API do HiAnoter",
  model: "",
  isCloud: true,
} as const;

export function transcriptionChoice(values: Record<string, string>) {
  const definition = TRANSCRIPTION_PROVIDERS.find(item => item.value === values.transcription_provider) ?? TRANSCRIPTION_PROVIDERS[0];
  const model = values[definition.modelKey] || definition.defaultModel;
  return { ...definition, provider: definition.value, model, isCloud: definition.value !== "local", engineLabel: `${definition.label}${model ? ` (${model})` : ""}` };
}

export function transcriptionEngineLabel(engine?: string | null) {
  if (engine === "hianoter") return SPONSORED_TRANSCRIPTION.engineLabel;
  const cloud = TRANSCRIPTION_PROVIDERS.find(item => item.value !== "local" && item.value === engine);
  return cloud ? `${cloud.label} · Nuvem` : "Whisper Local";
}
