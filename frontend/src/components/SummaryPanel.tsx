import { tr, useUiLanguage } from "@/lib/ui-language";
import { Children, cloneElement, isValidElement, memo, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  BookOpen,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  Download,
  ExternalLink,
  FileCode,
  FileText,
  MessageSquareHeart,
  Printer,
  Sparkles,
  Wand2,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { useExportNotion, useSummarizeRecording } from "@/hooks/queries";
import { api } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { CancelSummaryButton, ElapsedClock, IndeterminateBar } from "./SummarizingIndicator";
import { SUMMARY_STYLES } from "./SummaryStyleSelector";
import { ReconfigureSummaryModal } from "./ReconfigureSummaryModal";
import { RecordingChatDrawer } from "./RecordingChatDrawer";
import { formatCost } from "@/lib/format";
import { normalizeMathMarkdown } from "@/lib/math";
import { Button } from "./ui/button";
import { cn } from "@/lib/utils";
import type { Recording } from "@/types";

const TIMESTAMP_TOKEN_RE = /\[(\d{1,2}:\d{2}(?::\d{2})?)\]/g;

function parseTimestampToSeconds(label: string): number {
  const parts = label.split(":").map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return parts[0] * 60 + parts[1];
}

function seekMainPlayer(seconds: number) {
  const audio =
    document.querySelector<HTMLAudioElement>('audio[data-player="main-recording-player"]') ||
    document.querySelector<HTMLAudioElement>("audio");
  if (audio && Number.isFinite(seconds)) {
    audio.currentTime = seconds;
    void audio.play().catch(() => undefined);
  }
}

function renderWithClickableTimestamps(node: ReactNode): ReactNode {
  return Children.map(node, (child, idx) => {
    if (typeof child === "string") {
      if (!child.includes("[") || !TIMESTAMP_TOKEN_RE.test(child)) {
        TIMESTAMP_TOKEN_RE.lastIndex = 0;
        return child;
      }
      TIMESTAMP_TOKEN_RE.lastIndex = 0;
      const parts: ReactNode[] = [];
      let lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = TIMESTAMP_TOKEN_RE.exec(child)) !== null) {
        if (match.index > lastIndex) {
          parts.push(child.slice(lastIndex, match.index));
        }
        const label = match[1];
        const secs = parseTimestampToSeconds(label);
        parts.push(
          <button
            key={`ts-${idx}-${match.index}`}
            type="button"
            onClick={() => seekMainPlayer(secs)}
            title={tr("Pular áudio para este instante")}
            className="mx-0.5 inline-flex items-center gap-0.5 rounded-md border border-accent/25 bg-accent-soft/60 px-1.5 py-0.5 align-baseline font-mono text-[11px] font-semibold leading-none text-accent-ink transition-colors hover:bg-accent hover:text-white no-print"
          >
            <Clock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
            {label}
          </button>,
        );
        lastIndex = match.index + match[0].length;
      }
      if (lastIndex < child.length) {
        parts.push(child.slice(lastIndex));
      }
      return parts;
    }
    if (isValidElement<{ children?: ReactNode }>(child) && child.props?.children) {
      if (child.type === "code" || child.type === "pre") return child;
      return cloneElement(child, undefined, renderWithClickableTimestamps(child.props.children));
    }
    return child;
  });
}

export const SummaryPanel = memo(function SummaryPanel({
  recording,
  initialTranscriptionId,
  onOpenHistory,
  onOpenDocuments,
}: {
  recording: Recording;
  initialTranscriptionId?: string;
  onOpenHistory?: () => void;
  onOpenDocuments?: () => void;
}) {
  useUiLanguage();
  const [reconfigureOpen, setReconfigureOpen] = useState(Boolean(initialTranscriptionId && !recording.summary_markdown));
  const [chatOpen, setChatOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});

  const summarizeMutation = useSummarizeRecording();

  // Reabre o modal se uma nova transcrição chegar sem resumo (evita modal preso/fechado).
  useEffect(() => {
    if (initialTranscriptionId && !recording.summary_markdown) setReconfigureOpen(true);
  }, [initialTranscriptionId, recording.summary_markdown]);

  const activeSv = (recording.summary_versions ?? []).find(
    (sv) => sv.id === recording.active_summary_id,
  );
  const transcriptions = recording.transcription_versions ?? [];

  const markdown = recording.summary_markdown;
  const currentStyleMeta =
    SUMMARY_STYLES.find((s) => s.id === (recording.summary_style || "ABSTRACT")) ||
    SUMMARY_STYLES[0];

  const sourceTv = transcriptions.find(
    (t) => t.id === (activeSv?.transcription_version_id || recording.active_transcription_id),
  );

  const docsCount = recording.documents?.length ?? recording.documents_count ?? 0;

  // Normalize markdown to support all LaTeX formats ($...$, $$...$$, \[...\], \(...\), bare commands)
  const normalizedMarkdown = useMemo(
    () => normalizeMathMarkdown(markdown),
    [markdown],
  );

  const customMarkdownComponents = useMemo(
    () => ({
      code({ node, inline, className, children, ...props }: any) {
        const match = /language-(\w+)/.exec(className || "");
        const codeString = String(children).replace(/\n$/, "");
        if (inline) {
          return (
            <code
              className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[13px] text-ink-deep font-semibold"
              {...props}
            >
              {children}
            </code>
          );
        }
        return <CodeBlock language={match ? match[1] : undefined} code={codeString} />;
      },
      table({ children }: any) {
        return (
          <div className="my-5 overflow-x-auto rounded-2xl border border-line bg-surface shadow-sm">
            <table className="w-full text-left text-[13.5px] border-collapse">{children}</table>
          </div>
        );
      },
      th({ children }: any) {
        return (
          <th className="border-b border-line bg-surface2/90 px-4 py-2.5 text-xs font-bold uppercase tracking-wide text-ink">
            {children}
          </th>
        );
      },
      td({ children }: any) {
        return (
          <td className="border-b border-line/50 px-4 py-2.5 text-ink/90 align-top">
            {renderWithClickableTimestamps(children)}
          </td>
        );
      },
      p({ children }: any) {
        return <p>{renderWithClickableTimestamps(children)}</p>;
      },
      li({ children }: any) {
        return <li>{renderWithClickableTimestamps(children)}</li>;
      },
      blockquote({ children }: any) {
        return (
          <blockquote className="my-4 rounded-2xl border border-accent/25 border-l-4 border-l-accent bg-accent-soft/35 px-4 py-3 text-ink shadow-sm">
            {renderWithClickableTimestamps(children)}
          </blockquote>
        );
      },
    }),
    [],
  );

  const renderedMarkdown = useMemo(
    () => (
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={customMarkdownComponents}
      >
        {normalizedMarkdown}
      </ReactMarkdown>
    ),
    [normalizedMarkdown, customMarkdownComponents],
  );

  const handleCopySummary = async () => {
    if (!markdown) return;
    try {
      setCopyError("");
      await copyText(markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { setCopyError("Não foi possível copiar. Tente baixar o resumo em Markdown."); }
  };

  const handleDownloadMarkdown = () => {
    if (!markdown) return;
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${recording.title || "resumo"}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const toggleCheckItem = (idx: number) => {
    setCheckedItems((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const wordCount = useMemo(() => {
    return markdown ? markdown.split(/\s+/).filter(Boolean).length : 0;
  }, [markdown]);

  const readTimeMin = Math.max(1, Math.ceil(wordCount / 200));

  const isSummarizing = (recording.status || "").toUpperCase() === "SUMMARIZING" || summarizeMutation.isPending;

  // Regeneração em andamento: mantém o resumo atual visível + banner (não apaga a tela).

  if (!markdown) {
    if (isSummarizing) {
      return <SummaryGeneratingLoader style={recording.summary_style} recordingId={recording.id} />;
    }
    return (
      <>
        <SummaryMissing
          recording={recording}
          onOpenReconfigure={() => setReconfigureOpen(true)}
          isLoading={summarizeMutation.isPending}
          isSummarizing={isSummarizing}
        />
        <ReconfigureSummaryModal
          open={reconfigureOpen}
          onClose={() => setReconfigureOpen(false)}
          recording={recording}
          initialTranscriptionId={initialTranscriptionId}
        />
      </>
    );
  }

  return (
    <div className="space-y-4">
      {copyError && <p role="alert" className="text-sm text-danger-fg">{copyError}</p>}
      {/* Banner de geração em segundo plano se já existir um resumo anterior */}
      {isSummarizing && (
        <div className="rounded-2xl border border-accent/40 bg-accent-soft/40 p-4 flex items-center gap-3.5 shadow-soft animate-pulse">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-soft animate-spin">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-ink">
              Gerando nova versão do resumo ({currentStyleMeta.title})...
            </p>
            <p className="text-[11px] text-ink-soft">
              Você pode continuar lendo o resumo atual. Assim que o processamento for concluído, os dados atualizarão automaticamente em tempo real.
            </p>
            <div className="mt-1.5 flex items-center gap-3 text-[11px] text-ink-faint">
              <ElapsedClock />
            </div>
          </div>
          <CancelSummaryButton recordingId={recording.id} />
        </div>
      )}

      {/* Controles de estilo e contexto */}
      <div className="liquid-surface no-print flex flex-col justify-between gap-2.5 rounded-2xl border border-line bg-surface p-3 sm:flex-row sm:items-center sm:gap-3 sm:px-4 sm:py-3">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent/15 text-accent-ink shrink-0">
            <Sparkles className="h-4 w-4" />
          </span>
          <span className="text-xs sm:text-[13px] font-semibold text-ink">
            {currentStyleMeta.title}
          </span>
          <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[9.5px] sm:text-[10px] text-ink-faint">
            {currentStyleMeta.badge}
          </span>
          {activeSv && (
            <span className="rounded-lg bg-surface2 px-2 py-0.5 font-mono text-[11px] sm:text-xs font-bold text-ink">
              v{activeSv.version_number}
            </span>
          )}
          {sourceTv && (
            <span className="rounded bg-accent/10 px-2 py-0.5 text-[9.5px] sm:text-[10px] font-medium text-accent-ink">
              Áudio v{sourceTv.version_number}
            </span>
          )}
          {docsCount > 0 && (
            <button
              type="button"
              onClick={onOpenDocuments}
              className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-2 py-0.5 text-[9.5px] sm:text-[10px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 transition-colors"
              title="Ver documentos anexos usados como contexto"
            >
              <span>📎 {docsCount} anexo(s)</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          {recording.summary_versions && recording.summary_versions.length > 1 && (
            <Button
              variant="surface"
              size="sm"
              onClick={onOpenHistory}
              className="text-xs text-ink-soft h-8 sm:h-9"
            >
              Versões ({recording.summary_versions.length})
            </Button>
          )}
          <Button
            variant="surface"
            size="sm"
            onClick={() => setReconfigureOpen(true)}
            className="text-xs font-semibold text-accent-ink border-accent/30 hover:bg-accent/10 h-8 sm:h-9"
            title="Reconfigurar modelo, documentos e observações para gerar novo resumo"
          >
            <Wand2 className="h-3.5 w-3.5 mr-1" />
            Novo Resumo
          </Button>
        </div>
      </div>

      {/* Modal de Reconfiguração do Resumo */}
      <ReconfigureSummaryModal
        open={reconfigureOpen}
        onClose={() => setReconfigureOpen(false)}
        recording={recording}
        initialTranscriptionId={initialTranscriptionId}
      />

      {/* folha do documento */}
      <section
        aria-label={tr("Conteúdo do Resumo")}
        className="min-w-0 space-y-5 rounded-2xl border border-line bg-surface p-4 sm:space-y-6 sm:p-8 shadow-soft"
      >
        <header className="flex flex-col gap-3.5 sm:gap-4 border-b border-line pb-4 sm:pb-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-accent/12 px-2.5 py-0.5 font-mono text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-accent-ink">
                {tr(currentStyleMeta.title)} · {tr(currentStyleMeta.badge)}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5 text-[11px] text-ink-soft">
                <BookOpen className="h-3 w-3 text-ink-faint" aria-hidden="true" />
                {wordCount} {tr("palavras")} · ~{readTimeMin} min
              </span>
              {recording.action_items && recording.action_items.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckSquare className="h-3 w-3" aria-hidden="true" />
                  {recording.action_items.length} {tr("ações")}
                </span>
              )}
            </div>
            <h2 className="font-serif text-2xl font-semibold tracking-tight text-ink sm:text-[1.9rem] leading-snug">
              {recording.title}
            </h2>
          </div>

          {/* Quick Actions: Chat IA, Copiar & Baixar */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 no-print pt-0.5">
            <Button
              variant="primary"
              size="sm"
              onClick={() => setChatOpen(true)}
              className="text-xs shadow-soft font-semibold min-h-[38px] sm:min-h-[36px] flex-1 sm:flex-initial justify-center"
              title={tr("Abrir Assistente para tirar dúvidas sobre esta gravação")}
            >
              <MessageSquareHeart className="h-4 w-4 mr-1.5" />
              {tr("Assistente")}
            </Button>
            <Button
              variant="surface"
              size="sm"
              onClick={handleCopySummary}
              className="text-xs min-h-[38px] sm:min-h-[36px]"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{tr("Copiado!")}</span>
                </>
              ) : (
                tr("Copiar")
              )}
            </Button>
            <Button
              variant="surface"
              size="sm"
              onClick={handleDownloadMarkdown}
              className="text-xs min-h-[38px] sm:min-h-[36px]"
              title={tr("Baixar resumo como arquivo Markdown (.md)")}
            >
              <Download className="h-3.5 w-3.5 mr-1 text-ink-faint" />
              .md
            </Button>
            <Button
              variant="surface"
              size="sm"
              onClick={handlePrintPdf}
              className="text-xs min-h-[38px] sm:min-h-[36px]"
              title={tr("Salvar ou imprimir como documento PDF")}
            >
              <Printer className="h-3.5 w-3.5 mr-1 text-accent-ink" />
              PDF
            </Button>
            {recording.llm_cost_usd != null && (
              <span
                className="hidden md:inline rounded-lg bg-subtle px-2 py-1 font-mono text-[11px] text-ink-faint"
                title={tr("Custo estimado da chamada ao modelo LLM")}
              >
                ≈ {formatCost(recording.llm_cost_usd)}
              </span>
            )}
          </div>
        </header>

        {/* markdown rendered with math / LaTeX */}
        <div className="summary-markdown-content max-w-none font-sans">
          {renderedMarkdown}
        </div>

        {/* interactive action items */}
        {recording.action_items && recording.action_items.length > 0 && (() => {
          const totalItems = recording.action_items.length;
          const doneItems = recording.action_items.reduce(
            (acc, _item, idx) => acc + (checkedItems[idx] ? 1 : 0),
            0,
          );
          const pct = Math.round((doneItems / totalItems) * 100);
          return (
          <div className="mt-6 sm:mt-8 rounded-2xl border border-line bg-surface2/60 p-4 sm:p-5 shadow-sm space-y-3">
            <div className="space-y-2">
              <h3 className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold uppercase tracking-wider text-ink-soft">
                <span className="flex items-center gap-2">
                  <CheckSquare className="h-4 w-4 text-accent-ink" />
                  {tr("Itens de Ação & Tarefas")} ({totalItems})
                </span>
                <span className="font-mono text-[11px] font-semibold text-accent-ink no-print">
                  {doneItems}/{totalItems} {tr("concluídas")}
                </span>
              </h3>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-subtle no-print">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
            <ul className="space-y-1.5 sm:space-y-2">
              {recording.action_items.map((item, idx) => {
                const isChecked = Boolean(checkedItems[idx]);
                return (
                  <li
                    key={idx}
                    onClick={() => toggleCheckItem(idx)}
                    className={cn(
                      "flex items-start gap-3 rounded-xl p-2.5 cursor-pointer transition-colors select-none",
                      isChecked
                        ? "bg-accent/5 text-ink-faint line-through"
                        : "bg-surface/60 hover:bg-surface text-ink",
                    )}
                  >
                    <button
                      type="button"
                      aria-label={isChecked ? tr("Desmarcar tarefa") : tr("Marcar tarefa como concluída")}
                      className={cn(
                        "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                        isChecked
                          ? "border-accent bg-accent text-white"
                          : "border-line bg-surface text-transparent",
                      )}
                    >
                      <Check className="h-3 w-3" />
                    </button>
                    <span className="flex-1 text-[13.5px] leading-snug">{item}</span>
                  </li>
                );
              })}
            </ul>
          </div>
          );
        })()}
      </section>

      {/* exportação */}
      <ExportPanel recording={recording} onPrintPdf={handlePrintPdf} />

      <RecordingChatDrawer
        recording={recording}
        open={chatOpen}
        onClose={() => setChatOpen(false)}
      />
    </div>
  );
});

function CodeBlock({ language, code }: { language?: string; code: string }) {
  useUiLanguage();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");

  const handleCopy = async () => {
    setCopyError("");
    try {
      await copyText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { setCopyError(tr("Não foi possível copiar este trecho.")); }
  };

  return (
    <div className="relative my-4 rounded-2xl border border-line bg-surface2/90 overflow-hidden shadow-soft not-prose">
      <div className="flex items-center justify-between px-4 py-2 border-b border-line bg-surface text-xs text-ink-faint font-mono">
        <span className="font-semibold text-accent-ink">{language || "código"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1 text-[11px] text-ink-soft hover:text-ink transition-colors p-1"
          title={tr("Copiar trecho de código")}
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <FileCode className="h-3.5 w-3.5" />}
          <span>{copied ? tr("Copiado!") : tr("Copiar")}</span>
        </button>
      </div>
      <pre className="p-4 overflow-x-auto font-mono text-[13px] leading-relaxed text-ink">
        <code>{code}</code>
      </pre>
      {copyError && <p role="alert" className="px-4 pb-3 text-xs text-danger-fg">{copyError}</p>}
    </div>
  );
}

function SummaryMissing({
  recording,
  onOpenReconfigure,
  isLoading,
  isSummarizing,
}: {
  recording: Recording;
  onOpenReconfigure: () => void;
  isLoading?: boolean;
  isSummarizing?: boolean;
}) {
  useUiLanguage();
  const msg = recording.summary_error_message;

  if (isSummarizing) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 rounded-3xl border-2 border-dashed border-accent/60 bg-accent-soft/30 p-8 sm:p-12 text-center animate-pulse">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-white shadow-soft animate-spin">
          <Sparkles className="h-7 w-7" />
        </div>
        <div className="max-w-md space-y-2">
          <h3 className="text-lg font-bold text-ink">
            {tr("Sintetizando Resumo Analítico...")}
          </h3>
          <p className="text-xs sm:text-sm text-ink-soft leading-relaxed">
            {tr("O modelo está processando o conteúdo e documentos de apoio. Assim que concluir, o resumo estruturado aparecerá aqui em tempo real.")}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 rounded-3xl border-2 border-dashed border-accent/40 bg-accent-soft/20 p-6 sm:p-8 text-center animate-fade-in">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-white shadow-soft">
        <Sparkles className="h-7 w-7" />
      </div>

      <div className="max-w-md mx-auto space-y-1.5">
        <h3 className="text-lg font-bold text-ink">
          {tr("Pronto para Gerar o Resumo Inteligente")}
        </h3>
        <p className="text-xs sm:text-sm text-ink-soft leading-relaxed">
          {tr("Configure os documentos de apoio, o modelo analítico e gere o resumo com suporte total a fórmulas matemáticas e códigos.")}
        </p>
        {msg && (
          <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-300 bg-amber-500/10 rounded-lg p-2.5">
            {msg}
          </p>
        )}
      </div>

      <div className="flex flex-col sm:flex-row justify-center gap-2">
        <Button
          variant="primary"
          size="lg"
          onClick={onOpenReconfigure}
          loading={isLoading}
          className="shadow-depth font-bold"
        >
          <Wand2 className="h-4 w-4 mr-2" />
          {tr("Configurar e Gerar Resumo")}
        </Button>
        {msg && (
          <Button
            variant="surface"
            size="lg"
            onClick={() => window.dispatchEvent(new Event("hinoter:open-settings"))}
            className="font-semibold"
          >
            {tr("Abrir Configurações")}
          </Button>
        )}
      </div>
    </div>
  );
}

function ExportPanel({
  recording,
  onPrintPdf,
}: {
  recording: Recording;
  onPrintPdf: () => void;
}) {
  useUiLanguage();
  const exportMutation = useExportNotion();
  const exporting = exportMutation.isPending;

  return (
    <div className="space-y-4 rounded-3xl border border-line bg-surface p-5 sm:p-6 shadow-soft no-print">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-bold uppercase tracking-wider text-ink-soft">
          {tr("Exportações & Downloads")}
        </h3>
        {recording.notion_page_url && (
          <a
            href={recording.notion_page_url}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-xs font-medium text-accent-ink hover:underline"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            <span>{tr("Página no Notion")}</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
        {/* Baixar Markdown */}
        <button
          type="button"
          onClick={() => {
            const blob = new Blob([recording.summary_markdown || ""], {
              type: "text/markdown;charset=utf-8",
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `${recording.title || "resumo"}.md`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
          }}
          className="flex items-center gap-2.5 rounded-xl border border-line bg-surface2 p-3 text-left hover:border-accent hover:bg-accent-soft/30 transition-all text-xs font-medium text-ink"
        >
          <FileText className="h-4 w-4 text-accent-ink shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-bold">{tr("Baixar .MD")}</p>
            <p className="text-[10px] text-ink-faint">{tr("Markdown com LaTeX nativo")}</p>
          </div>
        </button>

        {/* Salvar como PDF */}
        <button
          type="button"
          onClick={onPrintPdf}
          className="flex items-center gap-2.5 rounded-xl border border-line bg-surface2 p-3 text-left hover:border-accent hover:bg-accent-soft/30 transition-all text-xs font-medium text-ink"
        >
          <Printer className="h-4 w-4 text-accent-ink shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-bold">{tr("Salvar como PDF")}</p>
            <p className="text-[10px] text-ink-faint">{tr("Fórmulas renderizadas com KaTeX")}</p>
          </div>
        </button>

        {/* Baixar Legendas SRT */}
        <a
          href={api.exportSrtUrl(recording.id)}
          download={`${recording.title || "transcricao"}.srt`}
          className="flex items-center gap-2.5 rounded-xl border border-line bg-surface2 p-3 text-left hover:border-accent hover:bg-accent-soft/30 transition-all text-xs font-medium text-ink"
        >
          <FileCode className="h-4 w-4 text-emerald-500 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-bold">{tr("Legendas .SRT")}</p>
            <p className="text-[10px] text-ink-faint">{tr("Sincronizado para YouTube / VLC")}</p>
          </div>
        </a>

        {/* Baixar Legendas VTT */}
        <a
          href={api.exportVttUrl(recording.id)}
          download={`${recording.title || "transcricao"}.vtt`}
          className="flex items-center gap-2.5 rounded-xl border border-line bg-surface2 p-3 text-left hover:border-accent hover:bg-accent-soft/30 transition-all text-xs font-medium text-ink"
        >
          <Download className="h-4 w-4 text-sky-500 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-bold">{tr("Legendas .VTT")}</p>
            <p className="text-[10px] text-ink-faint">{tr("Padrão WebVTT para navegadores")}</p>
          </div>
        </a>

        {/* Pacote completo (resumo + tarefas + transcrição) */}
        <a
          href={api.exportMarkdownUrl(recording.id)}
          download
          className="flex items-center gap-2.5 rounded-xl border border-line bg-surface2 p-3 text-left hover:border-accent hover:bg-accent-soft/30 transition-all text-xs font-medium text-ink"
        >
          <Download className="h-4 w-4 text-violet-500 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-bold">{tr("Pacote .MD")}</p>
            <p className="text-[10px] text-ink-faint">{tr("Resumo + tarefas + transcrição")}</p>
          </div>
        </a>

        {/* Obsidian */}
        <a
          href={api.exportMarkdownUrl(recording.id, true)}
          download
          className="flex items-center gap-2.5 rounded-xl border border-line bg-surface2 p-3 text-left hover:border-accent hover:bg-accent-soft/30 transition-all text-xs font-medium text-ink"
        >
          <Download className="h-4 w-4 text-indigo-500 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-bold">{tr("Obsidian .MD")}</p>
            <p className="text-[10px] text-ink-faint">{tr("Com front-matter e tags")}</p>
          </div>
        </a>

        {/* Anki */}
        <a
          href={api.exportAnkiUrl(recording.id)}
          download
          className="flex items-center gap-2.5 rounded-xl border border-line bg-surface2 p-3 text-left hover:border-accent hover:bg-accent-soft/30 transition-all text-xs font-medium text-ink"
        >
          <Download className="h-4 w-4 text-amber-500 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-bold">{tr("Flashcards Anki")}</p>
            <p className="text-[10px] text-ink-faint">{tr("Conceitos e tarefas (.txt)")}</p>
          </div>
        </a>
      </div>

      {/* Notion Export */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-line/60">
        <div className="space-y-0.5">
          <p className="text-xs font-semibold text-ink">
            {tr("Sincronizar com Notion")}
          </p>
          <p className="text-[10px] sm:text-[11px] text-ink-faint">
            {tr("Envia o resumo e tarefas para seu workspace no Notion.")}
          </p>
        </div>
        <Button
          variant="surface"
          size="sm"
          onClick={() => exportMutation.mutate(recording.id)}
          loading={exporting}
          disabled={exporting}
          className="justify-center font-medium text-xs"
        >
          {!exporting && <ExternalLink className="h-3 w-3 mr-1" />}
          {tr("Exportar para o Notion")}
        </Button>
      </div>
    </div>
  );
}

function SummaryGeneratingLoader({ style, recordingId }: { style?: string; recordingId?: string }) {
  useUiLanguage();
  const [stepIndex, setStepIndex] = useState(0);
  const steps = [
    tr("Conectando ao modelo de inteligência artificial…"),
    tr("Analisando transcrição e documentos contextuais…"),
    tr("Estruturando seções e refinando pontos essenciais…"),
    tr("Formatando equações matemáticas (LaTeX) e códigos…"),
    tr("Extraindo itens de ação e deliberações-chave…"),
    tr("Finalizando formatação do resumo em Markdown…"),
  ];

  useEffect(() => {
    const timer = setInterval(() => {
      setStepIndex((i) => (i < steps.length - 1 ? i + 1 : i));
    }, 3000);
    return () => clearInterval(timer);
  }, [steps.length]);

  const styleMeta = SUMMARY_STYLES.find((s) => s.id === style) || SUMMARY_STYLES[0];

  return (
    <div className="flex flex-col items-center justify-center rounded-3xl border border-accent/40 bg-accent-soft/30 p-8 sm:p-12 text-center shadow-soft animate-fade-in space-y-6 my-4">
      <div className="relative flex h-16 w-16 items-center justify-center">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-3xl bg-accent opacity-30" />
        <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-white shadow-soft">
          <Sparkles className="h-7 w-7 animate-pulse" />
        </div>
      </div>

      <div className="max-w-md space-y-2">
        <div className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs font-semibold text-accent-ink">
          <Wand2 className="h-3.5 w-3.5 animate-spin" />
          {tr("Gerando Resumo:")}{" "}{styleMeta.title}
        </div>
        <h3 className="text-lg sm:text-xl font-bold text-ink">
          {tr("Processando Conteúdo com IA")}
        </h3>
        <p className="text-xs sm:text-sm text-ink-soft min-h-[22px] transition-all duration-300">
          {steps[stepIndex]}
        </p>
      </div>

      {/* Indeterminado (honesto) + tempo decorrido + cancelar */}
      <div className="w-full max-w-sm">
        <IndeterminateBar />
      </div>

      <div className="flex items-center gap-3 text-[11px] text-ink-faint">
        <ElapsedClock />
        <CancelSummaryButton recordingId={recordingId ?? ""} />
      </div>

      <p className="text-[11px] text-ink-faint">
        {tr("O modelo de IA está sintetizando a transcrição e os anexos.")}
      </p>
    </div>
  );
}
