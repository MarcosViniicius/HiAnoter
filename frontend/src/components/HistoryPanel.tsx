import { tr, useUiLanguage } from "@/lib/ui-language";
import { transcriptionEngineLabel } from "@/lib/transcription";
import { TEXT_ENGINES, type PersonalAiProvider } from "@/lib/engine-choices";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  FileText,
  History,
  RotateCcw,
  ScrollText,
  Sparkles,
} from "lucide-react";
import { useRecordingHistory, useSelectVersion } from "@/hooks/queries";
import { Button } from "./ui/button";
import { formatDate, formatDuration, formatCost } from "@/lib/format";
import { SUMMARY_STYLES } from "./SummaryStyleSelector";
import type { Recording } from "@/types";

export function HistoryPanel({
  recording,
  onGenerateSummaryForVersion,
  onOpenTranscribeModal,
}: {
  recording: Recording;
  onGenerateSummaryForVersion?: (transcriptionId: string) => void;
  onOpenTranscribeModal?: () => void;
}) {
  useUiLanguage();
  const { data: history } = useRecordingHistory(recording.id);
  const selectVersion = useSelectVersion();

  const transcriptions = history?.transcriptions || recording.transcription_versions || [];
  const summaries = history?.summaries || recording.summary_versions || [];

  const handleSetActiveTranscription = (transcriptionId: string) => {
    selectVersion.mutate({
      id: recording.id,
      transcriptionId,
    });
  };

  const handleSetActiveSummary = (summaryId: string) => {
    selectVersion.mutate({
      id: recording.id,
      summaryId,
    });
  };

  return (
    <div className="space-y-8 animate-fade-in">
      {/* Header Info */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line pb-4">
        <div>
          <h3 className="text-base font-semibold text-ink flex items-center gap-2">
            <History className="h-5 w-5 text-accent" />
            {tr("Histórico de Processamentos")}
          </h3>
          <p className="text-xs text-ink-soft mt-0.5">
            {tr("Consulte versões anteriores de transcrições e resumos gerados para este áudio.")}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onOpenTranscribeModal && (
            <Button variant="surface" size="sm" onClick={onOpenTranscribeModal} className="text-xs">
              <RotateCcw className="h-3.5 w-3.5 mr-1" />
              {tr("Transcrever Novamente")}
            </Button>
          )}
        </div>
      </div>

      {/* Grid: Transcrições vs Resumos */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Coluna 1: Transcrições */}
        <div className="min-w-0 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-ink flex items-center gap-1.5">
              <ScrollText className="h-4 w-4 text-accent" />
              {tr("Transcrições (")}{transcriptions.length})
            </h4>
          </div>

          {transcriptions.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface p-4 text-center text-xs text-ink-faint">
              {tr("Nenhuma versão de transcrição registrada.")}
            </div>
          ) : (
            <div className="space-y-3">
              {transcriptions.map((tv) => {
                const isActive = (history?.active_transcription_id || recording.active_transcription_id) === tv.id;
                return (
                  <div
                    key={tv.id}
                    className={`rounded-2xl border p-4 transition-all ${
                      isActive
                        ? "border-accent bg-accent-soft/40 shadow-soft"
                        : "border-line bg-surface hover:border-accent/40"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface2 font-mono text-xs font-bold text-ink">
                          v{tv.version_number}
                        </span>
                        {isActive && (
                          <span className="flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            {tr("Ativa")}
                          </span>
                        )}
                        <span className="rounded-md bg-surface2 px-2 py-0.5 font-mono text-[10px] uppercase text-ink-soft">
                          {tr(transcriptionEngineLabel(tv.engine))}
                        </span>
                      </div>

                      <span className="text-[11px] text-ink-faint flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {formatDate(tv.created_at)}
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-ink-soft">
                      <span className="flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-ink-faint" />
                        {formatDuration(tv.duration_seconds)}
                      </span>
                      {tv.engine !== "hianoter" && tv.model_name && (
                        <span className="flex min-w-0 items-center gap-1 font-mono text-[11px] [overflow-wrap:anywhere]">
                          <Cpu className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
                          {tv.model_name}
                        </span>
                      )}
                    </div>

                    {tv.raw_transcript && <VersionPreview content={tv.raw_transcript} label={tr("Prévia da transcrição")} />}

                    <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-line/60">
                      {!isActive && (
                        <Button
                          variant="surface"
                          size="sm"
                          onClick={() => handleSetActiveTranscription(tv.id)}
                          loading={selectVersion.isPending}
                          className="text-xs"
                        >
                          {tr("Definir como Ativa")}
                        </Button>
                      )}
                      {onGenerateSummaryForVersion && (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => onGenerateSummaryForVersion(tv.id)}
                          className="text-xs"
                        >
                          <Sparkles className="h-3 w-3 mr-1" />
                          {tr("Gerar Resumo desta Versão")}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Coluna 2: Resumos */}
        <div className="min-w-0 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-ink flex items-center gap-1.5">
              <FileText className="h-4 w-4 text-accent" />
              {tr("Resumos (")}{summaries.length})
            </h4>
          </div>

          {summaries.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface p-4 text-center text-xs text-ink-faint">
              {tr("Nenhum resumo gerado ainda. Clique na aba Resumo para criar o primeiro.")}
            </div>
          ) : (
            <div className="space-y-3">
              {summaries.map((sv) => {
                const isActive = (history?.active_summary_id || recording.active_summary_id) === sv.id;
                const styleObj = SUMMARY_STYLES.find((st) => st.id === sv.style);
                const sourceTv = transcriptions.find((t) => t.id === sv.transcription_version_id);

                return (
                  <div
                    key={sv.id}
                    className={`rounded-2xl border p-4 transition-all ${
                      isActive
                        ? "border-accent bg-accent-soft/40 shadow-soft"
                        : "border-line bg-surface hover:border-accent/40"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface2 font-mono text-xs font-bold text-ink">
                          v{sv.version_number}
                        </span>
                        {isActive && (
                          <span className="flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            {tr("Ativo")}
                          </span>
                        )}
                        <span className="rounded-md bg-surface2 px-2 py-0.5 text-[11px] font-medium text-ink-soft">
                          {tr(styleObj?.title || sv.style)}
                        </span>
                      </div>

                      <span className="text-[11px] text-ink-faint flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {formatDate(sv.created_at)}
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-ink-soft">
                      {sourceTv && (
                        <span className="rounded bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">
                          {tr("Transcrição v")}{sourceTv.version_number}
                        </span>
                      )}
                      {sv.llm_cost_usd != null && (
                        <span className="font-mono text-[11px] text-ink-faint">
                          {formatCost(sv.llm_cost_usd)}
                        </span>
                      )}
                    </div>
                    <div className="mt-2 flex min-w-0 items-start gap-1.5 text-xs text-ink-soft [overflow-wrap:anywhere]">
                      <Cpu className="mt-0.5 size-3.5 shrink-0 text-ink-faint" />
                      <span>
                        {sv.provider === "hianoter" ? tr("API do HiAnoter") :
                          sv.provider ? tr(TEXT_ENGINES[sv.provider as PersonalAiProvider]?.label ?? sv.provider) : tr("API não registrada")}
                        {sv.provider !== "hianoter" && sv.model_name && <span className="block font-mono text-[11px]">{sv.model_name}</span>}
                      </span>
                    </div>
                    {sv.summary_markdown && <VersionPreview content={sv.summary_markdown} label={tr("Prévia do resumo")} markdown />}

                    <div className="mt-3.5 flex items-center justify-end gap-2 pt-2 border-t border-line/60">
                      {!isActive && (
                        <Button
                          variant="surface"
                          size="sm"
                          onClick={() => handleSetActiveSummary(sv.id)}
                          loading={selectVersion.isPending}
                          className="text-xs"
                        >
                          {tr("Definir como Ativo")}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function VersionPreview({ content, label, markdown }: { content: string; label: string; markdown?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group mt-3 rounded-xl border border-line bg-surface2/60">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 text-sm font-semibold text-accent-ink [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      {open && <div tabIndex={0} role="region" aria-label={label}
        className="max-h-[55dvh] overflow-auto overscroll-contain border-t border-line p-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
        {markdown ? <div className="summary-markdown-content"><ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]}>
          {content}
        </ReactMarkdown></div> : <p className="whitespace-pre-wrap">{content}</p>}
      </div>}
    </details>
  );
}
