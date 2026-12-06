import { tr } from "@/lib/ui-language";
import { getSummaryAiChoices, getTranscriptionChoices, type SummaryAiProvider } from "@/lib/engine-choices";
import type { TranscriptionProvider } from "@/lib/transcription";
import type { SettingsResponse } from "@/types";
import { ApiKeyHelp } from "./ApiKeyHelp";
import { EnginePicker } from "./EnginePicker";
import { LLMConfigCard } from "./LLMConfigCard";
import { TranscriptionConfigCard } from "./TranscriptionConfigCard";
import { TranscriptionLanguageSelect } from "./TranscriptionLanguageSelect";

export function DefaultEngineSettings({ values, settings, onChange, disabled, preset }: {
  values: Record<string, string>;
  settings: SettingsResponse;
  onChange: (key: string, value: string) => void;
  disabled?: boolean;
  preset?: "own" | "sponsored";
}) {
  const transcription = getTranscriptionChoices(settings);
  const generation = getSummaryAiChoices(settings);
  const sponsored = settings.sponsored_available && (preset ?? values.usage_mode) === "sponsored";
  const preferredAudio = values.default_transcription_provider || (sponsored ? "hianoter" : values.transcription_provider);
  const preferredAi = values.default_llm_provider || (sponsored ? "hianoter" : values.llm_provider);
  const audio = transcription.choices.find((choice) => choice.id === preferredAudio)?.id ?? transcription.defaultId;
  const llm = generation.choices.find((choice) => choice.id === preferredAi)?.id ?? "openrouter";
  const changeAi = (provider: SummaryAiProvider) => {
    onChange("default_llm_provider", provider);
    if (provider === "custom" && !values.custom_llm_base_url && values.llm_provider !== "custom") {
      onChange("custom_llm_base_url", "http://localhost:11434/v1");
    }
  };
  return (
    <fieldset disabled={disabled} className="settings-engine-options min-w-0 space-y-4">
      <div className="grid gap-3 rounded-xl border border-line bg-surface p-3 sm:grid-cols-2">
        <EnginePicker<TranscriptionProvider> label={tr("Padrão de transcrição")} choices={transcription.choices}
          value={audio} onChange={(provider) => onChange("default_transcription_provider", provider)} />
        <EnginePicker<SummaryAiProvider> label={tr("Padrão de geração com IA")} choices={generation.choices}
          value={llm} onChange={changeAi} />
      </div>
      {(audio === "hianoter" || llm === "hianoter") && <ApiKeyHelp provider="hianoter" />}
      {audio === "hianoter" ? (
        <div className="rounded-xl border border-line bg-surface p-3">
          <TranscriptionLanguageSelect value={values.whisper_language || ""} onChange={(value) => onChange("whisper_language", value)} isDefault />
        </div>
      ) : <TranscriptionConfigCard provider={audio} values={values} settings={settings} onChange={onChange} />}
      {llm !== "hianoter" && <LLMConfigCard key={llm} provider={llm} values={values} settings={settings} onChange={onChange} />}
    </fieldset>
  );
}
