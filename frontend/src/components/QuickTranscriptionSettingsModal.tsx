import { tr, useUiLanguage } from "@/lib/ui-language";
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useSettings, useUpdateSettings, buildPatch } from "@/hooks/useSettings";
import { getSummaryAiChoices, getTranscriptionChoices, hasSavedKey, settingsValues, TEXT_ENGINES, type PersonalAiProvider } from "@/lib/engine-choices";
import { TRANSCRIPTION_PROVIDERS, type TranscriptionProvider } from "@/lib/transcription";
import { TranscriptionConfigCard } from "./TranscriptionConfigCard";
import { LLMConfigCard } from "./LLMConfigCard";
import { Button } from "./ui/button";
import { useFocusTrap } from "@/hooks/useFocusTrap";

export type EngineConfiguration =
  | { stage: "transcription"; provider?: TranscriptionProvider }
  | { stage: "llm"; provider?: string };

export function QuickTranscriptionSettingsModal({ configuration, onClose, onConfigured }: {
  configuration: EngineConfiguration;
  onClose: () => void;
  onConfigured?: (provider: string) => void;
}) {
  useUiLanguage();
  const { data, isPending, error, refetch } = useSettings();
  const update = useUpdateSettings();
  const [changes, setChanges] = useState<Record<string, string>>({});
  const values = { ...settingsValues(data), ...changes };
  const audio = configuration.stage === "transcription";
  const choices = audio ? getTranscriptionChoices(data).choices : getSummaryAiChoices(data).choices;
  const personal = choices.filter((choice) => choice.id !== "hianoter");
  const [selection, setSelection] = useState<string | undefined>(configuration.provider);
  const provider = personal.find((choice) => choice.id === selection)?.id ??
    personal.find((choice) => !choice.configured)?.id ?? personal[0].id;
  const audioDefinition = TRANSCRIPTION_PROVIDERS.find((option) => option.value === provider);
  const keyName = audioDefinition?.keyName || TEXT_ENGINES[provider as PersonalAiProvider]?.key;
  const saved = personal.find((choice) => choice.id === provider)?.configured;
  const isFreellmapiEmbedded = !audio && provider === "freellmapi" && (values.freellmapi_mode || "embedded") === "embedded";
  const canApply = audio && provider === "custom"
    ? Boolean(values.custom_transcription_base_url?.trim() && values.custom_transcription_model?.trim())
    : provider === "custom" || isFreellmapiEmbedded || saved || (keyName && (values[keyName]?.trim() || hasSavedKey(data, keyName)));
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const dismiss = () => { if (!update.isPending) onClose(); };
  useFocusTrap(true, panelRef, dismiss);

  const setValue = (key: string, value: string) => setChanges((previous) => ({ ...previous, [key]: value }));
  const save = () => {
    const patch = buildPatch(data?.settings ?? [], values, new Set(Object.keys(changes)));
    if (!audio && provider === "custom" && !values.custom_llm_base_url?.trim() && values.llm_provider !== "custom") {
      patch.custom_llm_base_url = "http://localhost:11434/v1";
    }
    update.mutate(patch, { onSuccess: () => { onConfigured?.(provider); onClose(); } });
  };

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/60 app-modal-overlay">
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="app-modal-frame flex w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-paper shadow-depth">
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          <div>
            <h2 id={titleId} className="text-base font-semibold text-ink">
              {audio ? tr("Configurar transcrição") : tr("Configurar geração com IA")}
            </h2>
            <p className="text-xs text-ink-soft">{tr("Salve a chave e o modelo para usar este provedor quando quiser.")}</p>
          </div>
          <Button variant="ghost" size="icon" onClick={dismiss} aria-label={tr("Fechar")} disabled={update.isPending}>
            <X className="size-5" />
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {isPending && <p role="status" className="text-sm text-ink-soft">{tr("Carregando configurações…")}</p>}
          {error && <div role="alert" className="text-sm text-danger-fg">
            {error.message}
            <Button variant="ghost" onClick={() => void refetch()}>{tr("Tentar novamente")}</Button>
          </div>}
          {data && (audio ? <TranscriptionConfigCard values={values} onChange={setValue} settings={data}
            provider={provider} onProviderChange={setSelection} />
            : <LLMConfigCard values={values} onChange={setValue} settings={data}
              provider={provider as PersonalAiProvider} onProviderChange={setSelection} />)}
          {data && !canApply && <p className="mt-2 text-xs text-ink-soft">{tr(audio && provider === "custom"
            ? "Informe a URL e o modelo de transcrição para usar este provedor."
            : "Informe a chave de API para usar este provedor.")}</p>}
          {update.error && <p role="alert" className="mt-2 text-sm text-danger-fg">{update.error.message}</p>}
        </div>
        <footer className="app-modal-footer flex justify-end gap-2 border-t border-line bg-surface px-4 pt-3">
          <Button variant="surface" onClick={dismiss} disabled={update.isPending}>{tr("Cancelar")}</Button>
          <Button onClick={save} loading={update.isPending} disabled={!data || !!error || !canApply}>{tr("Salvar & Aplicar")}</Button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
