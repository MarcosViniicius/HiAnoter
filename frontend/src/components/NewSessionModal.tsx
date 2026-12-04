import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  FolderSearch,
  Mic,
  ScrollText,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";
import { tr, useUiLanguage } from "@/lib/ui-language";
import { useFocusTrap } from "@/hooks/useFocusTrap";

export function NewSessionModal({
  open,
  onClose,
  maxUploadMb,
  onRecord,
  onImport,
  onCreateMaterials,
}: {
  open: boolean;
  onClose: () => void;
  maxUploadMb: number;
  onRecord: (transcriptOnly: boolean) => void;
  onImport: (allFiles?: boolean, transcriptOnly?: boolean) => void;
  onCreateMaterials: () => void;
}) {
  useUiLanguage();
  const [transcriptOnly, setTranscriptOnly] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const close = () => {
    setTranscriptOnly(false);
    onClose();
  };
  useFocusTrap(open, panelRef, close);

  if (!open) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tr("Nova sessão")}
      className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center app-modal-overlay"
    >
      <div
        className="liquid-veil fixed inset-0"
        onClick={close}
        aria-hidden="true"
      />

      <div
        ref={panelRef}
        className="app-modal-frame liquid-sheet relative z-10 flex w-full max-w-md flex-col overflow-hidden rounded-3xl border border-line bg-paper"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-ink">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-serif text-lg font-semibold leading-snug tracking-tight text-ink">
                {tr("Nova sessão")}
              </h2>
              <p className="text-xs text-ink-soft">
                {tr("Escolha como deseja começar agora.")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label={tr("Fechar")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ink-faint transition-colors hover:bg-subtle hover:text-ink touch-tap"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 space-y-2.5 overflow-y-auto overscroll-contain p-4 sm:p-5">
          <div role="group" aria-label={tr("Modo da sessão")} className="liquid-segmented grid grid-cols-2 gap-1">
            <button type="button" aria-pressed={!transcriptOnly} onClick={() => setTranscriptOnly(false)}>
              {tr("Sessão completa")}
            </button>
            <button type="button" aria-pressed={transcriptOnly} onClick={() => setTranscriptOnly(true)}>
              <ScrollText className="size-4 shrink-0" aria-hidden="true" />
              {tr("Só transcrever")}
            </button>
          </div>
          {/* 1. Gravar Áudio ao Vivo */}
          <button
            type="button"
            data-tour="record"
            onClick={() => {
              close();
              onRecord(transcriptOnly);
            }}
            className="group flex w-full items-center gap-3.5 rounded-2xl border border-accent-line bg-accent-soft/75 p-4 text-left transition-all hover:border-accent hover:bg-accent-soft touch-tap"
          >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-accent text-white shadow-soft transition-transform group-hover:scale-105">
              <Mic className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm sm:text-[15px] font-semibold text-ink">
                {tr("Gravar Áudio ao Vivo")}
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-ink-soft">
                {tr(transcriptOnly ? "Grave pelo microfone para obter o texto." : "Grave pelo microfone e adicione notas.")}
              </span>
            </span>
            <ArrowUpRight
              className="h-4 w-4 shrink-0 text-accent-ink transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              aria-hidden="true"
            />
          </button>

          {/* 2. Importar Áudio / Vídeo */}
          <div className="overflow-hidden rounded-2xl border border-line bg-surface transition-colors hover:border-accent/50">
            <button
              type="button"
              data-tour="upload"
              onClick={() => {
                close();
                onImport(false, transcriptOnly);
              }}
              className="group flex w-full items-center gap-3.5 p-4 text-left transition-colors hover:bg-surface2/60 touch-tap"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-surface2 text-accent-ink border border-line/70">
                <UploadCloud className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-ink group-hover:text-accent-ink transition-colors">
                  {tr("Importar Áudio / Vídeo")}
                </span>
                <span className="mt-0.5 block text-xs text-ink-soft">
                  {tr("MP3, M4A, WAV e outros · até")} {maxUploadMb} MB
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
            </button>
            <div className="border-t border-line/60 bg-surface2/35 px-4 py-1">
              <button
                type="button"
                onClick={() => {
                  close();
                  onImport(true, transcriptOnly);
                }}
                className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-accent-ink hover:underline underline-offset-4"
              >
                <FolderSearch className="h-3.5 w-3.5" aria-hidden="true" />
                {tr("Procurar em todos os arquivos")}
              </button>
            </div>
          </div>

          {/* 3. Sessão por Documentos */}
          {!transcriptOnly && <button
            type="button"
            data-tour="materials"
            onClick={() => {
              close();
              onCreateMaterials();
            }}
            className="group flex w-full items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 text-left transition-all hover:border-accent/50 hover:bg-surface2/60 touch-tap"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-surface2 text-accent-ink border border-line/70">
              <BookOpen className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink group-hover:text-accent-ink transition-colors">
                {tr("Sessão por Documentos")}
              </span>
              <span className="mt-0.5 block text-xs text-ink-soft">
                {tr("Use PDFs, imagens e anotações.")}
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
          </button>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
