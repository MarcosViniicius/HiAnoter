import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  Sparkles,
  X,
} from "lucide-react";
import { useTranscribeRecording } from "@/hooks/queries";
import { useUpdateSettings } from "@/hooks/useSettings";
import { EngineConfigurationDialog, ProcessingEngineFields, useProcessingEngines } from "./ProcessingEngineFields";
import {
  buildDefaultTranscriptionPatch,
  getTranscriptionChoices,
} from "@/lib/engine-choices";
import { Button } from "./ui/button";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { TranscriptionLanguageSelect } from "./TranscriptionLanguageSelect";
import { AudioPreprocessingOption } from "./AudioPreprocessingOption";
import { cn } from "@/lib/utils";

export function TranscribeModal({
  recordingId,
  transcriptionProvider,
  llmProvider,
  open,
  onClose,
}: {
  recordingId: string;
  transcriptionProvider?: string | null;
  llmProvider?: string | null;
  open: boolean;
  onClose: () => void;
  onOpenSettings?: () => void;
}) {
  useUiLanguage();
  const engines = useProcessingEngines({ transcription: transcriptionProvider, generation: llmProvider });
  const { data: settingsData, isPending: settingsPending, error: settingsError, refetch } = engines.settings;
  const updateSettings = useUpdateSettings();
  const { defaultId } = getTranscriptionChoices(settingsData);
  const currentLanguage = (settingsData?.settings.find((s) => s.key === "whisper_language")?.value as string) || "";

  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [languageOverride, setLanguageOverride] = useState<string | null>(null);
  const [audioPreprocessing, setAudioPreprocessing] = useState(false);
  const preprocessingDescriptionId = useId();
  const language = languageOverride ?? currentLanguage;

  useEffect(() => {
    if (open) {
      engines.setAudio(undefined);
      engines.setGeneration(undefined);
      setSaveAsDefault(false);
      setShowMoreOptions(false);
      setLanguageOverride(null);
      setAudioPreprocessing(false);
    }
  }, [open, recordingId]);

  const transcribeMutation = useTranscribeRecording();
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(open && !engines.configuration, panelRef, onClose);

  if (!open) return null;

  const activeChoice = engines.transcription;
  const canStart = Boolean(activeChoice?.configured) && !settingsPending && !settingsError;
  const isBusy = transcribeMutation.isPending || updateSettings.isPending;
  const handleStartTranscribe = async () => {
    if (!canStart || !activeChoice) return;
    try {
      if (saveAsDefault && activeChoice.id !== defaultId) {
        await updateSettings.mutateAsync(buildDefaultTranscriptionPatch(activeChoice.id));
      }
      await transcribeMutation.mutateAsync({
        id: recordingId,
        provider: activeChoice.id,
        llmProvider: engines.generation?.id,
        whisperModel: activeChoice.model || undefined,
        language,
        audioPreprocessing,
      });
      onClose();
    } catch {
      // Error displayed inline
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tr("Transcrever áudio")}
      ref={panelRef}
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
    >
      <div
        className="liquid-veil fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="liquid-sheet relative z-10 max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto overscroll-contain rounded-3xl border border-line bg-paper p-5 sm:p-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-line">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-sm">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-base font-semibold text-ink">{tr("Transcrever áudio")}</h3>
              <p className="text-xs text-ink-soft">{tr("Escolha como deseja transcrever esta gravação.")}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label={tr("Fechar transcrição")}
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-faint hover:bg-surface2 hover:text-ink transition-colors touch-tap"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Simplified Engine Picker */}
        <div className="mt-4 space-y-3">
          <ProcessingEngineFields engines={engines} disabled={isBusy} />

          {/* Save as default toggle when switching away from default */}
          {activeChoice && activeChoice.configured && activeChoice.id !== defaultId && (
            <label className="flex items-center gap-2 rounded-xl bg-surface px-3 py-2 text-xs text-ink-soft cursor-pointer select-none border border-line/70">
              <input
                type="checkbox"
                checked={saveAsDefault}
                onChange={(e) => setSaveAsDefault(e.target.checked)}
                className="h-4 w-4 shrink-0"
              />
              <span>{tr("Definir como meu padrão para próximas transcrições")}</span>
            </label>
          )}

          {/* Collapsible extras: Language + Audio Preprocessing */}
          <div className="rounded-xl border border-line/80 bg-surface overflow-hidden">
            <button
              type="button"
              onClick={() => setShowMoreOptions((v) => !v)}
              aria-expanded={showMoreOptions}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-ink-soft hover:text-ink transition-colors"
            >
              <span>{tr("Idioma e melhoria de áudio")}</span>
              <ChevronDown className={cn("h-4 w-4 transition-transform", showMoreOptions && "rotate-180")} />
            </button>
            {showMoreOptions && (
              <div className="space-y-3 border-t border-line/70 px-3.5 py-3">
                <TranscriptionLanguageSelect
                  value={language}
                  onChange={setLanguageOverride}
                  disabled={isBusy || settingsPending}
                />
                <AudioPreprocessingOption
                  checked={audioPreprocessing}
                  onChange={setAudioPreprocessing}
                  disabled={isBusy}
                  descriptionId={preprocessingDescriptionId}
                />
                <p id={preprocessingDescriptionId} className="text-[11px] leading-relaxed text-ink-faint">
                  {tr("Ajuda a levantar vozes baixas ou com eco preservando o áudio original.")}
                </p>
              </div>
            )}
          </div>

          {(settingsError || transcribeMutation.error || updateSettings.error) && (
            <div role="alert" className="rounded-xl border border-danger-line bg-danger-bg px-3 py-2 text-xs text-danger-fg space-y-1.5">
              <p>{transcribeMutation.error?.message || updateSettings.error?.message || tr("Não foi possível carregar as configurações.")}</p>
              {settingsError && (
                <Button variant="ghost" size="sm" onClick={() => void refetch()}>
                  {tr("Tentar novamente")}
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-5 flex items-center justify-end gap-2 pt-3.5 border-t border-line">
          <Button variant="surface" size="sm" onClick={onClose} disabled={isBusy}>
            {tr("Cancelar")}
          </Button>
          <Button onClick={handleStartTranscribe} loading={isBusy} disabled={!canStart}>
            <Sparkles className="h-3.5 w-3.5" />
            {tr("Iniciar Nova Transcrição")}
          </Button>
        </div>
      </div>
      <EngineConfigurationDialog engines={engines} />
    </div>,
    document.body,
  );
}
