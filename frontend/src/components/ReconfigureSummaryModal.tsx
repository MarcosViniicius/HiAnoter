import { tr, useUiLanguage } from "@/lib/ui-language";
import { transcriptionEngineLabel } from "@/lib/transcription";
import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Sparkles,
  X,
  FileText,
  Image as ImageIcon,
  Link2,
  File,
  Plus,
  Trash2,
  Check,
  Camera,
  UploadCloud,
  Wand2,
  ChevronDown,
} from "lucide-react";
import { SUMMARY_STYLES } from "./SummaryStyleSelector";
import { CameraCaptureModal } from "./CameraCaptureModal";
import { Button } from "./ui/button";
import {
  useSummarizeRecording,
  useUploadDocumentsBatch,
  useCreateDocumentNote,
  useRecordingDocuments,
} from "@/hooks/queries";
import { useUpdateSettings } from "@/hooks/useSettings";
import { buildDefaultSummaryAiPatch, getSummaryAiChoices } from "@/lib/engine-choices";
import { EngineConfigurationDialog, GenerationEngineField, useProcessingEngines } from "./ProcessingEngineFields";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import type { Recording, SummaryStyle } from "@/types";

interface NewNoteItem {
  id: string;
  title: string;
  content: string;
  type: "text" | "url";
}

export function ReconfigureSummaryModal({
  open,
  onClose,
  recording,
  initialTranscriptionId,
}: {
  open: boolean;
  onClose: () => void;
  recording: Recording;
  initialTranscriptionId?: string;
}) {
  useUiLanguage();
  const engines = useProcessingEngines({ generation: recording.llm_provider }, false);
  const updateSettings = useUpdateSettings();
  const { defaultId: defaultAiId } = getSummaryAiChoices(engines.settings.data);

  const { data: liveDocs } = useRecordingDocuments(recording.id);
  const existingDocs = liveDocs ?? recording.documents ?? [];
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(open && !engines.configuration, panelRef, onClose);

  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [selectedStyle, setSelectedStyle] = useState<SummaryStyle>(
    (recording.summary_style as SummaryStyle) || "ABSTRACT",
  );
  const [selectedTvId, setSelectedTvId] = useState<string>(
    initialTranscriptionId || recording.active_transcription_id || "",
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [additionalInstructions, setAdditionalInstructions] = useState("");
  const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(
    new Set(existingDocs.map((d) => d.id)),
  );
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [newNotes, setNewNotes] = useState<NewNoteItem[]>([]);
  const [showNoteForm, setShowNoteForm] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteType, setNoteType] = useState<"text" | "url">("text");
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const summarizeMutation = useSummarizeRecording();
  const uploadBatch = useUploadDocumentsBatch();
  const createNote = useCreateDocumentNote();

  useEffect(() => {
    if (open) {
      engines.setGeneration(undefined);
      setSaveAsDefault(false);
      setSelectedStyle((recording.summary_style as SummaryStyle) || "ABSTRACT");
      setSelectedTvId(initialTranscriptionId || recording.active_transcription_id || "");
      setSelectedDocIds(new Set(existingDocs.map((d) => d.id)));
      setShowAdvanced(false);
      setNewFiles([]);
      setNewNotes([]);
      setShowNoteForm(false);
      setErrorMessage(null);
    }
  }, [open, recording.id, initialTranscriptionId]);

  useEffect(() => {
    if (open) setSelectedDocIds(new Set(existingDocs.map((doc) => doc.id)));
  }, [open, recording.id, existingDocs.length]);

  if (!open) return null;

  const activeAi = engines.generation?.id === "none" ? undefined : engines.generation;
  const transcriptions = recording.transcription_versions ?? [];
  const nextVersionNum = (recording.summary_versions?.length || 0) + 1;

  const toggleDocSelection = (id: string) => {
    setSelectedDocIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAddFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setNewFiles((prev) => [...prev, ...Array.from(files)]);
    e.target.value = "";
  };

  const handleAddNoteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteContent.trim()) return;
    setNewNotes((prev) => [
      ...prev,
      {
        id: Math.random().toString(36).substring(7),
        title: noteTitle.trim() || (noteType === "url" ? noteContent.trim() : tr("Nota Adicional")),
        content: noteContent.trim(),
        type: noteType,
      },
    ]);
    setNoteTitle("");
    setNoteContent("");
    setShowNoteForm(false);
  };

  const getDocIcon = (docType: string) => {
    switch (docType?.toLowerCase()) {
      case "pdf":
        return <FileText className="h-4 w-4 text-red-500" />;
      case "image":
        return <ImageIcon className="h-4 w-4 text-emerald-500" />;
      case "url":
      case "youtube":
        return <Link2 className="h-4 w-4 text-sky-500" />;
      default:
        return <File className="h-4 w-4 text-amber-500" />;
    }
  };

  const handleGenerate = async () => {
    if (!activeAi) return;
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      if (saveAsDefault && activeAi.id !== defaultAiId) {
        await updateSettings.mutateAsync(buildDefaultSummaryAiPatch(activeAi.id));
      }

      const createdNewDocIds: string[] = [];
      if (newFiles.length > 0) {
        const uploaded = await uploadBatch.mutateAsync({
          recordingId: recording.id,
          files: newFiles,
        });
        createdNewDocIds.push(...uploaded.map((u) => u.id));
      }

      for (const n of newNotes) {
        const noteDoc = await createNote.mutateAsync({
          recordingId: recording.id,
          docType: n.type,
          filename: n.title,
          contentText: n.content,
        });
        createdNewDocIds.push(noteDoc.id);
      }

      const finalDocIds = [...Array.from(selectedDocIds), ...createdNewDocIds];

      await summarizeMutation.mutateAsync({
        id: recording.id,
        style: selectedStyle,
        transcription_version_id: selectedTvId || undefined,
        additional_instructions: additionalInstructions.trim() || undefined,
        selected_document_ids: finalDocIds,
        llm_provider: activeAi.id,
      });

      setIsSubmitting(false);
      onClose();
    } catch (err: any) {
      setIsSubmitting(false);
      setErrorMessage(
        err?.message || tr("Não foi possível gerar o resumo. Confira sua configuração de IA."),
      );
    }
  };

  const activeExistingCount = Array.from(selectedDocIds).filter((id) =>
    existingDocs.some((d) => d.id === id),
  ).length;
  const totalActiveDocsCount = activeExistingCount + newFiles.length + newNotes.length;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tr("Gerar resumo com IA")}
      ref={panelRef}
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 animate-fade-in"
    >
      <div
        className="liquid-veil fixed inset-0"
        onClick={!isSubmitting ? onClose : undefined}
        aria-hidden="true"
      />

      <div className="liquid-sheet relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-line bg-paper">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-line bg-surface/85 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-accent text-white shadow-soft">
              <Wand2 className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-serif text-base sm:text-lg font-bold text-ink flex items-center gap-2">
                <span>{tr("Gerar resumo com IA")}</span>
                <span className="rounded-md bg-accent/15 px-2 py-0.5 font-mono text-[11px] font-bold text-accent-ink">
                  v{nextVersionNum}
                </span>
              </h2>
              <p className="text-xs text-ink-soft">
                {tr("Escolha a IA e o formato desejado para sintetizar esta sessão.")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label={tr("Fechar")}
            className="rounded-full p-1.5 text-ink-faint hover:bg-subtle hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 sm:p-6">
          {errorMessage && (
            <div role="alert" className="rounded-xl border border-danger-line bg-danger-bg p-3 text-xs text-danger-fg animate-fade-in">
              {errorMessage}
            </div>
          )}

          <div className="space-y-2.5">
            <GenerationEngineField engines={engines} label={tr("IA para gerar resumo")} disabled={isSubmitting} />
            {activeAi && activeAi.configured && activeAi.id !== defaultAiId && (
              <label className="flex items-center gap-2 rounded-xl border border-line/70 bg-surface px-3 py-2 text-xs text-ink-soft cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={saveAsDefault}
                  onChange={(e) => setSaveAsDefault(e.target.checked)}
                  className="h-4 w-4 shrink-0"
                />
                <span>{tr("Definir esta IA como padrão para próximos resumos")}</span>
              </label>
            )}
          </div>

          {/* 2. Formato do resumo */}
          <div className="space-y-2.5">
            <label className="text-xs font-bold uppercase tracking-wider text-ink-soft flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-accent-ink" />
              <span>{tr("Estilo do Resumo")}</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {SUMMARY_STYLES.map((st) => {
                const isSelected = selectedStyle === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setSelectedStyle(st.id)}
                    className={cn(
                      "flex flex-col items-start rounded-xl border p-3 text-left transition-all relative",
                      isSelected
                        ? "border-accent bg-accent-soft/60 ring-1 ring-accent/35"
                        : "border-line bg-surface hover:border-accent/40 hover:bg-surface2/60",
                    )}
                  >
                    {isSelected && (
                      <span className="absolute top-2.5 right-2.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-white">
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                      </span>
                    )}
                    <span className="pr-5 text-xs font-bold text-ink">{tr(st.title)}</span>
                    <p className="mt-1 text-[11px] leading-snug text-ink-soft line-clamp-2">
                      {tr(st.useWhen)}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Opções extras colapsáveis (anexos, transcrição base e foco customizado) */}
          <div className="rounded-xl border border-line bg-surface overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="flex w-full items-center justify-between px-4 py-3 text-xs font-semibold text-ink-soft hover:text-ink transition-colors"
            >
              <span>
                {tr("Personalizar (anexos, instruções extras)")}
                {totalActiveDocsCount > 0 ? ` · ${totalActiveDocsCount} ${tr("anexo(s)")}` : ""}
              </span>
              <ChevronDown className={cn("h-4 w-4 transition-transform", showAdvanced && "rotate-180")} />
            </button>

            {showAdvanced && (
              <div className="space-y-4 border-t border-line/70 p-4">
                {transcriptions.length > 1 && (
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                      {tr("Transcrição base")}
                    </label>
                    <select
                      value={selectedTvId}
                      onChange={(e) => setSelectedTvId(e.target.value)}
                      className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-accent"
                    >
                      {transcriptions.map((t) => (
                        <option key={t.id} value={t.id}>
                          {tr("Versão")} {t.version_number} ({transcriptionEngineLabel(t.engine)} · {formatDate(t.created_at)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                      {tr("Documentos de apoio")} ({totalActiveDocsCount})
                    </span>
                    {existingDocs.length > 0 && (
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setSelectedDocIds(new Set(existingDocs.map((d) => d.id)))}
                          className="font-medium text-accent-ink hover:underline"
                        >
                          {tr("Marcar Todos")}
                        </button>
                        <span className="text-ink-faint">·</span>
                        <button
                          type="button"
                          onClick={() => setSelectedDocIds(new Set())}
                          className="font-medium text-danger-fg hover:underline"
                        >
                          {tr("Desmarcar Todos")}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-paper px-3 py-1.5 text-xs font-medium text-ink hover:border-accent transition-all">
                      <UploadCloud className="h-3.5 w-3.5 text-accent-ink" />
                      <span>{tr("+ PDF / Imagem")}</span>
                      <input type="file" multiple className="sr-only" onChange={handleAddFiles} accept="*/*" />
                    </label>
                    <button
                      type="button"
                      onClick={() => setCameraModalOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-paper px-3 py-1.5 text-xs font-medium text-ink hover:border-accent transition-all"
                    >
                      <Camera className="h-3.5 w-3.5 text-emerald-500" />
                      <span>{tr("+ Foto")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowNoteForm((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-paper px-3 py-1.5 text-xs font-medium text-ink hover:border-accent transition-all"
                    >
                      <Plus className="h-3.5 w-3.5 text-accent-ink" />
                      <span>{tr("+ Nota / Link")}</span>
                    </button>
                  </div>

                  {showNoteForm && (
                    <form onSubmit={handleAddNoteSubmit} className="space-y-2 rounded-xl border border-accent/30 bg-paper p-3">
                      <div className="flex items-center gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => setNoteType("text")}
                          className={cn("rounded-lg px-2.5 py-1 font-medium", noteType === "text" ? "bg-accent text-white" : "bg-surface2 text-ink-soft")}
                        >
                          {tr("Texto")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setNoteType("url")}
                          className={cn("rounded-lg px-2.5 py-1 font-medium", noteType === "url" ? "bg-accent text-white" : "bg-surface2 text-ink-soft")}
                        >
                          {tr("Link / YouTube")}
                        </button>
                      </div>
                      <input
                        value={noteTitle}
                        onChange={(e) => setNoteTitle(e.target.value)}
                        placeholder={tr("Título (opcional)")}
                        className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink"
                      />
                      <textarea
                        rows={2}
                        value={noteContent}
                        onChange={(e) => setNoteContent(e.target.value)}
                        placeholder={noteType === "url" ? "https://..." : tr("Cole ou digite uma observação…")}
                        className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink"
                        required
                      />
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="surface" size="sm" onClick={() => setShowNoteForm(false)}>
                          {tr("Cancelar")}
                        </Button>
                        <Button type="submit" variant="primary" size="sm">
                          {tr("Adicionar")}
                        </Button>
                      </div>
                    </form>
                  )}

                  {(existingDocs.length > 0 || newFiles.length > 0 || newNotes.length > 0) && (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                      {existingDocs.map((doc) => {
                        const isSelected = selectedDocIds.has(doc.id);
                        return (
                          <div
                            key={doc.id}
                            onClick={() => toggleDocSelection(doc.id)}
                            className={cn(
                              "flex items-center justify-between rounded-xl border p-2 text-xs cursor-pointer select-none",
                              isSelected ? "border-accent/40 bg-paper" : "border-line/60 bg-subtle/40 opacity-50 line-through",
                            )}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input type="checkbox" checked={isSelected} onChange={() => {}} className="rounded" />
                              <span className="shrink-0">{getDocIcon(doc.doc_type)}</span>
                              <span className="truncate font-medium text-ink">{doc.filename}</span>
                            </div>
                          </div>
                        );
                      })}
                      {newFiles.map((file, idx) => (
                        <div key={`nf-${idx}`} className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-2 text-xs">
                          <span className="truncate font-medium text-ink">{file.name}</span>
                          <button type="button" onClick={() => setNewFiles((p) => p.filter((_, i) => i !== idx))} className="p-1 text-danger-fg">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                      {newNotes.map((note) => (
                        <div key={note.id} className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-2 text-xs">
                          <span className="truncate font-medium text-ink">{note.title}</span>
                          <button type="button" onClick={() => setNewNotes((p) => p.filter((n) => n.id !== note.id))} className="p-1 text-danger-fg">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                    {tr("Instruções extras para a IA (opcional)")}
                  </label>
                  <textarea
                    rows={2}
                    value={additionalInstructions}
                    onChange={(e) => setAdditionalInstructions(e.target.value)}
                    placeholder={tr("Ex.: Destacar decisões e prazos, listar dúvidas em aberto ou focar no orçamento…")}
                    className="w-full rounded-xl border border-line bg-paper p-3 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <CameraCaptureModal
          open={cameraModalOpen}
          onClose={() => setCameraModalOpen(false)}
          onCapture={(file) => setNewFiles((prev) => [...prev, file])}
        />

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 px-5 py-3.5 border-t border-line bg-surface/90 sm:px-6">
          <Button type="button" variant="surface" size="sm" onClick={onClose} disabled={isSubmitting}>
            {tr("Cancelar")}
          </Button>
          <Button type="button" onClick={handleGenerate} loading={isSubmitting} disabled={!activeAi}>
            <Wand2 className="h-4 w-4" />
            {tr("Gerar Novo Resumo")}
          </Button>
        </div>
      </div>
      <EngineConfigurationDialog engines={engines} />
    </div>,
    document.body,
  );
}
