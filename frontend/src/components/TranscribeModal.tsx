import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Cloud, Cpu, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { useTranscribeRecording } from "@/hooks/queries";
import { useSettings } from "@/hooks/useSettings";
import { configuredTranscription } from "@/lib/transcription";
import { QuickTranscriptionSettingsModal } from "./QuickTranscriptionSettingsModal";
import { Button } from "./ui/button";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { TranscriptionLanguageSelect } from "./TranscriptionLanguageSelect";
import { AudioPreprocessingOption } from "./AudioPreprocessingOption";

const preprocessingResults = [
  ["Voz muito baixa", "27%"],
  ["Voz muito baixa com ruído leve", "7,4%"],
  ["Voz distante com eco estável", "58%"],
] as const;

export function TranscribeModal({
  recordingId,
  open,
  onClose,
}: {
  recordingId: string;
  open: boolean;
  onClose: () => void;
  onOpenSettings?: () => void;
}) {
  const { data: settingsData, isPending: settingsPending, error: settingsError, refetch } = useSettings();
  const { provider: currentTransProvider, model: transcriptionModel, engineLabel, isCloud } = configuredTranscription(settingsData);
  const currentLanguage = (settingsData?.settings.find((s) => s.key === "whisper_language")?.value as string) || "";
  const [languageOverride, setLanguageOverride] = useState<string | null>(null);
  const [audioPreprocessing, setAudioPreprocessing] = useState(false);
  const preprocessingDescriptionId = useId();
  const language = languageOverride ?? currentLanguage;
  useEffect(() => { setLanguageOverride(null); setAudioPreprocessing(false); }, [open, recordingId]);

  const [quickSettingsOpen, setQuickSettingsOpen] = useState(false);
  const transcribeMutation = useTranscribeRecording();
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(open && !quickSettingsOpen, panelRef, onClose);

  if (!open) return null;

  const handleStartTranscribe = async () => {
    try {
      await transcribeMutation.mutateAsync({
        id: recordingId,
        provider: currentTransProvider,
        whisperModel: transcriptionModel,
        language,
        audioPreprocessing,
      });
      onClose();
    } catch {
      // Error handled by mutation
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Transcrever áudio"
      ref={panelRef}
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
    >
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-3xl border border-line bg-paper p-6 shadow-2xl animate-scale-in z-10">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-sm">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-base font-semibold text-ink">Transcrever áudio</h3>
              <p className="text-xs text-ink-soft">Escolha o idioma e inicie uma nova transcrição.</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Fechar transcrição"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-faint hover:bg-surface2 hover:text-ink transition-colors touch-tap"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Options / Central Engine Info */}
        <div className="mt-5 space-y-4">
          <div className="rounded-2xl border border-line bg-surface p-4 space-y-2.5 shadow-soft">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {isCloud ? (
                  <Cloud className="h-4 w-4 text-accent" />
                ) : (
                  <Cpu className="h-4 w-4 text-accent" />
                )}
                <span className="text-xs font-bold text-ink">
                  Motor de transcrição: {engineLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setQuickSettingsOpen(true)}
                className="text-xs font-semibold text-accent hover:underline inline-flex items-center gap-1 touch-tap"
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>Alterar configuração</span>
              </button>
            </div>
            <p className="text-[11.5px] text-ink-soft leading-relaxed">
              Motor configurado: {engineLabel}.
            </p>
          </div>
          <TranscriptionLanguageSelect value={language} onChange={setLanguageOverride} disabled={transcribeMutation.isPending || settingsPending} />
          <div>
            <AudioPreprocessingOption
              checked={audioPreprocessing}
              onChange={setAudioPreprocessing}
              disabled={transcribeMutation.isPending}
              descriptionId={preprocessingDescriptionId}
            />
            <div className="space-y-2 pl-[1.625rem] text-xs leading-relaxed text-ink-soft">
              <p id={preprocessingDescriptionId}>
                Pode ajudar a reconhecer vozes muito baixas ou com eco. O áudio original é preservado.
              </p>
              <div>
                <p className="font-medium text-ink">Menos erros por palavra nos testes</p>
                <ul className="mt-1 space-y-1">
                  {preprocessingResults.map(([scenario, reduction]) => (
                    <li key={scenario} className="flex justify-between gap-3">
                      <span>{scenario}</span>
                      <strong className="shrink-0 tabular-nums text-ink">{reduction}</strong>
                    </li>
                  ))}
                </ul>
              </div>
              <p>
                Cenários simulados com 10 falantes de português, em MP3, usando Whisper Base local. O ganho varia conforme a gravação e o modelo.
              </p>
            </div>
          </div>
          {(settingsError || transcribeMutation.error) && (
            <div role="alert" className="text-sm text-danger-fg">
              {transcribeMutation.error?.message || "Não foi possível carregar as configurações."}
              {settingsError && <Button variant="ghost" size="sm" onClick={() => void refetch()}>Tentar novamente</Button>}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="mt-6 flex items-center justify-end gap-2.5 pt-4 border-t border-line">
          <Button variant="surface" size="sm" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleStartTranscribe}
            loading={transcribeMutation.isPending}
            disabled={settingsPending || Boolean(settingsError)}
            className="shadow-soft"
          >
            <Sparkles className="h-3.5 w-3.5 mr-1" />
            Iniciar Nova Transcrição
          </Button>
        </div>
      </div>

      {/* Modal de Configuração Rápida In-Place */}
      <QuickTranscriptionSettingsModal
        open={quickSettingsOpen}
        onClose={() => setQuickSettingsOpen(false)}
        defaultTab="transcription"
      />
    </div>,
    document.body,
  );
}
