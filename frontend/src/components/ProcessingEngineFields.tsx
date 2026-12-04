import { useState } from "react";
import { useSettings } from "@/hooks/useSettings";
import {
  getSummaryAiChoices, getTranscriptionChoices, NO_AUTO_SUMMARY,
  type AudioAiProvider,
} from "@/lib/engine-choices";
import type { TranscriptionProvider } from "@/lib/transcription";
import { tr } from "@/lib/ui-language";
import { EnginePicker } from "./EnginePicker";
import { QuickTranscriptionSettingsModal, type EngineConfiguration } from "./QuickTranscriptionSettingsModal";

export function useProcessingEngines(initial?: {
  transcription?: string | null;
  generation?: string | null;
}, audio = true) {
  const settings = useSettings();
  const [audioSelection, setAudio] = useState<string>();
  const [generationSelection, setGeneration] = useState<string>();
  const [configuration, setConfiguration] = useState<EngineConfiguration | null>(null);
  const transcriptionChoices = getTranscriptionChoices(settings.data);
  const aiChoices = getSummaryAiChoices(settings.data);
  const generationChoices = audio ? [...aiChoices.choices, NO_AUTO_SUMMARY] : aiChoices.choices;
  return {
    settings,
    configuration,
    setConfiguration,
    setAudio,
    setGeneration,
    transcriptionChoices: transcriptionChoices.choices,
    generationChoices,
    transcription: transcriptionChoices.choices.find((choice) => choice.id === (audioSelection ?? initial?.transcription) && choice.configured) ??
      transcriptionChoices.choices.find((choice) => choice.id === transcriptionChoices.defaultId),
    generation: generationChoices.find((choice) => choice.id === (generationSelection ?? initial?.generation) && choice.configured) ??
      generationChoices.find((choice) => choice.id === aiChoices.defaultId && choice.configured) ??
      (audio ? NO_AUTO_SUMMARY : undefined),
  };
}

export function EngineConfigurationDialog({ engines }: { engines: ReturnType<typeof useProcessingEngines> }) {
  const { configuration, setConfiguration, setAudio, setGeneration } = engines;
  return configuration && <QuickTranscriptionSettingsModal configuration={configuration}
    onClose={() => setConfiguration(null)}
    onConfigured={configuration.stage === "transcription" ? setAudio : setGeneration} />;
}

export function ProcessingEngineFields({ engines, audio = true, transcriptOnly = false, disabled }: {
  engines: ReturnType<typeof useProcessingEngines>;
  audio?: boolean;
  transcriptOnly?: boolean;
  disabled?: boolean;
}) {
  const { settings, transcription, generation, transcriptionChoices, generationChoices, setAudio, setGeneration, setConfiguration } = engines;
  const blocked = disabled || settings.isPending || Boolean(settings.error);
  return (
    <div className={audio && !transcriptOnly ? "grid gap-3 sm:grid-cols-2" : "grid gap-3"}>
      {audio && <EnginePicker<TranscriptionProvider> label={tr("Motor de transcrição")} choices={transcriptionChoices}
        value={transcription?.id} onChange={setAudio} disabled={blocked}
        onConfigure={() => setConfiguration({ stage: "transcription", provider: transcription?.id })} />}
      {!transcriptOnly && <EnginePicker<AudioAiProvider> label={tr("IA para resumos e mapas")} choices={generationChoices}
        value={generation?.id} onChange={setGeneration} disabled={blocked}
        onConfigure={() => setConfiguration({ stage: "llm", provider: generation?.id })} />}
      {settings.error && <p role="alert" className="text-xs text-danger-fg">
        {tr("Não foi possível carregar as configurações.")}{" "}
        <button type="button" className="underline" onClick={() => void settings.refetch()}>{tr("Tentar novamente")}</button>
      </p>}
    </div>
  );
}

export function GenerationEngineField({ engines, label, disabled }: {
  engines: ReturnType<typeof useProcessingEngines>;
  label: string;
  disabled?: boolean;
}) {
  return <EnginePicker<AudioAiProvider> label={label}
    choices={engines.generationChoices.filter((choice) => choice.id !== "none")}
    value={engines.generation?.id === "none" ? undefined : engines.generation?.id}
    onChange={engines.setGeneration} disabled={disabled || engines.settings.isPending}
    onConfigure={() => engines.setConfiguration({ stage: "llm", provider: engines.generation?.id })} />;
}
