import { tr, useUiLanguage } from "@/lib/ui-language";
import { useReadingResume } from "@/hooks/useReadingResume";
import { transcriptionEngineLabel } from "@/lib/transcription";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Clock, Copy, MessageSquareText, RotateCcw, Search, Sparkles } from "lucide-react";
import { EmptyState } from "./ui/empty-state";
import { Button } from "./ui/button";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { copyText } from "@/lib/clipboard";
import { findActiveSegment, formatTranscript } from "@/lib/transcript";
import { TranscribeModal } from "./TranscribeModal";
import type { Recording } from "@/types";

export function TranscriptPanel({
  recording,
  onOpenHistory,
}: {
  recording: Recording;
  onOpenHistory?: () => void;
}) {
  useUiLanguage();
  const [transcribeModalOpen, setTranscribeModalOpen] = useState(false);
  const [copied, setCopied] = useState<"plain" | "timestamps" | null>(null);
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const raw = (recording.raw_transcript ?? "").trim();
  const segments = recording.transcript_segments ?? [];
  const hasText = raw.length > 0 || segments.some((s) => (s.text ?? "").trim().length > 0);

  const activeTv = (recording.transcription_versions ?? []).find(
    (tv) => tv.id === recording.active_transcription_id,
  );

  const [visibleCount, setVisibleCount] = useState(150);

  const displayText = useMemo(() => formatTranscript(recording, false), [recording.raw_transcript, recording.transcript_segments]);
  const hasTimestamps = segments.some(
    (segment) => segment.text.trim() && Number.isFinite(segment.start) && segment.start >= 0,
  );

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(null), 2000);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  useEffect(() => {
    setCopied(null);
    setCopyError("");
  }, [recording.id, recording.active_transcription_id]);

  const wordCount = useMemo(() => {
    return displayText ? displayText.split(/\s+/).filter(Boolean).length : 0;
  }, [displayText]);

  const handleCopy = async (withTimestamps: boolean) => {
    const text = formatTranscript(recording, withTimestamps);
    if (!text || copying) return;
    setCopying(true);
    setCopied(null);
    setCopyError("");
    try {
      await copyText(text);
      setCopied(withTimestamps ? "timestamps" : "plain");
    } catch {
      setCopyError(tr("Não foi possível copiar. Tente novamente ou selecione o texto e use a opção Copiar do seu dispositivo."));
    } finally {
      setCopying(false);
    }
  };

  const filteredSegments = useMemo(() => {
    if (!searchQuery.trim()) return segments;
    const q = searchQuery.toLowerCase();
    return segments.filter((s) => (s.text || "").toLowerCase().includes(q));
  }, [segments, searchQuery]);

  const visibleSegments = useMemo(() => {
    if (searchQuery.trim()) return filteredSegments;
    return filteredSegments.slice(0, visibleCount);
  }, [filteredSegments, visibleCount, searchQuery]);

  // Acompanha o áudio para destacar o trecho que está tocando
  const [activeIndex, setActiveIndex] = useState(-1);
  const playingRef = useRef(false);
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const plainText = useRef<HTMLParagraphElement>(null);
  const reading = useReadingResume(`${recording.id}:${recording.active_transcription_id ?? "legacy"}`, rowRefs, plainText,
    Boolean(searchQuery.trim()), (index) => setVisibleCount((current) => Math.max(current, index + 25)));

  useEffect(() => {
    const audio = document.querySelector<HTMLAudioElement>(
      'audio[data-player="main-recording-player"]',
    );
    if (!audio) return;
    const onTime = () => {
      playingRef.current = !audio.paused;
      setActiveIndex(findActiveSegment(segments, audio.currentTime));
    };
    audio.addEventListener("timeupdate", onTime);
    onTime();
    return () => audio.removeEventListener("timeupdate", onTime);
  }, [recording.id, recording.transcript_segments]);

  useEffect(() => {
    if (activeIndex < 0 || searchQuery.trim() || !playingRef.current) return;
    rowRefs.current[activeIndex]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeIndex, searchQuery]);

  if (!hasText) {
    return (
      <>
        <EmptyState
          icon={<MessageSquareText className="h-6 w-6" />}
          title={tr("Transcrição indisponível")}
          description={tr("Este áudio ainda não tem transcrição. Clique abaixo para transcrever.")}
          action={
            <Button
              variant="primary"
              size="sm"
              onClick={() => setTranscribeModalOpen(true)}
              className="mt-2"
            >
              <Sparkles className="h-4 w-4 mr-1" />
              {tr("Transcrever Áudio")}
            </Button>
          }
        />
        <TranscribeModal
          recordingId={recording.id}
          transcriptionProvider={recording.transcription_provider}
          llmProvider={recording.llm_provider}
          open={transcribeModalOpen}
          onClose={() => setTranscribeModalOpen(false)}
        />
      </>
    );
  }

  return (
    <article className="min-w-0 space-y-4 rounded-2xl border border-line bg-surface p-3.5 sm:p-5">
      {/* Sub-header com versão ativa, métricas e ações */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg bg-surface2 px-2 py-0.5 font-mono text-xs font-semibold text-ink">
            {activeTv ? tr("Transcrição v{0}", { 0: activeTv.version_number }) : tr("Transcrição Ativa")}
          </span>
          {activeTv?.engine && (
            <span className="rounded-md bg-surface2 px-2 py-0.5 font-mono text-[10px] uppercase text-ink-soft">
              {transcriptionEngineLabel(activeTv.engine)}
            </span>
          )}
          <span className="rounded-md bg-subtle px-2 py-0.5 font-mono text-[10px] text-ink-faint">
            {wordCount} palavras
          </span>
        </div>

        <div className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-2 [&>button]:min-h-10 [&>button]:min-w-0 [&>button]:whitespace-normal [&>button]:px-2">
          <Button
            type="button"
            variant="surface"
            size="sm"
            onClick={() => void handleCopy(false)}
            disabled={copying}
            title={tr("Copiar toda a transcrição sem marcações de tempo")}
            className="text-xs"
          >
            {copied === "plain" ? (
              <>
                <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{tr("Copiado!")}</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 mr-1" />
                {tr("Copiar sem timestamps")}
              </>
            )}
          </Button>
          <Button
            type="button"
            variant="surface"
            size="sm"
            onClick={() => void handleCopy(true)}
            disabled={copying || !hasTimestamps}
            title={hasTimestamps ? tr("Copiar toda a transcrição com marcações de tempo") : tr("Esta transcrição não tem marcações de tempo")}
            className="text-xs"
          >
            {copied === "timestamps" ? (
              <>
                <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{tr("Copiado!")}</span>
              </>
            ) : (
              <>
                <Clock className="h-3.5 w-3.5 mr-1" />
                {tr("Copiar com timestamps")}
              </>
            )}
          </Button>

          {onOpenHistory && (
            <Button variant="ghost" size="sm" onClick={onOpenHistory} className="text-xs">
              {tr("Histórico (")}{recording.transcription_versions?.length || 1})
            </Button>
          )}
          <Button
            variant="surface"
            size="sm"
            onClick={() => setTranscribeModalOpen(true)}
            className="text-xs"
          >
            <RotateCcw className="h-3.5 w-3.5 mr-1" />
            {tr("Transcrever Novamente")}
          </Button>
        </div>
      </div>

      <div role="status" aria-live="polite" className={cn("text-xs", copyError ? "text-danger-fg" : "sr-only")}>
        {copyError || (copying ? tr("Copiando toda a transcrição…") : copied ? tr("Transcrição inteira copiada.") : "")}
      </div>
      {!hasTimestamps && (
        <p className="text-xs text-ink-soft">{tr("Esta transcrição não tem timestamps. Você pode copiar o texto completo sem eles.")}</p>
      )}

      {/* Barra de busca interna na transcrição */}
      {segments.length > 5 && (
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-ink-faint" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={tr("Buscar na transcrição")}
            placeholder={tr("Buscar na transcrição…")}
            className="w-full rounded-xl border border-line bg-surface pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-accent"
          />
        </div>
      )}

      {reading.canResume && <Button variant="surface" size="sm" className="min-h-11" onClick={reading.resume}>
        {tr("Retomar leitura")}
      </Button>}
      {segments.length > 0 ? (
        <div className="space-y-0.5">
          {visibleSegments.map((seg, i) => {
            const isActive = !searchQuery.trim() && i === activeIndex;
            return (
            <div
              key={i}
              ref={(el) => {
                rowRefs.current[i] = el;
              }}
              className={cn(
                "group flex gap-2.5 sm:gap-3 rounded-xl px-2 py-1.5 transition-colors",
                isActive
                  ? "bg-accent-soft/50 ring-1 ring-inset ring-accent/25"
                  : "hover:bg-subtle/70",
              )}
              aria-current={isActive ? "true" : undefined}
            >
              <button
                type="button"
                className={cn(
                  "mt-0.5 shrink-0 self-baseline rounded-md px-1.5 py-0.5 font-mono text-[10px] sm:text-[11px] tabular-nums transition-colors touch-tap",
                  isActive
                    ? "bg-accent text-white"
                    : "bg-subtle text-ink-faint hover:bg-accent-soft hover:text-accent-ink",
                )}
                title={tr("Pular áudio para este instante")}
                onClick={() => seekTo(seg.start)}
              >
                {formatTimestamp(seg.start)}
              </button>
              <p className="min-w-0 flex-1 text-[14px] sm:text-[14.5px] leading-[1.85] text-ink break-words">
                {seg.text}
              </p>
            </div>
            );
          })}
          {filteredSegments.length === 0 && (
            <p className="text-center py-6 text-xs text-ink-faint italic">
              {tr("Nenhum trecho encontrado para \"")}{searchQuery}".
            </p>
          )}
          {!searchQuery.trim() && visibleCount < filteredSegments.length && (
            <div className="pt-3 text-center">
              <Button
                variant="surface"
                size="sm"
                onClick={() => setVisibleCount((prev) => prev + 150)}
                className="text-xs text-ink-soft hover:text-ink font-medium"
              >
                {tr("Carregar mais trechos (")}{filteredSegments.length - visibleCount}{" "}{tr("restantes)…")}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <p ref={plainText} className="whitespace-pre-wrap text-[14px] sm:text-[14.5px] leading-[1.85] text-ink break-words">
          {displayText}
        </p>
      )}

      <TranscribeModal
        recordingId={recording.id}
        transcriptionProvider={recording.transcription_provider}
          llmProvider={recording.llm_provider}
          open={transcribeModalOpen}
        onClose={() => setTranscribeModalOpen(false)}
      />
    </article>
  );
}

function seekTo(seconds: number) {
  const audio =
    document.querySelector<HTMLAudioElement>('audio[data-player="main-recording-player"]') ||
    document.querySelector<HTMLAudioElement>("audio");
  if (audio && Number.isFinite(seconds)) {
    audio.currentTime = seconds;
    void audio.play().catch(() => undefined);
  }
}
