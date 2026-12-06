import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { TranscriptionLanguageSelect } from "./TranscriptionLanguageSelect";
import { AudioPreprocessingOption } from "./AudioPreprocessingOption";
import { useProcessRecording } from "@/hooks/queries";
import {
  AlertTriangle,
  Bell,
  FileText,
  Mic,
  Minimize2,
  Pause,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { useLiveRecording, useLiveVolume } from "@/context/LiveRecordingContext";
import { useUploadRecording, useUploadDocument, useCreateDocumentNote } from "@/hooks/queries";
import { SummaryStyleSelector } from "./SummaryStyleSelector";
import { EngineConfigurationDialog, ProcessingEngineFields, useProcessingEngines } from "./ProcessingEngineFields";
import { Button } from "./ui/button";
import { useToast } from "./ui/toast";
import { useConfirm } from "./ui/confirm-dialog";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { formatDuration } from "@/lib/format";
import { isNativeApp, nativeAudioRecorder } from "@/lib/platform";
import { getRecordingProfile, RECORDING_PROFILES } from "@/lib/recording-profiles";
import { cn } from "@/lib/utils";
import { createUploadSession, runUploadSession } from "@/lib/upload-session";
import { PermissionPrompt } from "./PermissionPrompt";
import { enqueueOfflineCapture } from "@/lib/offline-transcription";
import { getAdMobStatus } from "@/lib/admob";
import { useOfflineConnection } from "@/hooks/useOfflineConnection";
import { ApiError } from "@/lib/api";
import { SessionContextFields } from "./SessionContextFields";

export function LiveRecordingStudio({
  transcriptOnly = false,
  onCompleted,
  onQueued,
  onOpenSettings: _onOpenSettings,
}: {
  transcriptOnly?: boolean;
  onCompleted: (recordingId: string) => void;
  onQueued: () => void;
  onOpenSettings?: () => void;
}) {
  useUiLanguage();
  const queryClient = useQueryClient();
  const engines = useProcessingEngines();
  const { data: settingsData } = engines.settings;
  const offline = useOfflineConnection();
  const currentLanguage = (settingsData?.settings.find((s) => s.key === "whisper_language")?.value as string) || "";
  const processRecording = useProcessRecording();
  const volumeLevel = useLiveVolume();

  const {
    status,
    durationSeconds,
    attachedDocuments,
    sessionNotes,
    customTitle,
    selectedStyle,
    languageOverride,
    audioPreprocessing,
    transcriptionDetails,
    recordingProfile,
    isNativeRecorder,
    isStudioOpen,
    errorMessage,
    notificationPermission,
    enableNotifications,
    startRecording,
    setRecordingProfile,
    pauseRecording,
    resumeRecording,
    stopAndFinalize,
    draftBackupFailed,
    cancelRecording,
    acknowledgeRecording,
    addLiveNote,
    removeLiveNote,
    attachLiveDocument,
    removeLiveDocument,
    setCustomTitle,
    setSelectedStyle,
    setLanguageOverride,
    setAudioPreprocessing,
    setTranscriptionDetails,
    closeStudio,
    clearError,
  } = useLiveRecording();

  const generationProvider = transcriptOnly ? "none" : settingsData ? engines.generation?.id : undefined;

  useEffect(() => {
    if (!isStudioOpen || !isNativeApp()) return;
    let active = true;
    const refresh = () => {
      void nativeAudioRecorder.isBatteryUnrestricted().then((val) => {
        if (active) setBatteryUnrestricted(val);
      });
    };
    refresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isStudioOpen]);

  const [activeTab, setActiveTab] = useState<"notes" | "docs" | "style" | "motor">("notes");
  const wasStudioOpenRef = useRef(false);
  const autoSwitchedHydratedDocsRef = useRef(false);
  useEffect(() => {
    if (transcriptOnly) setActiveTab((tab) => (tab === "style" ? "notes" : tab));
  }, [transcriptOnly]);
  useEffect(() => {
    if (isStudioOpen && !wasStudioOpenRef.current) {
      if (attachedDocuments.length > 0 && sessionNotes.length === 0) {
        setActiveTab("docs");
      } else if (sessionNotes.length > 0 && attachedDocuments.length === 0) {
        setActiveTab("notes");
      }
    }
    wasStudioOpenRef.current = isStudioOpen;
  }, [isStudioOpen, attachedDocuments.length, sessionNotes.length]);
  useEffect(() => {
    if (
      !autoSwitchedHydratedDocsRef.current &&
      attachedDocuments.length > 0 &&
      sessionNotes.length === 0 &&
      activeTab === "notes"
    ) {
      autoSwitchedHydratedDocsRef.current = true;
      setActiveTab("docs");
    }
  }, [attachedDocuments.length, sessionNotes.length, activeTab]);
  const [noteInput, setNoteInput] = useState("");
  const [batteryUnrestricted, setBatteryUnrestricted] = useState<boolean | null>(null);
  const [enablingNotifications, setEnablingNotifications] = useState(false);
  const [permissionPrompt, setPermissionPrompt] = useState<"microphone" | "notifications" | null>(null);
  const [isFinishing, setIsFinishing] = useState(false);
  const [finishStep, setFinishStep] = useState<string>("");
  const [pendingSession, setPendingSession] = useState<Awaited<ReturnType<typeof stopAndFinalize>>>(null);
  const uploadSessionRef = useRef(createUploadSession());
  const attemptRef = useRef<(Parameters<typeof runUploadSession>[1] & { processImmediately: boolean }) | null>(null);
  const finishingRef = useRef(false);
  const [finishError, setFinishError] = useState<string | null>(null);

  const uploadRecording = useUploadRecording();
  const uploadDocument = useUploadDocument();
  const createNote = useCreateDocumentNote();
  const toast = useToast();
  const confirm = useConfirm();
  const reducedMotion = usePrefersReducedMotion();
  const studioRef = useRef<HTMLDivElement | null>(null);
  const close = () => { if (!finishingRef.current) closeStudio(); };
  useFocusTrap(isStudioOpen && !engines.configuration, studioRef, close);

  const discardRecording = () => {
    if (finishingRef.current) return;
    void (async () => {
      const ok = await confirm({
        title: tr("Descartar a gravação atual?"),
        description: tr("O áudio gravado será perdido e não pode ser recuperado."),
        tone: "danger",
        confirmLabel: tr("Descartar gravação"),
        requireText: "DESCARTAR",
      });
      if (ok) {
        setPendingSession(null);
        uploadSessionRef.current = createUploadSession();
        attemptRef.current = null;
        setFinishError(null);
        autoSwitchedHydratedDocsRef.current = false;
        engines.setAudio(undefined);
        engines.setGeneration(undefined);
        cancelRecording();
      }
    })();
  };

  if (!isStudioOpen) return null;

  const isIdle = status === "idle";
  const isStarting = status === "starting";
  const isRecording = status === "recording";
  const isPaused = status === "paused";
  const isReady = status === "ready";
  const isCompiling = status === "finishing";
  const activeProfileOption = getRecordingProfile(recordingProfile);

  const handleStart = async (permissionConfirmed = false) => {
    if (finishingRef.current || pendingSession) return;
    if (isNativeRecorder && !permissionConfirmed) {
      const needsPrompt = await nativeAudioRecorder.requiresMicrophonePermission().catch(() => false);
      if (!studioRef.current) return;
      if (needsPrompt) {
        setPermissionPrompt("microphone");
        return;
      }
    }
    setFinishError(null);
    try {
      await startRecording(undefined, undefined, isReady);
    } catch {
      // Error handled in context
    }
  };

  const allowRecordingNotifications = () => {
    setEnablingNotifications(true);
    void enableNotifications().catch(error => toast.error(tr("Não foi possível ativar as notificações"), {
      description: error?.message,
    })).finally(() => setEnablingNotifications(false));
  };

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteInput.trim()) return;
    addLiveNote(noteInput.trim());
    setNoteInput("");
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    for (let i = 0; i < files.length; i++) {
      attachLiveDocument(files[i]);
    }
    e.target.value = "";
  };

  const handleFinalize = async (processImmediately = true) => {
    if (finishingRef.current || (offline && attemptRef.current)) return;
    finishingRef.current = true;
    setIsFinishing(true);
    setFinishError(null);
    setFinishStep(tr("Compilando arquivo de áudio…"));

    try {
      const sessionData = pendingSession ?? await stopAndFinalize();
      if (!sessionData) {
        throw new Error(tr("Nenhum áudio foi capturado. Confira a permissão do microfone e inicie uma nova gravação."));
      }
      setPendingSession(sessionData);

      const notes = sessionData.notes.length ? [{
        key: "session-notes",
        docType: "text",
        filename: tr("Anotações da Sessão ao Vivo"),
        contentText: sessionData.notes.map((n) => `[${formatDuration(n.timestamp)}] ${n.text}`).join("\n\n"),
      }] : [];
      if (canQueueOffline) {
        await enqueueOfflineCapture({
          audio: sessionData.audioFile,
          continuationFiles: sessionData.continuationFiles,
          title: sessionData.title.trim() || tr("Gravação ao vivo"),
          files: sessionData.documents,
          notes,
          process: processImmediately,
          settings: {
            summary_style: sessionData.summaryStyle,
            transcription_provider: settingsData ? engines.transcription?.id : undefined,
            whisper_model: settingsData ? engines.transcription?.model : undefined,
            llm_provider: transcriptOnly ? "none" : settingsData ? generationProvider : undefined,
            language: sessionData.languageOverride ?? (settingsData ? currentLanguage : undefined),
            audio_preprocessing: String(sessionData.audioPreprocessing),
            project_id: sessionData.transcriptionDetails.project_id ?? undefined,
            transcription_context: sessionData.transcriptionDetails.transcription_context ?? undefined,
            transcription_terms: sessionData.transcriptionDetails.transcription_terms ?? undefined,
          },
        });
        await acknowledgeRecording();
        resetCompletedSession();
        onQueued();
        return;
      }
      attemptRef.current ??= {
        processImmediately,
        files: sessionData.documents,
        notes,
        uploadAudio: () => uploadRecording.mutateAsync({
          file: sessionData.audioFile,
          continuationFiles: sessionData.continuationFiles,
          title: sessionData.title.trim() || undefined,
          deferred: true,
          summaryStyle: sessionData.summaryStyle,
          transcriptionProvider: engines.transcription?.id,
          llmProvider: generationProvider,
          language: sessionData.languageOverride ?? currentLanguage,
          audioPreprocessing: sessionData.audioPreprocessing,
          sessionContext: sessionData.transcriptionDetails,
          whisperModel: engines.transcription?.model,
        }),
        uploadFile: (recordingId, file) => uploadDocument.mutateAsync({ recordingId, file }),
        uploadNote: (recordingId, note) => createNote.mutateAsync({ recordingId, ...note }),
        onStep: (step, label) => setFinishStep(
          step === "audio" ? tr("Enviando gravação…") : step === "process" ? tr("Iniciando transcrição…") : tr("Salvando {0}…", { 0: label }),
        ),
      };
      let waitingForAds = false;
      const recordingId = await runUploadSession(uploadSessionRef.current, {
        ...attemptRef.current,
        process: attemptRef.current.processImmediately ? async (id) => {
          const ads = getAdMobStatus();
          const sponsored = engines.transcription?.id === "hianoter" || generationProvider === "hianoter";
          if (ads.supported && sponsored && !ads.working) {
            waitingForAds = true;
            return;
          }
          try {
            await processRecording.mutateAsync({
              id, summaryStyle: sessionData.summaryStyle, language: sessionData.languageOverride ?? currentLanguage,
              transcriptionProvider: settingsData ? engines.transcription?.id : undefined,
              whisperModel: settingsData ? engines.transcription?.model : undefined,
              llmProvider: generationProvider,
              audioPreprocessing: sessionData.audioPreprocessing,
            });
          } catch (error) {
            if (!sponsored || !(error instanceof ApiError) || error.status !== 400 || !/anúncios/i.test(error.message)) throw error;
            waitingForAds = true;
          }
        } : undefined,
      });
      await acknowledgeRecording();
      await queryClient.invalidateQueries({ queryKey: ["recording", recordingId] });
      await queryClient.invalidateQueries({ queryKey: ["recording_documents", recordingId] });
      await queryClient.invalidateQueries({ queryKey: ["recordings"] });
      resetCompletedSession();
      onCompleted(recordingId);
      if (waitingForAds) toast.success(tr("Gravação salva. Processe quando o anúncio carregar ou escolha outro motor."));
    } catch (err: any) {
      setFinishError(err?.message || "Não foi possível concluir o envio. Tente novamente.");
      toast.error(tr("Falha ao finalizar gravação"), {
        description: err?.message || "Erro desconhecido",
      });
    } finally {
      finishingRef.current = false;
      setIsFinishing(false);
    }
  };

  const settingsFailure = engines.settings.error;
  const canQueueOffline = !attemptRef.current && (offline || settingsFailure instanceof TypeError ||
    (settingsFailure instanceof ApiError && settingsFailure.status >= 500));
  const resetCompletedSession = () => {
    setPendingSession(null);
    uploadSessionRef.current = createUploadSession();
    attemptRef.current = null;
    autoSwitchedHydratedDocsRef.current = false;
    setNoteInput("");
    engines.setAudio(undefined);
    engines.setGeneration(undefined);
    closeStudio();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="studio-title"
      className="liquid-fullscreen-dialog fixed inset-0 z-50 flex items-center justify-center bg-black/55"
    >
      <div
        ref={studioRef}
        className="liquid-sheet relative flex h-full w-full max-w-3xl flex-col overflow-hidden rounded-none border-0 border-line bg-paper sm:h-[min(90dvh,780px)] sm:rounded-3xl sm:border"
      >
        {/* Header */}
        <div className="liquid-dialog-header flex shrink-0 items-center justify-between border-b border-line">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <span
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white shadow-sm transition-colors",
                isIdle
                  ? "bg-accent"
                  : isStarting
                  ? "bg-accent animate-pulse"
                  : isRecording
                  ? "bg-red-500 animate-pulse"
                  : "bg-amber-500",
              )}
            >
              <Mic className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 id="studio-title" className="text-sm font-semibold leading-snug text-ink sm:text-base">
                {isIdle || isReady
                  ? tr(transcriptOnly ? "Só transcrever" : "Estúdio de Gravação ao Vivo")
                  : isCompiling
                  ? tr("Finalizando Gravação…")
                  : isStarting
                  ? tr("Inicializando Microfone…")
                  : isRecording
                  ? tr("Gravando Áudio ao Vivo")
                  : tr("Gravação Pausada")}
              </h2>
              {!isIdle && <span className="block text-xs text-ink-faint">
                {isReady
                  ? tr("Áudio finalizado · Escolha salvar ou transcrever")
                  : isCompiling
                  ? tr("Preparando o áudio capturado…")
                  : isStarting
                  ? tr("Conectando ao dispositivo de áudio…")
                  : isRecording
                  ? tr("Gravando · Você pode minimizar o estúdio")
                  : tr("Áudio pausado temporariamente")}
              </span>}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 ml-2">
            {!isIdle && !isStarting && (
              <button
                type="button"
                onClick={close}
                disabled={isFinishing}
                className="flex items-center gap-1 rounded-lg border border-line bg-surface min-h-11 px-2 sm:min-h-9 sm:px-2.5 text-xs font-medium text-ink-soft hover:bg-surface2 hover:text-ink touch-tap"
                aria-label={tr("Minimizar")}
                title={tr("Minimizar para barra flutuante (gravação continua)")}
              >
                <Minimize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{tr("Minimizar")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={isIdle ? close : discardRecording}
              disabled={isFinishing}
              className="flex items-center gap-1 rounded-lg border border-line bg-surface min-h-11 px-2 sm:min-h-9 sm:px-2.5 text-xs font-medium text-danger-fg hover:bg-danger-bg hover:border-danger-line touch-tap"
              title={isIdle ? tr("Fechar janela") : tr("Cancelar e descartar gravação")}
            >
              <X className="h-3.5 w-3.5" />
              <span>{isIdle ? tr("Fechar") : tr("Cancelar")}</span>
            </button>
          </div>
        </div>

        {/* Studio Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-3.5 sm:space-y-5 sm:p-5">
          {errorMessage && (
            <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-danger-line bg-danger-bg p-3.5 text-xs text-danger-fg">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="flex-1 leading-relaxed">{errorMessage}</span>
              <button onClick={clearError} aria-label={tr("Fechar aviso do microfone")} className="opacity-80 hover:opacity-100">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {finishError && <div role="alert" className="rounded-xl border border-danger-line bg-danger-bg p-3.5 text-xs text-danger-fg">
            {finishError}
          </div>}
          {draftBackupFailed && (
            <p role="alert" className="rounded-xl border border-warn-line bg-warn-bg p-3.5 text-xs text-warn-fg">
              {tr("Não foi possível salvar a cópia local dos anexos e das anotações. Mantenha o aplicativo aberto e salve a gravação ao finalizar.")}
            </p>
          )}

          {/* Setup Card: Ready to Start */}
          {(pendingSession || isFinishing || isReady || isCompiling) && (() => {
            const readyDocsCount = pendingSession ? pendingSession.documents.length : attachedDocuments.length;
            const readyNotesCount = pendingSession ? pendingSession.notes.length : sessionNotes.length;
            return (
            <section className="rounded-2xl border border-line bg-surface p-5 space-y-3" role="status">
              <h3 className="font-semibold text-ink">{tr("Áudio gravado")}</h3>
              <p className="text-sm text-ink-soft">{isFinishing || isCompiling ? finishStep || "Finalizando a captura de áudio…" : pendingSession ? tr("O áudio e os materiais continuam disponíveis nesta sessão. Tentar novamente retoma a etapa que falhou.") : tr("Gravação de {0} pronta para salvar. O microfone foi desligado.", { 0: formatDuration(durationSeconds) })}</p>
              {(Boolean(pendingSession) || readyDocsCount > 0 || readyNotesCount > 0) && (
                <p className="text-xs font-medium text-accent-ink">
                  {readyDocsCount}{" "}{tr("documento(s) ·")}{" "}{readyNotesCount}{" "}{tr("anotação(ões)")}
                </p>
              )}
              {!isFinishing && !isCompiling && <ProcessingEngineFields engines={engines} transcriptOnly={transcriptOnly} />}
              {!isFinishing && !isCompiling && <SessionContextFields value={transcriptionDetails} onChange={setTranscriptionDetails} disabled={Boolean(attemptRef.current)} />}
              {!isFinishing && !isCompiling && (pendingSession && !canQueueOffline ? <Button disabled={offline} onClick={() => void handleFinalize(true)}>{tr("Tentar enviar novamente")}</Button> : <div className="flex flex-wrap gap-3">
                {isReady && !pendingSession && <Button onClick={() => void handleStart()}>{tr("Retomar gravação")}</Button>}
                <Button onClick={() => void handleFinalize(true)}>{tr(canQueueOffline ? "Adicionar à fila offline" : transcriptOnly ? "Salvar e transcrever" : "Salvar e Processar")}</Button>
                <Button variant="surface" onClick={() => void handleFinalize(false)}>{tr("Salvar como Rascunho")}</Button>
              </div>)}
            </section>
            );
          })()}
          {isIdle && !pendingSession && !isFinishing && (
            <div className="space-y-3">
              <section className="flex flex-wrap items-center gap-3 rounded-xl border border-accent-line bg-accent-soft p-3.5 sm:p-4">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-white">
                  <Mic className="size-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold text-ink">{tr("Pronto para gravar")}</h3>
                  <p className="text-xs text-ink-soft">{tr("Faça anotações e anexe arquivos durante a gravação.")}</p>
                </div>
                <Button size="lg" onClick={() => void handleStart()} className="w-full sm:w-auto">
                  <Play className="size-4 fill-current" />
                  {tr("Iniciar Gravação Agora")}
                </Button>
              </section>

              <section className="rounded-xl border border-line bg-surface p-3 space-y-3">
                <ProcessingEngineFields engines={engines} transcriptOnly={transcriptOnly} />
                <TranscriptionLanguageSelect value={languageOverride ?? currentLanguage} onChange={setLanguageOverride} />
                <SessionContextFields value={transcriptionDetails} onChange={setTranscriptionDetails} />
              </section>

              <section aria-label={tr("Perfil de captação")} className="rounded-xl border border-line bg-surface p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">{tr("Perfil de captação")}</span>
                  <span className="rounded-md border border-line bg-surface2 px-2 py-0.5 text-[11px] font-medium text-ink-soft">
                    {isNativeRecorder ? tr("Gravador nativo Android") : tr("Microfone do navegador")}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap" role="group" aria-label={tr("Perfil de captação")}>
                  {RECORDING_PROFILES.map((option) => {
                    const selected = option.id === recordingProfile;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setRecordingProfile(option.id)}
                        className={cn(
                          "min-h-11 sm:min-h-9 rounded-lg border px-2.5 py-1.5 text-left sm:text-center text-xs font-medium transition-colors touch-tap",
                          selected
                            ? "border-accent bg-accent text-white shadow-sm"
                            : "border-line bg-paper text-ink-soft hover:bg-surface2 hover:text-ink",
                        )}
                      >
                        {tr(option.shortLabel)}
                      </button>
                    );
                  })}
                </div>
                <div className="space-y-0.5 text-xs">
                  <p className="text-ink-soft leading-relaxed">{tr(activeProfileOption.description)}</p>
                  <p className="text-[11px] text-ink-faint">{tr(activeProfileOption.detail)}</p>
                </div>
              </section>
            </div>
          )}

          {/* Active Recording or Paused State */}
          {(isStarting || isRecording || isPaused) && !isFinishing && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-line bg-surface p-4 text-center sm:p-6">
              <div className="flex items-center gap-2">
                <span className="relative flex h-3.5 w-3.5">
                  {(isRecording || isStarting) && (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
                  )}
                  <span
                    className={cn(
                      "relative inline-flex h-3.5 w-3.5 rounded-full",
                      isStarting
                        ? "bg-accent animate-pulse"
                        : isRecording
                        ? "bg-red-500"
                        : "bg-amber-500",
                    )}
                  />
                </span>
                <span className="font-mono text-3xl font-bold tracking-tight tabular-nums text-ink">
                  {isStarting ? "00:00" : formatDuration(durationSeconds)}
                </span>
              </div>

              <p className="mt-1.5 text-[11px] font-medium text-ink-soft">
                {tr("Perfil:")}{" "}{tr(activeProfileOption.label)}
                {isNativeRecorder ? ` · ${tr("Gravador nativo")}` : ""}
              </p>

              {isStarting && (
                <div className="space-y-1.5 mt-2">
                  <p className="text-xs font-medium text-accent-ink animate-pulse">
                    {tr("Solicitando autorização e conectando microfone…")}
                  </p>
                  <div className="max-w-sm mx-auto rounded-xl border border-accent/30 bg-accent-soft/40 p-2.5 text-center text-[11px] text-ink-soft">
                    <p className="font-semibold text-accent-ink">{tr("Permissão do microfone")}</p>
                    <p className="mt-0.5">{tr("Clique em Permitir no aviso do navegador. Se não aparecer, confira a permissão do microfone nas configurações deste site.")}</p>
                    <p className="mt-1">{tr("Você pode cancelar e tentar novamente sem recarregar a página.")}</p>
                  </div>
                </div>
              )}

              {/* Dynamic Waveform Visualizer */}
              <div className="mt-5 flex items-center justify-center gap-1.5 h-14 w-full max-w-md">
                {Array.from({ length: 24 }).map((_, i) => {
                  const waveFactor = Math.sin((i / 24) * Math.PI) * 1.5;
                  const heightPct = reducedMotion
                    ? 24 + (i % 4) * 10
                    : isStarting
                    ? 20 + Math.sin(i + Date.now() / 200) * 15
                    : isRecording
                    ? Math.min(100, Math.max(10, Math.round(volumeLevel * waveFactor + (i % 3) * 8)))
                    : 12;
                  return (
                    <div
                      key={i}
                      className={cn(
                        "w-1.5 rounded-full transition-all duration-75",
                        isStarting ? "bg-accent/60" : isRecording ? "bg-red-500" : "bg-ink-faint",
                      )}
                      style={{ height: `${heightPct}%` }}
                    />
                  );
                })}
              </div>

              {/* Controls */}
              <div className="mt-5 flex w-full flex-wrap items-center justify-center gap-2.5">
                {isStarting ? (
                  <Button
                    variant="surface"
                    size="md"
                    onClick={cancelRecording}
                    className="min-h-11 rounded-xl sm:min-h-10"
                  >
                    <X className="h-4 w-4 mr-1 text-danger-fg" />
                    {tr("Cancelar")}
                  </Button>
                ) : isRecording ? (
                  <Button
                    variant="surface"
                    size="md"
                    onClick={pauseRecording}
                    disabled={isFinishing}
                    className="min-h-11 flex-1 rounded-xl sm:min-h-10 sm:flex-initial"
                  >
                    <Pause className="h-4 w-4 mr-1 text-amber-600 dark:text-amber-400" />
                    {tr("Pausar Gravação")}
                  </Button>
                ) : isPaused ? (
                  <Button
                    variant="surface"
                    size="md"
                    onClick={resumeRecording}
                    disabled={isFinishing}
                    className="min-h-11 flex-1 rounded-xl sm:min-h-10 sm:flex-initial"
                  >
                    <Play className="h-4 w-4 mr-1 text-emerald-600 dark:text-emerald-400 fill-current" />
                    {tr("Retomar Gravação")}
                  </Button>
                ) : null}

                {!isStarting && (
                  <>
                    <Button
                      variant="primary"
                      size="md"
                      onClick={() => handleFinalize(true)}
                      disabled={isFinishing}
                      className="min-h-11 flex-1 rounded-xl shadow-soft sm:min-h-10 sm:flex-initial"
                    >
                      <Square className="h-4 w-4 mr-1 fill-current" />
                      {tr(canQueueOffline ? "Adicionar à fila offline" : transcriptOnly ? "Salvar e transcrever" : "Finalizar e Processar")}
                    </Button>

                    <Button
                      variant="surface"
                      size="md"
                      onClick={() => handleFinalize(false)}
                      disabled={isFinishing}
                      className="min-h-11 w-full rounded-xl text-xs sm:min-h-10 sm:w-auto"
                      title={tr("Salva o áudio como rascunho para processar depois")}
                    >
                      {tr("Salvar como Rascunho")}
                    </Button>
                  </>
                )}
              </div>

              {isFinishing && (
                <p className="mt-3 text-xs font-medium text-accent-ink animate-pulse">
                  {finishStep}
                </p>
              )}
            </div>
          )}

          {/* Title Input Field */}
          <div className="space-y-1.5">
            <label htmlFor="studio-recording-title" className="block text-sm font-semibold text-ink">{tr("Título da gravação")}</label>
            <input
              type="text"
              id="studio-recording-title"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder={tr("Ex.: Reunião semanal, entrevista ou palestra")}
              className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-base text-ink sm:text-sm placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-accent"
              disabled={isFinishing || Boolean(pendingSession)}
            />
          </div>

          {isNativeApp() ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-2 text-xs">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold text-ink">
                    {tr("Dica para gravações longas no celular")}
                  </p>
                  <p className="leading-relaxed text-ink-soft">
                    {batteryUnrestricted
                      ? tr("A bateria do HiAnoter já está sem restrições. Mesmo assim, em gravações muito longas, confira a notificação de vez em quando ou use o gravador nativo do celular e importe o arquivo depois.")
                      : tr("Alguns aparelhos encerram apps em segundo plano por economia de bateria. Em sessões longas, deixe a bateria do HiAnoter em \"Sem restrições\", abra a tela de vez em quando para conferir se continua gravando ou grave pelo gravador do próprio celular e importe o áudio depois.")}
                  </p>
                </div>
              </div>
              {!batteryUnrestricted && isNativeRecorder && (
                <div className="pl-6">
                  <Button
                    type="button"
                    variant="surface"
                    size="sm"
                    className="min-h-10 text-xs"
                    onClick={() => void nativeAudioRecorder.openAppBatterySettings()}
                  >
                    {tr("Abrir configurações de bateria")}
                  </Button>
                </div>
              )}
            </div>
          ) : <div className="liquid-surface space-y-2 rounded-2xl border border-line bg-surface p-3 text-xs text-ink-soft sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-ink">{tr("Notificações de gravação")}</span>
              <Button variant="surface" size="sm" className="min-h-11 sm:min-h-0" disabled={enablingNotifications || notificationPermission === "unsupported" || notificationPermission === "denied"} onClick={() => {
                if (notificationPermission === "default") setPermissionPrompt("notifications");
                else allowRecordingNotifications();
              }}>
                <Bell className="mr-1.5 h-4 w-4" />
                {enablingNotifications ? tr("Aguardando permissão…") : notificationPermission === "granted" ? tr("Atualizar notificações") : notificationPermission === "denied" ? tr("Notificações bloqueadas") : notificationPermission === "unsupported" ? tr("Indisponíveis neste navegador") : tr("Ativar notificações")}
              </Button>
            </div>
            <p>{notificationPermission === "denied" ? tr("Permita notificações nas configurações do site para ativar os controles.") : tr("Nos navegadores compatíveis, pause, retome ou finalize pela notificação.")}</p>
          </div>}

          <AudioPreprocessingOption checked={audioPreprocessing} onChange={setAudioPreprocessing} disabled={isFinishing || Boolean(pendingSession)} />
          <SessionContextFields value={transcriptionDetails} onChange={setTranscriptionDetails} disabled={isFinishing || Boolean(pendingSession)} />

          {/* Multimodal Context Tabs During Recording */}
          <div className="min-w-0 space-y-3">
            <div className="border-b border-line pb-2">
              <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
                <button
                  type="button"
                  disabled={isFinishing}
                  onClick={() => setActiveTab("notes")}
                  className={cn(
                    "min-h-11 sm:min-h-10 min-w-0 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors sm:px-3",
                    activeTab === "notes"
                      ? "bg-accent text-white"
                      : "bg-surface text-ink-soft hover:text-ink",
                  )}
                >
                  {tr("Anotações (")}{sessionNotes.length})
                </button>
                <button
                  type="button"
                  disabled={isFinishing}
                  onClick={() => setActiveTab("docs")}
                  className={cn(
                    "min-h-11 sm:min-h-10 min-w-0 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors sm:px-3",
                    activeTab === "docs"
                      ? "bg-accent text-white"
                      : "bg-surface text-ink-soft hover:text-ink",
                  )}
                >
                  {tr("Documentos (")}{attachedDocuments.length})
                </button>
                {!isIdle && !pendingSession && !isReady && <button
                  type="button"
                  disabled={isFinishing}
                  onClick={() => setActiveTab("motor")}
                  className={cn(
                    "min-h-11 sm:min-h-10 min-w-0 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors sm:px-3 flex items-center gap-1.5",
                    activeTab === "motor"
                      ? "bg-accent text-white"
                      : "bg-surface text-ink-soft hover:text-ink",
                  )}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {tr("Motores")}
                </button>}
                {!transcriptOnly && <button
                  type="button"
                  disabled={isFinishing}
                  onClick={() => setActiveTab("style")}
                  className={cn(
                    "min-h-11 sm:min-h-10 min-w-0 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors sm:px-3",
                    activeTab === "style"
                      ? "bg-accent text-white"
                      : "bg-surface text-ink-soft hover:text-ink",
                  )}
                >
                  {tr("Estilo do Resumo")}
                </button>}
              </div>
            </div>

            <fieldset disabled={isFinishing || Boolean(pendingSession)} className="min-w-0 space-y-3">
            {/* TAB 1: NOTES */}
            {activeTab === "notes" && (
              <div className="space-y-3 animate-fade-in">
                <form onSubmit={handleAddNote} className="flex flex-col sm:flex-row gap-2">
                  <div className="flex items-center gap-2 flex-1">
                    <span className="flex items-center rounded-lg bg-surface2 px-2.5 py-2 font-mono text-xs text-ink-faint shrink-0">
                      [{formatDuration(durationSeconds)}]
                    </span>
                    <input
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      aria-label={tr("Anotação com marcador de tempo")}
                      placeholder={tr("Pontos importantes ou decisões…")}
                      className="flex-1 min-w-0 min-h-11 sm:min-h-9 rounded-xl border border-line bg-surface px-3 py-2 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-accent"
                    />
                  </div>
                  <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-9 w-full sm:w-auto shrink-0 justify-center">
                    <Plus className="h-3.5 w-3.5" />
                    {tr("Anotar")}
                  </Button>
                </form>

                {sessionNotes.length === 0 ? (
                  <p className="text-xs text-ink-faint italic py-2">
                    {tr("Nenhuma anotação registrada ainda. Digite acima para criar marcadores de tempo durante a fala.")}
                  </p>
                ) : (
                  <div className="max-h-48 space-y-1.5 overflow-y-auto">
                    {sessionNotes.map((note) => (
                      <div
                        key={note.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-2.5 text-xs"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <span className="shrink-0 rounded bg-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-ink">
                            {formatDuration(note.timestamp)}
                          </span>
                          <span className="text-ink leading-relaxed break-words">{note.text}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeLiveNote(note.id)}
                          className="text-ink-faint hover:text-danger-fg p-1 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: DOCUMENTS */}
            {activeTab === "docs" && (
              <div className="space-y-3 animate-fade-in">
                <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-line bg-surface2/40 p-4 text-center cursor-pointer hover:border-accent/60">
                  <UploadCloud className="h-5 w-5 text-ink-faint" />
                  <span className="text-xs font-semibold text-accent-ink">
                    {tr("Clique para anexar PDFs, imagens ou slides")}
                  </span>
                  <input
                    type="file"
                    multiple
                    className="sr-only"
                    onChange={handleFileUpload}
                    accept="*/*"
                  />
                </label>

                {attachedDocuments.length > 0 && (
                  <div className="max-h-40 space-y-1.5 overflow-y-auto">
                    {attachedDocuments.map((doc) => (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between rounded-xl border border-line bg-surface p-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2 [overflow-wrap:anywhere]">
                          <FileText className="h-3.5 w-3.5 text-accent-ink shrink-0" />
                          <span className="[overflow-wrap:anywhere] font-medium text-ink">{doc.name}</span>
                          <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-faint">
                            {doc.type}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeLiveDocument(doc.id)}
                          className="text-ink-faint hover:text-danger-fg p-1 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === "motor" && !isIdle && !pendingSession && !isReady && (
              <section className="rounded-xl border border-line bg-surface p-3 space-y-3">
                <ProcessingEngineFields engines={engines} transcriptOnly={transcriptOnly} disabled={isFinishing} />
                <TranscriptionLanguageSelect value={languageOverride ?? currentLanguage} onChange={setLanguageOverride} disabled={isFinishing} />
              </section>
            )}

          {/* TAB 4: SUMMARY STYLE */}
          {!transcriptOnly && activeTab === "style" && (
            <div className="animate-fade-in pt-1">
              <SummaryStyleSelector value={selectedStyle} onChange={setSelectedStyle} />
            </div>
          )}
            </fieldset>
          </div>
      </div>

      {!isIdle && (
        <div className="app-modal-footer flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-3.5 pt-2.5 text-xs text-ink-soft sm:px-5">
          <span>{isReady ? tr("Áudio preservado até salvar ou descartar.") : isNativeApp() ? tr("Você pode minimizar o estúdio.") : tr("Mantenha a aba aberta durante a gravação.")}</span>
        </div>
      )}

      <EngineConfigurationDialog engines={engines} />
      {permissionPrompt === "microphone" && (
        <PermissionPrompt icon={<Mic className="size-6" />} title={tr("Acesso ao microfone")}
          description={tr("O microfone é usado para gravar o áudio desta sessão. A gravação começa após sua autorização.")}
          confirmLabel={tr("Permitir microfone")}
          onClose={() => setPermissionPrompt(null)}
          onConfirm={() => { setPermissionPrompt(null); void handleStart(true); }} />
      )}
      {permissionPrompt === "notifications" && (
        <PermissionPrompt icon={<Bell className="size-6" />} title={tr("Ativar notificações")}
          description={tr("Nos navegadores compatíveis, pause, retome ou finalize pela notificação.")}
          confirmLabel={tr("Permitir notificações")}
          onClose={() => setPermissionPrompt(null)}
          onConfirm={() => { setPermissionPrompt(null); allowRecordingNotifications(); }} />
      )}
    </div>
  </div>
);
}
