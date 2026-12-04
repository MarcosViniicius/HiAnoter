import { tr, useUiLanguage } from "@/lib/ui-language";
import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  Camera,
  FileCode,
  FileText,
  Globe,
  Plus,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
  Youtube,
} from "lucide-react";
import { useCreateMaterialsSession } from "@/hooks/queries";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { api } from "@/lib/api";
import { SUMMARY_STYLES } from "./SummaryStyleSelector";
import { CameraCaptureModal } from "./CameraCaptureModal";
import { Button } from "./ui/button";
import { EngineConfigurationDialog, GenerationEngineField, useProcessingEngines } from "./ProcessingEngineFields";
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
  const engines = useProcessingEngines(undefined, false);
  const [title, setTitle] = useState("");
  const [summaryStyle, setSummaryStyle] = useState<SummaryStyle>("ABSTRACT");
  const [materials, setMaterials] = useState<AddedMaterial[]>([]);
  const [activeInputTab, setActiveInputTab] = useState<"link" | "file" | "text">(initialFiles && initialFiles.length > 0 ? "file" : "link");

  // Inputs
  const [linkInput, setLinkInput] = useState("");
  const [textTitleInput, setTextTitleInput] = useState("");
  const [textContentInput, setTextContentInput] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const createMutation = useCreateMaterialsSession();
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(open && !engines.configuration && !cameraOpen, panelRef, onClose);

  // Reset modal state on close/open or load initialFiles
  useEffect(() => {
    if (open) {
      setTitle("");
      setLinkInput("");
      setTextTitleInput("");
      setTextContentInput("");
      setErrorMessage(null);

      if (initialFiles && initialFiles.length > 0) {
        const converted = initialFiles.map((file) => {
          const isImg = file.type.startsWith("image/");
          const isPdf = file.type === "application/pdf" || file.name.endsWith(".pdf");
          return {
            id: Math.random().toString(36).substring(7),
            doc_type: (isImg ? "image" : isPdf ? "pdf" : "text") as any,
            title: file.name,
            content: `[Arquivo: ${file.name}]`,
            size_label: `${Math.round(file.size / 1024)} KB`,
            rawFile: file,
          };
        });
        setMaterials(converted);
        setActiveInputTab("file");
      } else {
        setMaterials([]);
      }
    }
  }, [open, initialFiles]);

  // Support pasting images or links anywhere in the modal
  useEffect(() => {
    if (!open) return;
    const handlePaste = (e: ClipboardEvent) => {
      const clipboardData = e.clipboardData;
      if (!clipboardData) return;

      // Check for image
      const items = clipboardData.items;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const file = items[i].getAsFile();
          if (file) {
            addMaterial({
              id: Math.random().toString(36).substring(7),
              doc_type: "image",
              title: `Print da Área de Transferência (${new Date().toLocaleTimeString()})`,
              content: `[Imagem colada: ${file.name || "print.png"}]`,
              size_label: `${Math.round(file.size / 1024)} KB`,
            });
            return;
          }
        }
      }

      // Check for YouTube / Web link pasted
      const text = clipboardData.getData("text");
      if (text && (text.startsWith("http://") || text.startsWith("https://"))) {
        if (text.includes("youtube.com") || text.includes("youtu.be")) {
          addMaterial({
            id: Math.random().toString(36).substring(7),
            doc_type: "youtube",
            title: `Vídeo do YouTube`,
            content: "",
            url: text.trim(),
            size_label: "Link do YouTube",
          });
        }
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [open]);

  if (!open) return null;

  const addMaterial = (item: AddedMaterial) => {
    setMaterials((prev) => [...prev, item]);
    setErrorMessage(null);
  };

  const removeMaterial = (id: string) => {
    setMaterials((prev) => prev.filter((m) => m.id !== id));
  };

  const handleAddLink = () => {
    const trimmed = linkInput.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
      setErrorMessage("Por favor, insira uma URL válida (iniciando com https:// ou http://)");
      return;
    }

    const isYt = trimmed.includes("youtube.com") || trimmed.includes("youtu.be");
    addMaterial({
      id: Math.random().toString(36).substring(7),
      doc_type: isYt ? "youtube" : "url",
      title: isYt ? "Vídeo do YouTube" : "Página Web / Artigo",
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
      id: Math.random().toString(36).substring(7),
      doc_type: "text",
      title: textTitleInput.trim() || `Anotação (${new Date().toLocaleTimeString()})`,
      content: trimmedContent,
      size_label: `${trimmedContent.length} caracteres`,
    });

    setTextTitleInput("");
    setTextContentInput("");
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    Array.from(files).forEach((file) => {
      const isImg = file.type.startsWith("image/");
      const isPdf = file.type === "application/pdf" || file.name.endsWith(".pdf");

      addMaterial({
        id: Math.random().toString(36).substring(7),
        doc_type: isImg ? "image" : isPdf ? "pdf" : "text",
        title: file.name,
        content: `[Arquivo: ${file.name}]`,
        size_label: `${Math.round(file.size / 1024)} KB`,
        rawFile: file,
      });
    });

    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleCameraPhoto = (file: File) => {
    addMaterial({
      id: Math.random().toString(36).substring(7),
      doc_type: "image",
      title: file.name || `Foto da Câmera / Lousa (${new Date().toLocaleTimeString()})`,
      content: `[Foto capturada da lousa / projeção: ${file.name}]`,
      size_label: `${Math.round(file.size / 1024)} KB`,
      rawFile: file,
    });
    setCameraOpen(false);
  };

  const handleSynthesize = async (generate: boolean) => {
    const selected = engines.generation?.id;
    const provider = selected === "none" ? undefined : selected;
    if (generate && !provider) return;
    if (materials.length === 0) {
      setErrorMessage("Adicione pelo menos um material (vídeo, link, PDF, anotação ou foto) para gerar a síntese.");
      return;
    }

    setIsProcessing(true);
    setErrorMessage(null);

    const textAndLinkMaterials: MaterialItemInput[] = materials
      .filter((m) => !m.rawFile)
      .map((m) => ({
        doc_type: m.doc_type,
        title: m.title,
        content: m.content,
        url: m.url,
      }));

    const rawFiles = materials.map((m) => m.rawFile).filter((f): f is File => Boolean(f));

    try {
      const created = await createMutation.mutateAsync({
        title: title.trim() || undefined,
        summary_style: summaryStyle,
        materials: textAndLinkMaterials,
        auto_generate: false,
        llm_provider: provider,
      });

      if (rawFiles.length > 0) {
        await api.uploadDocumentsBatch(created.id, rawFiles);
      }

      if (generate) {
        // A síntese roda em background depois que os materiais estiverem salvos.
        api.summarize(created.id, { style: summaryStyle, llm_provider: provider }).catch((e) => {
          console.error("Erro ao iniciar síntese em background:", e);
        });
      }

      setIsProcessing(false);
      onClose();
      onCreated(created.id);
    } catch (err: any) {
      setIsProcessing(false);
      setErrorMessage(err?.message || "Ocorreu um erro ao processar os materiais com a IA.");
    }
  };

  return createPortal(
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sessão por documentos e materiais"
        ref={panelRef}
        className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6"
      >
        <div
          className="liquid-veil fixed inset-0"
          onClick={!isProcessing ? onClose : undefined}
          aria-hidden="true"
        />

        <div className="liquid-sheet relative z-10 flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col rounded-3xl border border-line bg-surface p-4 sm:p-6">
          {/* Header */}
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-line">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-accent text-white shadow-soft">
                <BookOpen className="h-6 w-6" />
              </div>
              <div>
                <h3 className="font-serif text-xl font-bold tracking-tight text-ink">
                  {tr("Criar a partir de Documentos")}
                </h3>
                <p className="text-xs text-ink-soft">
                  {tr("Sintetize vídeos do YouTube, links, PDFs, imagens e anotações sem precisar de áudio.")}
                </p>
              </div>
            </div>
            {!isProcessing && (
              <button
                onClick={onClose}
                className="rounded-xl p-2 text-ink-faint hover:bg-surface2 hover:text-ink transition-colors"
                aria-label={tr("Fechar")}
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>

          {/* Body with Scroll */}
          <div className="min-h-0 min-w-0 flex-1 space-y-6 overflow-y-auto py-5 pr-1">
            {/* Título e Estilo */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-ink-soft">
                  {tr("Título da Sessão / Assunto")}
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={tr("Ex.: Relatório trimestral, pauta da reunião ou artigo...")}
                  className="w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-ink-soft">
                  {tr("Estilo de Síntese")}
                </label>
                <Select
                  value={summaryStyle}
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

            {/* Input Hub Selector */}
            <div className="rounded-2xl border border-line bg-surface2/60 p-4 space-y-4 shadow-soft">
              <div className="grid grid-cols-3 gap-1 border-b border-line/60 pb-3 sm:flex sm:gap-2">
                <button
                  type="button"
                  onClick={() => setActiveInputTab("link")}
                  className={cn(
                    "liquid-control flex min-h-11 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl px-1 py-2 text-center text-[11px] font-semibold leading-tight sm:flex-row sm:px-3 sm:text-xs",
                    activeInputTab === "link"
                      ? "bg-accent text-white shadow-soft"
                      : "bg-surface text-ink-soft hover:text-ink",
                  )}
                >
                  <Youtube className="h-3.5 w-3.5" />
                  YouTube / Link Web
                </button>
                <button
                  type="button"
                  onClick={() => setActiveInputTab("file")}
                  className={cn(
                    "liquid-control flex min-h-11 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl px-1 py-2 text-center text-[11px] font-semibold leading-tight sm:flex-row sm:px-3 sm:text-xs",
                    activeInputTab === "file"
                      ? "bg-accent text-white shadow-soft"
                      : "bg-surface text-ink-soft hover:text-ink",
                  )}
                >
                  <FileText className="h-3.5 w-3.5" />
                  {tr("Documentos & PDFs")}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveInputTab("text")}
                  className={cn(
                    "liquid-control flex min-h-11 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl px-1 py-2 text-center text-[11px] font-semibold leading-tight sm:flex-row sm:px-3 sm:text-xs",
                    activeInputTab === "text"
                      ? "bg-accent text-white shadow-soft"
                      : "bg-surface text-ink-soft hover:text-ink",
                  )}
                >
                  <FileCode className="h-3.5 w-3.5" />
                  {tr("Texto / Anotações")}
                </button>
              </div>

              {/* Tab 1: YouTube / Web Link */}
              {activeInputTab === "link" && (
                <div className="space-y-3 animate-fade-in">
                  <p className="text-[11px] text-ink-soft">
                    {tr("Cole o link de um vídeo do YouTube ou página da internet:")}
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={linkInput}
                      onChange={(e) => setLinkInput(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleAddLink()}
                      placeholder="https://www.youtube.com/watch?v=... ou https://artigo.com/..."
                      className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3.5 py-2 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={handleAddLink}
                      className="shrink-0 text-xs font-semibold"
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" />
                      {tr("Adicionar")}
                    </Button>
                  </div>
                </div>
              )}

              {/* Tab 2: Document Upload & Camera */}
              {activeInputTab === "file" && (
                <div className="space-y-3 animate-fade-in">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="*/*"
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-accent/40 bg-surface p-4 text-center hover:border-accent hover:bg-accent-soft/20 transition-all cursor-pointer"
                    >
                      <UploadCloud className="h-5 w-5 text-accent-ink" />
                      <span className="text-xs font-bold text-ink">{tr("Selecionar Arquivos")}</span>
                      <span className="text-[10px] text-ink-faint">PDF, DOCX, TXT, MD, Imagens</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCameraOpen(true)}
                      className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-line bg-surface p-4 text-center hover:border-accent hover:bg-accent-soft/20 transition-all cursor-pointer"
                    >
                      <Camera className="h-5 w-5 text-emerald-500" />
                      <span className="text-xs font-bold text-ink">{tr("Tirar Foto da Lousa")}</span>
                      <span className="text-[10px] text-ink-faint">{tr("Câmera do Celular / Webcam")}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Tab 3: Text & Notes */}
              {activeInputTab === "text" && (
                <div className="space-y-3 animate-fade-in">
                  <input
                    type="text"
                    value={textTitleInput}
                    onChange={(e) => setTextTitleInput(e.target.value)}
                    placeholder={tr("Título da anotação (opcional)")}
                    className="w-full rounded-xl border border-line bg-surface px-3.5 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                  />
                  <textarea
                    rows={4}
                    value={textContentInput}
                    onChange={(e) => setTextContentInput(e.target.value)}
                    placeholder="Cole ou digite aqui seu texto, trechos de livros, ementa ou anotações..."
                    className="w-full rounded-xl border border-line bg-surface p-3 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleAddText}
                    disabled={!textContentInput.trim()}
                    className="text-xs font-semibold"
                  >
                    <Plus className="h-3.5 w-3.5 mr-1" />
                    {tr("Adicionar Anotação")}
                  </Button>
                </div>
              )}
            </div>

            {/* Added Materials List */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-ink-soft">
                  {tr("Materiais Adicionados (")}{materials.length})
                </h4>
                <span className="text-[10px] text-ink-faint">
                  A IA integrará todas as fontes conjuntamente
                </span>
              </div>

              {materials.length === 0 ? (
                <div className="rounded-2xl border-2 border-dashed border-line bg-surface2/40 p-6 text-center text-ink-faint text-xs">
                  Nenhum material adicionado ainda. Adicione links do YouTube, PDFs ou anotações acima.
                </div>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {materials.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3 shadow-soft text-xs animate-fade-in"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={cn(
                            "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white font-bold",
                            m.doc_type === "youtube"
                              ? "bg-red-500"
                              : m.doc_type === "url"
                              ? "bg-sky-500"
                              : m.doc_type === "image"
                              ? "bg-emerald-500"
                              : m.doc_type === "pdf"
                              ? "bg-purple-500"
                              : "bg-amber-500",
                          )}
                        >
                          {m.doc_type === "youtube" ? (
                            <Youtube className="h-4 w-4" />
                          ) : m.doc_type === "url" ? (
                            <Globe className="h-4 w-4" />
                          ) : m.doc_type === "image" ? (
                            <Camera className="h-4 w-4" />
                          ) : (
                            <FileText className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold text-ink truncate">{m.title}</p>
                          <p className="text-[10px] text-ink-faint truncate">
                            {m.url || m.size_label || `${m.content.slice(0, 40)}…`}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => removeMaterial(m.id)}
                        className="rounded-lg p-1.5 text-ink-faint hover:bg-danger-bg/20 hover:text-danger-fg transition-colors"
                        title={tr("Remover")}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Error Display */}
            {errorMessage && (
              <div className="rounded-xl border border-danger-line bg-danger-bg/20 p-3 text-xs text-danger-fg">
                {errorMessage}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-line">
            <p className="text-[11px] text-ink-faint">
              {materials.length} material(is) selecionado(s)
            </p>
            <div className="flex w-full flex-wrap-reverse items-center gap-2.5 xs:flex-nowrap sm:w-auto">
              <Button
                variant="ghost"
                size="sm"
                onClick={onClose}
                disabled={isProcessing}
                className="w-full sm:w-auto text-xs"
              >
                {tr("Cancelar")}
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={() => void handleSynthesize(Boolean(engines.generation))}
                loading={isProcessing}
                disabled={materials.length === 0 || engines.settings.isPending}
                className="w-full whitespace-normal px-3 text-xs font-semibold shadow-soft sm:w-auto sm:px-6"
              >
                <Sparkles className="h-4 w-4 mr-1.5" />
                {engines.generation ? tr("Sintetizar Materiais com IA") : tr("Salvar como Rascunho")}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <EngineConfigurationDialog engines={engines} />
      {/* Camera Capture Modal */}
      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={handleCameraPhoto}
      />
    </>,
    document.body,
  );
}
