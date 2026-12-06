import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  FileAudio,
  FileText,
  Link2,
  Paperclip,
  Plus,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { useUploadRecording, useUploadDocument, useCreateDocumentNote, useProcessRecording } from "@/hooks/queries";
import { useQueryClient } from "@tanstack/react-query";
import { CameraCaptureModal } from "./CameraCaptureModal";
import { EngineConfigurationDialog, ProcessingEngineFields, useProcessingEngines } from "./ProcessingEngineFields";
import { Button } from "./ui/button";
import { Progress } from "./ui/progress";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { TranscriptionLanguageSelect } from "./TranscriptionLanguageSelect";
import { AudioPreprocessingOption } from "./AudioPreprocessingOption";
import { createUploadSession, runUploadSession } from "@/lib/upload-session";
import { enqueueOfflineCapture } from "@/lib/offline-transcription";
import { useOfflineConnection } from "@/hooks/useOfflineConnection";
import { ApiError } from "@/lib/api";
import { SessionContextFields } from "./SessionContextFields";
import type { SessionContext } from "@/types";

export interface AttachedNoteItem {
  id: string;
  title: string;
  content: string;
  type: "text" | "url";
}

export function UploadFlowModal({
  file,
  transcriptOnly = false,
  onClose,
  onComplete,
  onQueued,
  onOpenSettings: _onOpenSettings,
}: {
  file: File;
  transcriptOnly?: boolean;
  onClose: () => void;
  onComplete: (recordingId: string) => void;
  onQueued: () => void;
  onOpenSettings?: () => void;
}) {
  useUiLanguage();
  const engines = useProcessingEngines();
  const { data: settingsData, isPending: settingsPending, error: settingsError } = engines.settings;
  const offline = useOfflineConnection();
  const attemptedOnline = useRef(false);
  const queueCapture = !attemptedOnline.current && (offline || (settingsError instanceof TypeError) ||
    (settingsError instanceof ApiError && settingsError.status >= 500));
  const defaultTitle = file.name
    .replace(/\.[^/.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim();

  // Obtém configurações padrão centralizadas
  const currentLanguage = (settingsData?.settings.find((s) => s.key === "whisper_language")?.value as string) || "";
  const [languageOverride, setLanguageOverride] = useState<string | null>(null);
  const [audioPreprocessing, setAudioPreprocessing] = useState(false);
  const [sessionContext, setSessionContext] = useState<SessionContext>({});

  const [title, setTitle] = useState(defaultTitle);
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [attachedNotes, setAttachedNotes] = useState<AttachedNoteItem[]>([]);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const queryClient = useQueryClient();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const titleHintId = useId();

  // Note/Link input form state
  const [showAddMode, setShowAddMode] = useState<null | "text" | "url">(null);
  const [inputTitle, setInputTitle] = useState("");
  const [inputContent, setInputContent] = useState("");


  const [uploadProgress, setUploadProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadStepText, setUploadStepText] = useState(tr("Enviando gravação…"));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const sessionRef = useRef(createUploadSession());
  const attemptRef = useRef<Parameters<typeof runUploadSession>[1] | null>(null);
  const hasSavedRecording = Boolean(sessionRef.current.recordingId);
  const close = () => { if (!isUploading && !sessionRef.current.running) onClose(); };
  useFocusTrap(!engines.configuration && !cameraModalOpen, panelRef, close);

  const uploadRecording = useUploadRecording();
  const processRecording = useProcessRecording();
  const uploadDocument = useUploadDocument();
  const createNote = useCreateDocumentNote();

  const handleAddFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (sessionRef.current.running || sessionRef.current.recordingId) return;
    const files = e.target.files;
    if (!files) return;
    const newFiles: File[] = [];
    for (let i = 0; i < files.length; i++) {
      newFiles.push(files[i]);
    }
    setAttachedFiles((prev) => [...prev, ...newFiles]);
    e.target.value = "";
  };

  const handleFilesBatch = (files: FileList | File[]) => {
    if (sessionRef.current.running || sessionRef.current.recordingId) return;
    const newFiles: File[] = [];
    for (let i = 0; i < files.length; i++) {
      newFiles.push(files[i]);
    }
    setAttachedFiles((prev) => [...prev, ...newFiles]);
  };

  // Clipboard Paste support for screenshots and copied files
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      const filesToUpload: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f) filesToUpload.push(f);
        }
      }
      if (filesToUpload.length > 0) {
        e.preventDefault();
        handleFilesBatch(filesToUpload);
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, []);

  const handleCameraCapture = (capturedFile: File) => {
    if (sessionRef.current.running || sessionRef.current.recordingId) return;
    setAttachedFiles((prev) => [...prev, capturedFile]);
  };

  const handleRemoveFile = (index: number) => {
    setAttachedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleAddNoteOrLink = () => {
    if (!inputContent.trim()) return;
    const isUrl = showAddMode === "url";
    setAttachedNotes((prev) => [
      ...prev,
      {
        id: Math.random().toString(36).substring(2, 9),
        title: inputTitle.trim() || (isUrl ? inputContent.trim() : tr("Nota {0}", { 0: prev.length + 1 })),
        content: inputContent.trim(),
        type: isUrl ? "url" : "text",
      },
    ]);
    setInputTitle("");
    setInputContent("");
  };

  const handleRemoveNote = (id: string) => {
    setAttachedNotes((prev) => prev.filter((n) => n.id !== id));
  };

  const [uploadStats, setUploadStats] = useState<{ loaded: number; total: number } | null>(null);

  const handleStartUpload = async () => {
    if (isUploading || sessionRef.current.running ||
      (!queueCapture && (!settingsData || settingsError || offline))) return;
    setIsUploading(true);
    setErrorMsg(null);
    setUploadProgress(0);
    setUploadStats({ loaded: 0, total: file.size });
    setUploadStepText(tr("Enviando áudio principal (0 MB / {0})…", { 0: formatBytes(file.size) }));

    // Coleta todas as notas + qualquer texto preenchido no input atual
    const allNotes = [...attachedNotes];
    if (inputContent.trim()) {
      const isUrl = showAddMode === "url";
      allNotes.push({
        id: "final-uncommitted",
        title: inputTitle.trim() || (isUrl ? inputContent.trim() : tr("Nota {0}", { 0: allNotes.length + 1 })),
        content: inputContent.trim(),
        type: isUrl ? "url" : "text",
      });
    }

    try {
      const notes = allNotes.map((note) => ({
        key: note.id,
        filename: note.title,
        docType: note.type === "url" ? (/youtu\.?be/i.test(note.content) ? "youtube" : "url") : "text",
        contentText: note.content,
      }));
      if (queueCapture) {
        await enqueueOfflineCapture({
          audio: file, title: title.trim() || defaultTitle || file.name, files: attachedFiles, notes,
          settings: {
            transcription_provider: settingsData ? engines.transcription?.id : undefined,
            whisper_model: settingsData ? engines.transcription?.model : undefined,
            llm_provider: transcriptOnly ? "none" : settingsData ? engines.generation?.id : undefined,
            language: languageOverride ?? (settingsData ? currentLanguage : undefined),
            audio_preprocessing: String(audioPreprocessing),
            project_id: sessionContext.project_id ?? undefined,
            transcription_context: sessionContext.transcription_context ?? undefined,
            transcription_terms: sessionContext.transcription_terms ?? undefined,
          },
        });
        onQueued();
        return;
      }
      attemptedOnline.current = true;
      attemptRef.current ??= {
        files: [...attachedFiles],
        notes,
        uploadAudio: () => uploadRecording.mutateAsync({
          file,
          title: title.trim() || undefined,
          deferred: true,
          transcriptionProvider: engines.transcription?.id,
          llmProvider: transcriptOnly ? "none" : engines.generation?.id,
          language: languageOverride ?? currentLanguage,
          audioPreprocessing,
          sessionContext,
          whisperModel: engines.transcription?.model,
          onProgress: (pct, loaded, total) => {
            setUploadStats({ loaded, total });
            const mappedPct = Math.min(85, Math.max(1, Math.round(pct * 0.85)));
            setUploadProgress(mappedPct);
            if (pct >= 100) {
              setUploadStepText(tr("Áudio enviado! Servidor preparando processamento…"));
            } else {
              setUploadStepText(tr("Enviando áudio principal ({0} de {1})…", { 0: formatBytes(loaded), 1: formatBytes(total) }));
            }
          },
        }),
        uploadFile: (recordingId, attachedFile) => uploadDocument.mutateAsync({ recordingId, file: attachedFile }),
        uploadNote: (recordingId, note) => createNote.mutateAsync({ recordingId, ...note }),
        onStep: (step, label) => {
          if (step === "file" || step === "note") {
            setUploadProgress(step === "file" ? 90 : 96);
            setUploadStepText(`${step === "file" ? tr("Anexando") : tr("Salvando")} ${label}…`);
          } else if (step === "process") {
            setUploadProgress(100);
            setUploadStepText(tr("Iniciando processamento com os materiais anexados…"));
          }
        },
      };
      const recordingId = await runUploadSession(sessionRef.current, {
        ...attemptRef.current,
        process: (id) => processRecording.mutateAsync({
          id, language: languageOverride ?? currentLanguage,
          transcriptionProvider: engines.transcription?.id,
          whisperModel: engines.transcription?.model,
          llmProvider: transcriptOnly ? "none" : engines.generation?.id,
          audioPreprocessing,
        }),
      });
      setUploadStepText(tr("Pronto! Abrindo transcrição…"));
      // Garante que Detalhe/Documentos abram com dados frescos (sem F5).
      await queryClient.invalidateQueries({ queryKey: ["recording", recordingId] });
      await queryClient.invalidateQueries({ queryKey: ["recording_documents", recordingId] });
      await queryClient.invalidateQueries({ queryKey: ["recordings"] });
      onComplete(recordingId);
    } catch (err: any) {
      setIsUploading(false);
      if (!sessionRef.current.recordingId) attemptRef.current = null;
      setErrorMsg(err.message || "Falha ao enviar e processar o áudio.");
    }
  };

  const totalAttachments = attachedFiles.length + attachedNotes.length;

  const titleField = (
    <div className="space-y-1.5">
      <label htmlFor={titleId} className="flex flex-wrap items-center justify-between gap-1 text-xs font-semibold text-ink">
        <span>{tr("Título / Nome da Transcrição:")}</span>
        {!transcriptOnly && (
          <span id={titleHintId} className="text-[11px] font-normal text-ink-faint">
            {tr("Ajuda a IA a compreender o contexto")}
          </span>
        )}
      </label>
      <input
        id={titleId}
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        aria-describedby={!transcriptOnly ? titleHintId : undefined}
        placeholder={tr("Ex.: Reunião de produto, entrevista ou palestra")}
        className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 py-2 text-xs sm:text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-accent"
        disabled={isUploading}
      />
    </div>
  );

  const fileCard = (
    <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
        <FileAudio className="h-4 w-4" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="[overflow-wrap:anywhere] text-xs font-semibold text-ink">{file.name}</p>
        <p className="font-mono text-[10px] text-ink-faint">{formatBytes(file.size)}</p>
      </div>
    </div>
  );

  const engineFieldsSection = (
    <section className="rounded-xl border border-line bg-surface p-3 space-y-3">
      <ProcessingEngineFields engines={engines} transcriptOnly={transcriptOnly} />
      <TranscriptionLanguageSelect value={languageOverride ?? currentLanguage} onChange={setLanguageOverride} disabled={isUploading} />
      <AudioPreprocessingOption checked={audioPreprocessing} onChange={setAudioPreprocessing} disabled={isUploading} />
      <SessionContextFields value={sessionContext} onChange={setSessionContext} disabled={isUploading || hasSavedRecording} />
    </section>
  );

  const supportingDocumentsCard = (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (hasSavedRecording) return;
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          handleFilesBatch(e.dataTransfer.files);
        }
      }}
      className={cn(
        "relative rounded-2xl border p-3.5 space-y-3 transition-all",
        isDragging ? "border-accent bg-accent/5 ring-2 ring-accent/30" : "border-line bg-surface",
      )}
    >
      {isDragging && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center rounded-2xl bg-paper/95 border-2 border-dashed border-accent p-4 text-center">
          <UploadCloud className="h-6 w-6 text-accent-ink animate-pulse-soft motion-reduce:animate-none mb-1" />
          <p className="text-xs font-bold text-ink">{tr("Solte os documentos aqui para anexar")}</p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <Paperclip className="h-3.5 w-3.5 text-accent-ink" />
          <span>{tr("Documentos de Apoio & Contexto")}</span>
          {totalAttachments > 0 && (
            <span className="rounded-full bg-accent text-white px-2 py-0.5 font-mono text-[10px] font-bold">
              {totalAttachments}
            </span>
          )}
          <span className="text-[10px] font-normal text-ink-faint">{tr("(Opcional)")}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setCameraModalOpen(true)}
            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line bg-surface2 px-2 py-1 text-[11px] font-medium text-ink-soft hover:bg-surface2/80 touch-tap"
            title={tr("Tirar foto da lousa ou slide com a câmera")}
          >
            <Camera className="h-3 w-3 text-accent-ink" />
            <span>{tr("Foto")}</span>
          </button>
          <label className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface2 px-2 py-1 text-[11px] font-medium text-ink-soft hover:bg-surface2/80 touch-tap">
            <UploadCloud className="h-3 w-3 text-accent-ink" />
            <span>{tr("Anexar")}</span>
            <input
              type="file"
              multiple
              className="sr-only"
              onChange={handleAddFiles}
              accept="*/*"
            />
          </label>
          <button
            type="button"
            onClick={() => setShowAddMode((m) => (m === "url" ? null : "url"))}
            className={cn(
              "inline-flex min-h-9 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors touch-tap",
              showAddMode === "url"
                ? "bg-sky-600 text-white border-sky-600"
                : "border-line bg-surface2 text-ink-soft hover:bg-surface2/80",
            )}
            title={tr("Adicionar Link ou Vídeo do YouTube")}
          >
            <Link2 className="h-3 w-3" />
            <span>{tr("+ Link")}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAddMode((m) => (m === "text" ? null : "text"))}
            className={cn(
              "inline-flex min-h-9 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors touch-tap",
              showAddMode === "text"
                ? "bg-accent text-white border-accent"
                : "border-line bg-surface2 text-ink-soft hover:bg-surface2/80",
            )}
            title={tr("Adicionar Nota de Texto ou Observação")}
          >
            <Plus className="h-3 w-3" />
            <span>{tr("+ Nota")}</span>
          </button>
        </div>
      </div>

      {!transcriptOnly && (
        <p className="text-[11px] text-ink-faint leading-relaxed">
          {tr("A IA usará a")}{" "}<strong>{tr("transcrição da fala como foco principal")}</strong>{" "}{tr("e os anexos (arquivos, múltiplos links e notas) como contexto e material de apoio.")}
        </p>
      )}

      {showAddMode && (
        <div className="space-y-2 rounded-2xl border border-accent/30 bg-accent/5 p-3 animate-fade-in text-xs">
          <div className="flex items-center justify-between border-b border-line/50 pb-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAddMode("text")}
                className={cn(
                  "px-2.5 py-1 rounded-lg text-xs font-semibold transition-all",
                  showAddMode === "text"
                    ? "bg-accent text-white shadow-xs"
                    : "text-ink-soft hover:text-ink",
                )}
              >
                {tr("Nota de Texto")}
              </button>
              <button
                type="button"
                onClick={() => setShowAddMode("url")}
                className={cn(
                  "px-2.5 py-1 rounded-lg text-xs font-semibold transition-all",
                  showAddMode === "url"
                    ? "bg-sky-600 text-white shadow-xs"
                    : "text-ink-soft hover:text-ink",
                )}
              >
                {tr("Link / Web / YouTube")}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowAddMode(null);
                setInputTitle("");
                setInputContent("");
              }}
              aria-label={tr("Fechar formulário de anexo")}
              className="text-ink-faint hover:text-ink p-1 rounded-md"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <input
            type="text"
            value={inputTitle}
            onChange={(e) => setInputTitle(e.target.value)}
            aria-label={showAddMode === "url" ? tr("Título ou descrição do link (opcional)") : tr("Título da nota ou tema (opcional)")}
            placeholder={showAddMode === "url" ? tr("Título ou descrição do link (opcional)") : tr("Título da nota ou tema (opcional)")}
            className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-accent"
          />

          {showAddMode === "url" ? (
            <input
              type="url"
              value={inputContent}
              onChange={(e) => setInputContent(e.target.value)}
              aria-label={tr("Link ou URL")}
              placeholder="https://exemplo.com/artigo ou link do YouTube…"
              className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-accent font-mono text-[11px]"
            />
          ) : (
            <textarea
              rows={3}
              value={inputContent}
              onChange={(e) => setInputContent(e.target.value)}
              aria-label={tr("Conteúdo da nota")}
              placeholder={tr("Digite observações importantes, termos técnicos ou resumo de tópicos…")}
              className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-accent resize-y"
            />
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleAddNoteOrLink}
              disabled={!inputContent.trim()}
              className="h-8 text-xs font-semibold"
            >
              <Plus className="h-3 w-3 mr-1" />
              <span>{showAddMode === "url" ? tr("Adicionar Link") : tr("Adicionar Nota")}</span>
            </Button>
          </div>
        </div>
      )}

      {totalAttachments > 0 && (
        <div className="space-y-1.5 pt-1 max-h-48 overflow-y-auto">
          {attachedFiles.map((af, i) => (
            <div
              key={`file-${i}`}
              className="flex items-center justify-between rounded-xl border border-line bg-surface2 px-3 py-1.5 text-xs text-ink"
            >
              <div className="flex items-center gap-2 [overflow-wrap:anywhere] min-w-0">
                <FileText className="h-3.5 w-3.5 text-accent-ink shrink-0" />
                <span className="[overflow-wrap:anywhere] font-medium">{af.name}</span>
                <span className="text-[10px] font-mono text-ink-faint shrink-0">
                  {formatBytes(af.size)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleRemoveFile(i)}
                className="text-ink-faint hover:text-danger-fg p-1 transition-colors"
                title={tr("Remover anexo")}
                aria-label={tr("Remover anexo {0}", { 0: af.name })}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}

          {attachedNotes.map((n) => {
            const isUrl = n.type === "url";
            return (
              <div
                key={n.id}
                className="flex items-center justify-between rounded-xl border border-line bg-surface2 px-3 py-1.5 text-xs text-ink"
              >
                <div className="flex items-center gap-2 [overflow-wrap:anywhere] min-w-0">
                  {isUrl ? (
                    <Link2 className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                  )}
                  <span className="[overflow-wrap:anywhere] font-medium">{n.title}</span>
                  <span className={cn(
                    "text-[10px] font-semibold px-1.5 py-0.2 rounded shrink-0",
                    isUrl ? "bg-sky-500/15 text-sky-600 dark:text-sky-400" : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  )}>
                    {isUrl ? "Link" : tr("Nota")}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveNote(n.id)}
                  className="text-ink-faint hover:text-danger-fg p-1 transition-colors"
                  title={tr("Remover")}
                  aria-label={tr("Remover {0}", { 0: n.title || "nota" })}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      ref={panelRef}
      className="fixed inset-0 z-[9999] flex items-center justify-center app-modal-overlay bg-black/50"
    >
      <div className="app-modal-frame relative flex w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-paper shadow-depth">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3.5 py-2.5 sm:px-5 sm:py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-sm">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 id="modal-title" className="text-sm sm:text-base font-semibold text-ink">
                {tr(transcriptOnly ? "Só transcrever" : "Importar e Configurar Transcrição")}
              </h2>
              <p className="text-xs text-ink-soft">{tr("Escolha o idioma e como transcrever.")}</p>
            </div>
          </div>
          {!isUploading && (
            <button
              type="button"
              onClick={close}
              className="flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-faint transition-colors hover:bg-subtle hover:text-ink touch-tap"
              aria-label={tr("Fechar")}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Body scrollable */}
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-3.5 sm:p-5">
          {errorMsg && (
            <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-danger-line bg-danger-bg p-3.5 text-xs text-danger-fg">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="flex-1 leading-relaxed">{errorMsg}</span>
              <button onClick={() => setErrorMsg(null)} aria-label={tr("Fechar aviso")} className="opacity-80 hover:opacity-100">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {hasSavedRecording && !isUploading && <p className="text-xs text-ink-soft">
            {tr("O áudio já está salvo. Tentar novamente retoma a etapa que falhou e preserva os materiais enviados.")}
          </p>}
          <fieldset disabled={isUploading || hasSavedRecording} className="min-w-0 space-y-4">
          {!isUploading ? (
            transcriptOnly ? (
              <>
                {fileCard}
                {engineFieldsSection}
                {titleField}
                <details className="group rounded-2xl border border-line bg-surface overflow-hidden">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-ink-soft hover:bg-surface2 hover:text-ink [&::-webkit-details-marker]:hidden">
                    <span className="flex items-center gap-1.5">
                      <Paperclip className="h-3.5 w-3.5 text-accent-ink" aria-hidden="true" />
                      <span>{tr("Anexar notas ou arquivos de referência (opcional)")}</span>
                      {totalAttachments > 0 && (
                        <span className="rounded-full bg-accent px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                          {totalAttachments}
                        </span>
                      )}
                    </span>
                    <ChevronDown className="h-4 w-4 shrink-0 text-ink-faint transition-transform group-open:rotate-180" aria-hidden="true" />
                  </summary>
                  <div className="border-t border-line p-2.5">
                    {supportingDocumentsCard}
                  </div>
                </details>
              </>
            ) : (
              <>
                {titleField}
                {fileCard}
                {supportingDocumentsCard}
                {engineFieldsSection}
              </>
            )
          ) : (
            <div className="space-y-3 py-4 text-center">
              <div className="flex items-center justify-between text-xs text-ink-soft">
                <span className="[overflow-wrap:anywhere] pr-2 font-medium">{uploadStepText}</span>
                <span className="font-mono font-semibold tabular-nums text-accent-ink shrink-0">
                  {uploadProgress}%
                </span>
              </div>
              <Progress value={uploadProgress} tone="accent" className="h-2.5 rounded-full" />
              <div className="flex items-center justify-between text-[11px] text-ink-faint">
                <span>
                  {uploadStats && uploadStats.total > 0
                    ? `${formatBytes(uploadStats.loaded)} de ${formatBytes(uploadStats.total)}`
                    : formatBytes(file.size)}
                </span>
                <span>
                  {tr(engines.transcription?.label ?? "")}
                </span>
              </div>
            </div>
          )}
          </fieldset>
        </div>

        {/* Footer Actions */}
        {!isUploading && (
          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-line bg-surface2/30 px-5 py-3.5 shrink-0">
            <Button variant="surface" size="sm" onClick={close}>
              {hasSavedRecording ? tr("Fechar") : tr("Cancelar")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={handleStartUpload}
              disabled={!queueCapture && (offline || settingsPending || Boolean(settingsError))}
              className="shadow-soft"
            >
              <Sparkles className="h-3.5 w-3.5 mr-1" />
              {queueCapture ? tr("Adicionar à fila offline") : settingsPending ? tr("Carregando configurações…") : hasSavedRecording || errorMsg ? tr("Tentar novamente") : tr("Iniciar Transcrição")}
            </Button>
          </div>
        )}
      </div>

      <CameraCaptureModal
        open={cameraModalOpen}
        onClose={() => setCameraModalOpen(false)}
        onCapture={handleCameraCapture}
      />

      {/* Modal de Configuração Rápida In-Place */}
      <EngineConfigurationDialog engines={engines} />
    </div>,
    document.body,
  );
}
