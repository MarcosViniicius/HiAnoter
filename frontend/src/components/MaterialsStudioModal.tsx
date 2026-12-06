import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookOpen,
  Camera,
  CheckCircle2,
  FileCode,
  FileText,
  Globe,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
  Youtube,
} from "lucide-react";
import {
  useCreateMaterialsSession,
  useSummarizeRecording,
  useUploadDocument,
} from "@/hooks/queries";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { SUMMARY_STYLES } from "./SummaryStyleSelector";
import { CameraCaptureModal } from "./CameraCaptureModal";
import { Button } from "./ui/button";
import {
  EngineConfigurationDialog,
  GenerationEngineField,
  useProcessingEngines,
} from "./ProcessingEngineFields";
import { Select } from "./ui/select";
import { cn } from "@/lib/utils";
import type { MaterialItemInput, SummaryStyle } from "@/types";

interface AddedMaterial {
  id: string;
  doc_type: "youtube" | "url" | "pdf" | "image" | "text";
  title: string;
  content: string;
  url?: string;
  size_label?: string;
  rawFile?: File;
}

interface MaterialsAttemptSession {
  recordingId: string | null;
  uploadedMaterialIds: Set<string>;
  running: boolean;
}

function createMaterialsAttempt(): MaterialsAttemptSession {
  return {
    recordingId: null,
    uploadedMaterialIds: new Set<string>(),
    running: false,
  };
}

export function MaterialsStudioModal({
  open,
  onClose,
  onCreated,
  initialFiles,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (recordingId: string) => void;
  initialFiles?: File[];
}) {
  useUiLanguage();
  const queryClient = useQueryClient();
  const engines = useProcessingEngines(undefined, false);
  const [title, setTitle] = useState("");
  const [summaryStyle, setSummaryStyle] = useState<SummaryStyle>("ABSTRACT");
  const [materials, setMaterials] = useState<AddedMaterial[]>([]);
  const [activeInputTab, setActiveInputTab] = useState<"file" | "link" | "text">("file");

  // Inputs
  const [linkInput, setLinkInput] = useState("");
  const [textTitleInput, setTextTitleInput] = useState("");
  const [textContentInput, setTextContentInput] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedRecordingId, setSavedRecordingId] = useState<string | null>(null);
  const [pendingFilesCount, setPendingFilesCount] = useState(0);
  const [failedStage, setFailedStage] = useState<"create" | "upload" | "synthesize" | null>(null);

  const titleFieldId = useId();
  const linkFieldId = useId();
  const noteTitleFieldId = useId();
  const noteContentFieldId = useId();
  const dialogTitleId = useId();

  const attemptRef = useRef<MaterialsAttemptSession>(createMaterialsAttempt());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const createMutation = useCreateMaterialsSession();
  const uploadDocument = useUploadDocument();
  const summarizeMutation = useSummarizeRecording();
  const panelRef = useRef<HTMLDivElement | null>(null);

  const handleDismiss = () => {
    if (isProcessing || attemptRef.current.running) return;
    onClose();
  };
  useFocusTrap(open && !engines.configuration && !cameraOpen, panelRef, handleDismiss);

  // Reset modal state on open or load initialFiles
  useEffect(() => {
    if (open) {
      attemptRef.current = createMaterialsAttempt();
      setSavedRecordingId(null);
      setPendingFilesCount(0);
      setFailedStage(null);
      setTitle("");
      setLinkInput("");
      setTextTitleInput("");
      setTextContentInput("");
      setErrorMessage(null);
      setActiveInputTab("file");

      if (initialFiles && initialFiles.length > 0) {
        const converted = initialFiles.map((file) => {
          const isImg = file.type.startsWith("image/");
          const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
          return {
            id: Math.random().toString(36).substring(2, 9),
            doc_type: (isImg ? "image" : isPdf ? "pdf" : "text") as AddedMaterial["doc_type"],
            title: file.name,
            content: `[Arquivo: ${file.name}]`,
            size_label: `${Math.max(1, Math.round(file.size / 1024))} KB`,
            rawFile: file,
          };
        });
        setMaterials(converted);
      } else {
        setMaterials([]);
      }
    }
  }, [open, initialFiles]);

  // Support pasting images or links anywhere in the modal before draft creation locks items
  useEffect(() => {
    if (!open) return;
    const handlePaste = (e: ClipboardEvent) => {
      if (attemptRef.current.recordingId || attemptRef.current.running) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

      const clipboardData = e.clipboardData;
      if (!clipboardData) return;

      const items = clipboardData.items;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            setMaterials((prev) => [
              ...prev,
              {
                id: Math.random().toString(36).substring(2, 9),
                doc_type: "image",
                title: `Print da Área de Transferência (${new Date().toLocaleTimeString()})`,
                content: `[Imagem colada: ${file.name || "print.png"}]`,
                size_label: `${Math.max(1, Math.round(file.size / 1024))} KB`,
                rawFile: file,
              },
            ]);
            setErrorMessage(null);
            return;
          }
        }
      }

      const text = clipboardData.getData("text");
      if (text && (text.startsWith("http://") || text.startsWith("https://"))) {
        if (text.includes("youtube.com") || text.includes("youtu.be")) {
          e.preventDefault();
          setMaterials((prev) => [
            ...prev,
            {
              id: Math.random().toString(36).substring(2, 9),
              doc_type: "youtube",
              title: tr("Vídeo do YouTube"),
              content: "",
              url: text.trim(),
              size_label: "YouTube",
            },
          ]);
          setErrorMessage(null);
        }
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [open]);

  if (!open) return null;

  const hasSavedDraft = Boolean(savedRecordingId);

  const addMaterial = (item: AddedMaterial) => {
    if (hasSavedDraft || isProcessing) return;
    setMaterials((prev) => [...prev, item]);
    setErrorMessage(null);
  };

  const removeMaterial = (id: string) => {
    if (hasSavedDraft || isProcessing) return;
    setMaterials((prev) => prev.filter((m) => m.id !== id));
  };

  const handleAddLink = () => {
    const trimmed = linkInput.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
      setErrorMessage(tr("Por favor, insira uma URL válida (iniciando com https:// ou http://)"));
      return;
    }

    const isYt = trimmed.includes("youtube.com") || trimmed.includes("youtu.be");
    addMaterial({
      id: Math.random().toString(36).substring(2, 9),
      doc_type: isYt ? "youtube" : "url",
      title: isYt ? tr("Vídeo do YouTube") : tr("Página Web / Artigo"),
      content: "",
      url: trimmed,
      size_label: isYt ? "YouTube" : "Web",
    });

    setLinkInput("");
  };

  const handleAddText = () => {
    const trimmedContent = textContentInput.trim();
    if (!trimmedContent) return;

    addMaterial({
      id: Math.random().toString(36).substring(2, 9),
      doc_type: "text",
      title: textTitleInput.trim() || `${tr("Anotação")} (${new Date().toLocaleTimeString()})`,
      content: trimmedContent,
      size_label: `${trimmedContent.length} ${tr("caracteres")}`,
    });

    setTextTitleInput("");
    setTextContentInput("");
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    Array.from(files).forEach((file) => {
      const isImg = file.type.startsWith("image/");
      const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

      addMaterial({
        id: Math.random().toString(36).substring(2, 9),
        doc_type: isImg ? "image" : isPdf ? "pdf" : "text",
        title: file.name,
        content: `[Arquivo: ${file.name}]`,
        size_label: `${Math.max(1, Math.round(file.size / 1024))} KB`,
        rawFile: file,
      });
    });

    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleCameraPhoto = (file: File) => {
    addMaterial({
      id: Math.random().toString(36).substring(2, 9),
      doc_type: "image",
      title: file.name || `${tr("Foto da Câmera / Lousa")} (${new Date().toLocaleTimeString()})`,
      content: `[Foto capturada da lousa / projeção: ${file.name}]`,
      size_label: `${Math.max(1, Math.round(file.size / 1024))} KB`,
      rawFile: file,
    });
    setCameraOpen(false);
  };

  const openSavedDraft = async () => {
    const id = attemptRef.current.recordingId;
    if (!id || isProcessing) return;
    await queryClient.invalidateQueries({ queryKey: ["recording", id] });
    await queryClient.invalidateQueries({ queryKey: ["recording_documents", id] });
    await queryClient.invalidateQueries({ queryKey: ["recordings"] });
    onClose();
    onCreated(id);
  };

  const handleSynthesize = async (generate: boolean) => {
    if (attemptRef.current.running || isProcessing) return;
    const selected = engines.generation?.id;
    const provider = selected === "none" ? undefined : selected;
    if (generate && !provider) return;
    if (materials.length === 0) {
      setErrorMessage(tr("Adicione pelo menos um material (vídeo, link, PDF, anotação ou foto) para gerar a síntese."));
      return;
    }

    attemptRef.current.running = true;
    setIsProcessing(true);
    setErrorMessage(null);
    setFailedStage(null);

    const textAndLinkMaterials: MaterialItemInput[] = materials
      .filter((m) => !m.rawFile)
      .map((m) => ({
        doc_type: m.doc_type,
        title: m.title,
        content: m.content,
        url: m.url,
      }));

    const fileMaterials = materials.filter((m): m is AddedMaterial & { rawFile: File } => Boolean(m.rawFile));

    try {
      let recordingId = attemptRef.current.recordingId;
      if (!recordingId) {
        try {
          const created = await createMutation.mutateAsync({
            title: title.trim() || undefined,
            summary_style: summaryStyle,
            materials: textAndLinkMaterials,
            auto_generate: false,
            llm_provider: provider,
          });
          recordingId = created.id;
          attemptRef.current.recordingId = recordingId;
          setSavedRecordingId(recordingId);
        } catch (err: any) {
          setFailedStage("create");
          throw err;
        }
      }

      for (const item of fileMaterials) {
        if (attemptRef.current.uploadedMaterialIds.has(item.id)) continue;
        try {
          await uploadDocument.mutateAsync({ recordingId, file: item.rawFile });
          attemptRef.current.uploadedMaterialIds.add(item.id);
        } catch (err: any) {
          const remaining = fileMaterials.filter((m) => !attemptRef.current.uploadedMaterialIds.has(m.id)).length;
          setPendingFilesCount(remaining);
          setFailedStage("upload");
          throw new Error(
            `${tr('Não foi possível anexar "{0}".', { 0: item.title })} ${err?.message || tr("Tentar novamente retoma na mesma sessão.")}`,
          );
        }
      }
      setPendingFilesCount(0);

      if (generate) {
        try {
          await summarizeMutation.mutateAsync({
            id: recordingId,
            style: summaryStyle,
            llm_provider: provider,
          });
        } catch (err: any) {
          setFailedStage("synthesize");
          throw new Error(
            err?.message || tr("Os materiais foram salvos, mas não foi possível iniciar a síntese agora."),
          );
        }
      }

      await queryClient.invalidateQueries({ queryKey: ["recording", recordingId] });
      await queryClient.invalidateQueries({ queryKey: ["recording_documents", recordingId] });
      await queryClient.invalidateQueries({ queryKey: ["recordings"] });
      setIsProcessing(false);
      onClose();
      onCreated(recordingId);
    } catch (err: any) {
      setIsProcessing(false);
      setErrorMessage(err?.message || tr("Ocorreu um erro ao processar os materiais com a IA."));
    } finally {
      attemptRef.current.running = false;
    }
  };

  return createPortal(
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={dialogTitleId}
        ref={panelRef}
        className="fixed inset-0 z-[9999] flex items-center justify-center app-modal-overlay bg-black/55"
      >
        <div
          className="liquid-veil fixed inset-0"
          onClick={handleDismiss}
          aria-hidden="true"
        />

        <div className="liquid-sheet app-modal-frame relative z-10 flex w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-line bg-surface p-3.5 sm:p-6">
          {/* Header */}
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line pb-3 sm:pb-4">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-white shadow-soft">
                <BookOpen className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 id={dialogTitleId} className="font-serif text-lg sm:text-xl font-bold tracking-tight text-ink">
                  {tr("Criar a partir de Documentos")}
                </h3>
                <p className="text-xs text-ink-soft">
                  {tr("Adicione PDFs, fotos, links ou anotações para sintetizar em uma única sessão.")}
                </p>
              </div>
            </div>
            {!isProcessing && (
              <button
                type="button"
                onClick={handleDismiss}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl text-ink-faint hover:bg-surface2 hover:text-ink transition-colors touch-tap"
                aria-label={tr("Fechar")}
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>

          {/* Body with Scroll */}
          <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain py-3.5 pr-0.5 sm:space-y-5 sm:py-5">
            {hasSavedDraft && !isProcessing && (
              <div role="status" className="flex items-start gap-2.5 rounded-2xl border border-accent-line bg-accent-soft/60 p-3 text-xs text-ink">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent-ink" aria-hidden="true" />
                <span className="leading-relaxed">
                  {pendingFilesCount > 0
                    ? tr("Rascunho salvo. {0} anexo(s) pendente(s) — tentar novamente retoma na mesma sessão.", { 0: pendingFilesCount })
                    : tr("Rascunho salvo com todos os materiais. Você pode tentar iniciar a síntese novamente ou abrir o rascunho.")}
                </span>
              </div>
            )}

            {errorMessage && (
              <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-danger-line bg-danger-bg p-3.5 text-xs text-ink">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger-fg" aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold text-danger-fg">
                    {failedStage === "synthesize"
                      ? tr("Não foi possível iniciar a síntese")
                      : failedStage === "upload"
                      ? tr("Falha ao enviar anexo")
                      : tr("Não foi possível concluir a operação")}
                  </p>
                  <p className="leading-relaxed text-ink">{errorMessage}</p>
                </div>
              </div>
            )}

            {/* Step 1: Adicionar Material (acima da dobra no celular) */}
            <fieldset disabled={isProcessing || hasSavedDraft} className="min-w-0 space-y-4">
              <div className="rounded-2xl border border-line bg-surface2/60 p-3 sm:p-4 space-y-3 shadow-soft">
                <div className="grid grid-cols-3 gap-1 border-b border-line/60 pb-2.5 sm:flex sm:gap-2" role="tablist" aria-label={tr("Tipo de material")}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeInputTab === "file"}
                    onClick={() => setActiveInputTab("file")}
                    className={cn(
                      "liquid-control flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-center text-[11px] font-semibold leading-tight sm:flex-row sm:gap-1.5 sm:px-3 sm:text-xs",
                      activeInputTab === "file"
                        ? "bg-accent text-white shadow-soft"
                        : "bg-surface text-ink-soft hover:text-ink",
                    )}
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{tr("Documentos & PDFs")}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeInputTab === "link"}
                    onClick={() => setActiveInputTab("link")}
                    className={cn(
                      "liquid-control flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-center text-[11px] font-semibold leading-tight sm:flex-row sm:gap-1.5 sm:px-3 sm:text-xs",
                      activeInputTab === "link"
                        ? "bg-accent text-white shadow-soft"
                        : "bg-surface text-ink-soft hover:text-ink",
                    )}
                  >
                    <Youtube className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>YouTube / Link Web</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeInputTab === "text"}
                    onClick={() => setActiveInputTab("text")}
                    className={cn(
                      "liquid-control flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-center text-[11px] font-semibold leading-tight sm:flex-row sm:gap-1.5 sm:px-3 sm:text-xs",
                      activeInputTab === "text"
                        ? "bg-accent text-white shadow-soft"
                        : "bg-surface text-ink-soft hover:text-ink",
                    )}
                  >
                    <FileCode className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{tr("Texto / Anotações")}</span>
                  </button>
                </div>

                {/* Tab 1: Document Upload & Camera */}
                {activeInputTab === "file" && (
                  <div className="space-y-2.5 animate-fade-in">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept="*/*"
                      aria-label={tr("Selecionar Arquivos")}
                      onChange={handleFileUpload}
                      className="sr-only"
                    />
                    <div className="grid grid-cols-1 xs:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-accent/40 bg-surface p-3 text-center hover:border-accent hover:bg-accent-soft/20 transition-all cursor-pointer touch-tap"
                      >
                        <UploadCloud className="h-5 w-5 text-accent-ink" aria-hidden="true" />
                        <span className="text-xs font-bold text-ink">{tr("Selecionar Arquivos")}</span>
                        <span className="text-[10px] text-ink-faint">PDF, DOCX, TXT, MD, Imagens</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setCameraOpen(true)}
                        className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-2xl border border-line bg-surface p-3 text-center hover:border-accent hover:bg-accent-soft/20 transition-all cursor-pointer touch-tap"
                      >
                        <Camera className="h-5 w-5 text-accent-ink" aria-hidden="true" />
                        <span className="text-xs font-bold text-ink">{tr("Tirar Foto da Lousa")}</span>
                        <span className="text-[10px] text-ink-faint">{tr("Câmera do Celular / Webcam")}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Tab 2: YouTube / Web Link */}
                {activeInputTab === "link" && (
                  <div className="space-y-2.5 animate-fade-in">
                    <label htmlFor={linkFieldId} className="block text-xs font-medium text-ink-soft">
                      {tr("Cole o link de um vídeo do YouTube ou página da internet:")}
                    </label>
                    <div className="flex flex-col xs:flex-row gap-2">
                      <input
                        id={linkFieldId}
                        type="url"
                        value={linkInput}
                        onChange={(e) => setLinkInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddLink();
                          }
                        }}
                        placeholder="https://www.youtube.com/watch?v=... ou https://artigo.com/..."
                        className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3.5 py-2 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                      />
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={handleAddLink}
                        className="min-h-11 shrink-0 text-xs font-semibold"
                      >
                        <Plus className="h-3.5 w-3.5 mr-1" />
                        {tr("Adicionar")}
                      </Button>
                    </div>
                  </div>
                )}

                {/* Tab 3: Text & Notes */}
                {activeInputTab === "text" && (
                  <div className="space-y-2.5 animate-fade-in">
                    <div className="space-y-1">
                      <label htmlFor={noteTitleFieldId} className="block text-xs font-medium text-ink-soft">
                        {tr("Título da anotação (opcional)")}
                      </label>
                      <input
                        id={noteTitleFieldId}
                        type="text"
                        value={textTitleInput}
                        onChange={(e) => setTextTitleInput(e.target.value)}
                        placeholder={tr("Título da anotação (opcional)")}
                        className="min-h-10 w-full rounded-xl border border-line bg-surface px-3.5 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={noteContentFieldId} className="block text-xs font-medium text-ink-soft">
                        {tr("Conteúdo da anotação")}
                      </label>
                      <textarea
                        id={noteContentFieldId}
                        rows={3}
                        value={textContentInput}
                        onChange={(e) => setTextContentInput(e.target.value)}
                        placeholder={tr("Cole ou digite aqui seu texto, trechos de livros, ementa ou anotações...")}
                        className="w-full rounded-xl border border-line bg-surface p-3 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={handleAddText}
                      disabled={!textContentInput.trim()}
                      className="min-h-10 text-xs font-semibold"
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" />
                      {tr("Adicionar Anotação")}
                    </Button>
                  </div>
                )}
              </div>

              {/* Added Materials List */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-ink">
                    {tr("Materiais Adicionados (")}{materials.length})
                  </h4>
                  <span className="text-[11px] text-ink-soft">
                    {tr("A IA integrará todas as fontes em conjunto")}
                  </span>
                </div>

                {materials.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-line bg-surface2/40 px-4 py-4 text-center text-ink-soft text-xs">
                    {tr("Adicione PDFs, fotos, links do YouTube ou anotações acima para começar.")}
                  </div>
                ) : (
                  <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                    {materials.map((m) => {
                      const uploaded = m.rawFile ? attemptRef.current.uploadedMaterialIds.has(m.id) : hasSavedDraft;
                      return (
                        <div
                          key={m.id}
                          className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-2.5 shadow-soft text-xs animate-fade-in"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={cn(
                                "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white font-bold",
                                m.doc_type === "youtube"
                                  ? "bg-red-600"
                                  : m.doc_type === "url"
                                  ? "bg-sky-600"
                                  : m.doc_type === "image"
                                  ? "bg-emerald-600"
                                  : m.doc_type === "pdf"
                                  ? "bg-rose-600"
                                  : "bg-amber-600",
                              )}
                            >
                              {m.doc_type === "youtube" ? (
                                <Youtube className="h-4 w-4" aria-hidden="true" />
                              ) : m.doc_type === "url" ? (
                                <Globe className="h-4 w-4" aria-hidden="true" />
                              ) : m.doc_type === "image" ? (
                                <Camera className="h-4 w-4" aria-hidden="true" />
                              ) : (
                                <FileText className="h-4 w-4" aria-hidden="true" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-ink [overflow-wrap:anywhere]">{m.title}</p>
                              <p className="text-[11px] text-ink-soft [overflow-wrap:anywhere]">
                                {uploaded ? `${tr("Salvo")} · ` : ""}
                                {m.url || m.size_label || `${m.content.slice(0, 40)}…`}
                              </p>
                            </div>
                          </div>

                          {!hasSavedDraft && (
                            <button
                              type="button"
                              onClick={() => removeMaterial(m.id)}
                              aria-label={tr("Remover {0}", { 0: m.title })}
                              title={tr("Remover")}
                              className="flex size-9 shrink-0 items-center justify-center rounded-lg text-ink-faint hover:bg-danger-bg hover:text-danger-fg transition-colors touch-tap"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </fieldset>

            {/* Step 2: Opções de Síntese (Título, Estilo, Motor de IA) */}
            <section className="space-y-3.5 rounded-2xl border border-line bg-surface2/40 p-3.5 sm:p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1.5">
                  <label htmlFor={titleFieldId} className="block text-xs font-semibold text-ink">
                    {tr("Título da Sessão / Assunto")}
                  </label>
                  <input
                    id={titleFieldId}
                    type="text"
                    value={title}
                    disabled={isProcessing || hasSavedDraft}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={tr("Ex.: Relatório trimestral, pauta da reunião ou artigo...")}
                    className="min-h-11 w-full rounded-xl border border-line bg-surface px-3.5 py-2 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-ink">
                    {tr("Estilo de Síntese")}
                  </span>
                  <Select
                    ariaLabel={tr("Estilo de Síntese")}
                    value={summaryStyle}
                    disabled={isProcessing}
                    onChange={(val) => setSummaryStyle(val as SummaryStyle)}
                    options={SUMMARY_STYLES.map((st) => ({
                      value: st.id,
                      label: st.title,
                      badge: st.badge,
                      description: st.domain,
                    }))}
                  />
                </div>
              </div>

              <GenerationEngineField engines={engines} label={tr("IA para gerar resumo")} disabled={isProcessing} />
            </section>
          </div>

          {/* Footer */}
          <div className="flex shrink-0 flex-col sm:flex-row items-center justify-between gap-2.5 pt-3 sm:pt-4 border-t border-line">
            <p className="text-xs text-ink-soft">
              {materials.length} {tr("material(is) selecionado(s)")}
            </p>
            <div className="flex w-full flex-wrap-reverse items-center gap-2 xs:flex-nowrap sm:w-auto">
              {hasSavedDraft ? (
                <Button
                  type="button"
                  variant="surface"
                  size="sm"
                  onClick={() => void openSavedDraft()}
                  disabled={isProcessing}
                  className="min-h-11 w-full sm:w-auto text-xs"
                >
                  {tr("Abrir rascunho salvo")}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleDismiss}
                  disabled={isProcessing}
                  className="min-h-11 w-full sm:w-auto text-xs"
                >
                  {tr("Cancelar")}
                </Button>
              )}
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={() => void handleSynthesize(Boolean(engines.generation))}
                loading={isProcessing}
                disabled={materials.length === 0 || engines.settings.isPending}
                className="min-h-11 w-full whitespace-normal px-3 text-xs font-semibold shadow-soft sm:w-auto sm:px-5"
              >
                {failedStage === "synthesize" ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-1.5" />
                    {tr("Tentar síntese novamente")}
                  </>
                ) : hasSavedDraft ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-1.5" />
                    {tr("Tentar novamente")}
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4 mr-1.5" />
                    {engines.generation ? tr("Sintetizar Materiais com IA") : tr("Salvar como Rascunho")}
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <EngineConfigurationDialog engines={engines} />
      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={handleCameraPhoto}
      />
    </>,
    document.body,
  );
}
