import { tr, useUiLanguage } from "@/lib/ui-language";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  BrainCircuit,
  Layers,
  Clock,
  FileAudio,
  FileText,
  History,
  Hourglass,
  Play,
  RefreshCw,
  ScrollText,
  Search,
  Settings as SettingsIcon,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import { useCancelTranscription, useDeleteRecordings, useProcessRecording, useRecording, useRetryRecording, useSummarizeRecording } from "@/hooks/queries";
import { CancelSummaryButton, ElapsedClock, IndeterminateBar } from "./SummarizingIndicator";
import { StatusBadge } from "./StatusBadge";
import { Player } from "./Player";
import { TranscriptPanel } from "./TranscriptPanel";
import { HistoryPanel } from "./HistoryPanel";
import { TranscribeModal } from "./TranscribeModal";
import { ContextDocumentsPanel } from "./ContextDocumentsPanel";
import { RecordingSearchPanel } from "./RecordingSearchPanel";
import { SUMMARY_STYLES, SummaryStyleSelector } from "./SummaryStyleSelector";
import { Tabs, type TabDef } from "./ui/tabs";
import { ErrorBoundary } from "./ui/error-boundary";
import { Button } from "./ui/button";
import { useConfirm } from "./ui/confirm-dialog";
import { Progress } from "./ui/progress";
import { Skeleton } from "./ui/skeleton";
import { formatDate, formatDuration } from "@/lib/format";
import type { Recording, SummaryStyle } from "@/types";
import { TranscriptionLanguageSelect } from "./TranscriptionLanguageSelect";
import { AudioPreprocessingOption } from "./AudioPreprocessingOption";
import { useUpdateSettings } from "@/hooks/useSettings";
import { buildDefaultSummaryAiPatch, buildDefaultTranscriptionPatch } from "@/lib/engine-choices";
import { EngineConfigurationDialog, ProcessingEngineFields, useProcessingEngines } from "./ProcessingEngineFields";
import { AudioDownloadButton } from "./AudioDownloadButton";
import { useToast } from "./ui/toast";
import { AdPlacement } from "./AdPlacement";
import { useAdMobStatus } from "@/lib/admob";
import { NotionExportCard } from "./NotionExportCard";
import { SessionExportButton } from "./SessionExportButton";
import { SessionContextEditor } from "./SessionContextEditor";

const SummaryPanel = lazy(() => import("./SummaryPanel").then((m) => ({ default: m.SummaryPanel })));
const MindmapPanel = lazy(() => import("./MindmapPanel").then((m) => ({ default: m.MindmapPanel })));
const FlashcardPanel = lazy(() => import("./FlashcardPanel").then((m) => ({ default: m.FlashcardPanel })));

export function DetailView({
  recordingId,
  onBack,
  onOpenSettings,
}: {
  recordingId: string;
  onBack?: () => void;
  onOpenSettings?: () => void;
}) {
  const uiLanguage = useUiLanguage();
  const { data: recording, isLoading, error } = useRecording(recordingId);
  const deleteMutation = useDeleteRecordings();
  const status = (recording?.status || "").toUpperCase();

  const isMaterialsSession = recording?.execution_mode === "MATERIALS";
  const hasSummary = Boolean(recording?.summary_markdown?.trim());
  const [tab, setTab] = useState<string>("resumo");
  const [targetTranscriptionId, setTargetTranscriptionId] = useState<string | undefined>(undefined);
  const [transcribeModalOpen, setTranscribeModalOpen] = useState(false);
  const autoSwitchedRef = useRef(false);

  const docsCount = recording?.documents?.length ?? recording?.documents_count ?? 0;

  const tabs: TabDef[] = useMemo(() => [
    { id: "resumo", label: tr("Resumo"), icon: <FileText className="h-4 w-4" /> },
    { id: "mapa_mental", label: tr("Mapa Mental"), icon: <BrainCircuit className="h-4 w-4" /> },
    { id: "transcricao", label: tr("Transcrição"), icon: <ScrollText className="h-4 w-4" /> },
    { id: "buscar", label: tr("Buscar"), icon: <Search className="h-4 w-4" /> },
    { id: "historico", label: tr("Histórico"), icon: <History className="h-4 w-4" /> },
    {
      id: "contexto",
      label: docsCount > 0 ? tr("Documentos ({0})", { 0: docsCount }) : tr("Documentos"),
      icon: <Sparkles className="h-4 w-4" />,
    },
    { id: "estudo", label: "Flashcards", icon: <Layers className="h-4 w-4" /> },
  ], [docsCount, uiLanguage]);

  // Mantém a aba Resumo como inicial por padrão, permitindo troca livre
  useEffect(() => {
    if (recording && !recording.summary_markdown?.trim() && recording.raw_transcript?.trim() && !autoSwitchedRef.current && recording.execution_mode !== "MATERIALS") {
      setTab("transcricao");
      autoSwitchedRef.current = true;
    }
  }, [recording?.id, recording?.summary_markdown, recording?.raw_transcript, recording?.execution_mode]);

  const confirm = useConfirm();

  const handleDelete = async () => {
    if (!recording) return;
    const ok = await confirm({
      title: tr("Excluir \"{0}\"?", { 0: recording.title || "esta gravação" }),
      description: tr("Esta ação apagará o áudio e a transcrição."),
      tone: "danger",
      confirmLabel: tr("Excluir"),
    });
    if (!ok) return;
    deleteMutation.mutate([recording.id], {
      onSuccess: () => {
        onBack?.();
      },
    });
  };

  if (isLoading && !recording) return <DetailSkeleton onBack={onBack} />;
  if (error && !recording)
    return (
      <div className="flex h-full items-center justify-center px-4 py-8">
        <div className="max-w-sm text-center">
          <p className="text-sm text-ink-soft">
            {tr("Não foi possível carregar esta gravação. Ela pode ter sido apagada.")}
          </p>
          {onBack && (
            <Button variant="surface" size="sm" onClick={onBack} className="mt-4">
              <ArrowLeft className="h-4 w-4 mr-1" />
              {tr("Voltar para a lista")}
            </Button>
          )}
        </div>
      </div>
    );
  if (!recording) return <DetailSkeleton onBack={onBack} />;

  const isDraft = status === "DRAFT";
  const isFailed = status === "FAILED";
  const isInitialTranscribing = ["TRANSCRIBING", "QUEUED"].includes(status);
  const isInitialMaterialsSummarizing = status === "SUMMARIZING" && isMaterialsSession && !hasSummary;
  const hasAudio = Boolean(recording.duration_seconds > 0 && !isMaterialsSession);

  return (
    <div className="liquid-detail liquid-container space-y-3 pb-24 pt-3 sm:space-y-5 sm:pt-6">
      <DetailHeader recording={recording} onDelete={handleDelete} isDeleting={deleteMutation.isPending} />

      <div className="space-y-3.5 sm:space-y-6">
        {!isFailed && status !== "SUMMARIZING" && recording.summary_error_message && (
          <SummaryErrorBanner recording={recording} />
        )}

        {/* Rascunho / Deferido */}
        {isDraft && <DraftState key={recording.id} recording={recording} />}

        {/* Estados em andamento de áudio inicial ou sessão de materiais inicial */}
        {status === "TRANSCRIBING" && <Transcribing recording={recording} />}
        {status === "QUEUED" && <Queued recording={recording} />}
        {isInitialTranscribing && <CancelTranscriptionButton recordingId={recording.id} />}
        {isInitialMaterialsSummarizing && <Summarizing recording={recording} />}
        {isFailed && <Failed recording={recording} />}

        {/* Conteúdo Concluído ou em fase de Resumo (Player + Abas Completas) */}
        {!isDraft && !isInitialTranscribing && !isFailed && (
          <div className="space-y-3 sm:space-y-5">
            {hasAudio && (
              <Player recordingId={recording.id} duration={recording.duration_seconds} />
            )}
            <Tabs
              tabs={tabs}
              value={tab}
              onChange={setTab}
              className="sticky top-0 z-sticky"
            />
            <div id="recording-tab-panel" role="tabpanel" aria-labelledby={`recording-tab-${tab}`} tabIndex={0} className="min-w-0">
            <ErrorBoundary key={tab} fallbackTitle={tr("Erro ao exibir esta aba")}>
              <Suspense fallback={<p role="status" className="py-4 text-sm text-ink-soft">{tr("Carregando conteúdo…")}</p>}>
              {tab === "resumo" && (
                <div className="animate-fade-in">
                  <SummaryPanel
                    recording={recording}
                    initialTranscriptionId={targetTranscriptionId}
                    onOpenHistory={() => setTab("historico")}
                    onOpenDocuments={() => setTab("contexto")}
                  />
                </div>
              )}
              {tab === "mapa_mental" && (
                <div className="animate-fade-in">
                  <MindmapPanel recording={recording} />
                </div>
              )}
              {tab === "transcricao" && (
                <div className="animate-fade-in">
                  <TranscriptPanel
                    recording={recording}
                    onOpenHistory={() => setTab("historico")}
                  />
                </div>
              )}
              {tab === "buscar" && (
                <div className="animate-fade-in">
                  <RecordingSearchPanel recording={recording} />
                </div>
              )}
              {tab === "historico" && (
                <div className="animate-fade-in">
                  <HistoryPanel
                    recording={recording}
                    onOpenTranscribeModal={() => setTranscribeModalOpen(true)}
                    onGenerateSummaryForVersion={(tvId) => {
                      setTargetTranscriptionId(tvId);
                      setTab("resumo");
                    }}
                  />
                </div>
              )}
              {tab === "contexto" && (
                <div className="animate-fade-in">
                  <ContextDocumentsPanel
                    recordingId={recording.id}
                    documents={recording.documents ?? []}
                  />
                  <div className="mt-3"><SessionContextEditor key={recording.id} recording={recording} /></div>
                </div>
              )}
              {tab === "estudo" && <FlashcardPanel recording={recording} />}
              </Suspense>
            </ErrorBoundary>
            </div>
            {status === "COMPLETED" && (hasSummary || recording.raw_transcript?.trim() || recording.mindmap_json ||
              recording.action_items?.length || recording.notion_page_url ||
              recording.documents?.some((doc) => doc.doc_type === "text")) && <NotionExportCard recording={recording} />}
          </div>
        )}

        {/* Painel de Documentos Visível em Andamento Inicial ou Falha */}
        {(isInitialTranscribing || isFailed) && (
          <ContextDocumentsPanel
            recordingId={recording.id}
            documents={recording.documents ?? []}
          />
        )}
        {(isDraft || isFailed) && <SessionContextEditor recording={recording} />}
      </div>

      <TranscribeModal
        recordingId={recording.id}
        transcriptionProvider={recording.transcription_provider}
        llmProvider={recording.llm_provider}
        open={transcribeModalOpen}
        onClose={() => setTranscribeModalOpen(false)}
        onOpenSettings={onOpenSettings}
      />
    </div>
  );
}

/* ---------------------------------------------------------------- header */

function DetailHeader({
  recording,
  onDelete,
  isDeleting,
}: {
  recording: Recording;
  onDelete?: () => void;
  isDeleting?: boolean;
}) {
  useUiLanguage();
  const styleMeta =
    SUMMARY_STYLES.find((s) => s.id === (recording.summary_style || "ABSTRACT")) ??
    SUMMARY_STYLES[0];

  const canDownloadAudio =
    recording.execution_mode !== "MATERIALS" &&
    Boolean(recording.original_file_path || recording.file_path || recording.original_filename);

  return (
    <header className="space-y-2 border-b border-line pb-3 sm:space-y-3 sm:pb-4">
      <h1 className="liquid-detail-title flex items-start gap-2 font-serif font-semibold tracking-tight text-ink sm:items-center">
        {recording.icon && <span className="mt-0.5 shrink-0 text-lg sm:mt-0 sm:text-2xl">{recording.icon}</span>}
        <span className="min-w-0 flex-1">{recording.title}</span>
      </h1>

      <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <StatusBadge status={recording.status} />
          <span className="text-xs font-medium text-ink-soft">
            {tr(styleMeta.title)}
          </span>
          {recording.retry_count > 0 && (
            <span className="rounded-full bg-subtle px-2 py-0.5 font-mono text-[10px] sm:text-[10.5px] tabular-nums text-ink-soft">
              {recording.retry_count}{" "}{tr("tent.")}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <span className="font-mono text-[11px] sm:text-xs text-ink-faint">{formatDate(recording.created_at)}</span>
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              disabled={isDeleting}
              aria-label={tr("Excluir gravação")}
              className="inline-flex min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium text-ink-faint transition-colors hover:bg-danger-bg hover:text-danger-fg touch-tap"
              title={tr("Excluir gravação")}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden xs:inline">{isDeleting ? tr("Excluindo…") : tr("Excluir")}</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 text-xs text-ink-soft">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2.5 min-w-0">
          <span className="inline-flex max-w-[13rem] sm:max-w-full min-w-0 items-center gap-1.5 text-xs">
            {recording.execution_mode === "MATERIALS" ? (
              <>
                <BookOpen className="h-3.5 w-3.5 shrink-0 text-accent-ink" />
                <span className="[overflow-wrap:anywhere]">{tr("Sessão por Documentos")}</span>
              </>
            ) : (
              <>
                <FileAudio className="h-3.5 w-3.5 shrink-0 text-accent-ink" />
                <span className="[overflow-wrap:anywhere]">{recording.original_filename}</span>
              </>
            )}
          </span>
          {recording.duration_seconds > 0 && (
            <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-ink-soft">
              <Clock className="h-3 w-3 text-ink-faint" />
              {formatDuration(recording.duration_seconds)}
            </span>
          )}
          {(recording.documents?.length ?? recording.documents_count ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-accent/20 bg-accent-soft/60 px-2 py-0.5 font-medium text-accent-ink text-[11px] sm:text-xs">
              <Sparkles className="h-3 w-3" />
              {recording.documents?.length ?? recording.documents_count}{" "}{tr("anexo(s)")}
            </span>
          )}
          {recording.llm_cost_usd != null && (
            <span className="rounded-xl border border-line bg-surface2 px-2 py-0.5 font-mono text-[11px] tabular-nums text-ink-faint">
              LLM ≈ US$ {recording.llm_cost_usd.toFixed(4)}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canDownloadAudio && <AudioDownloadButton recordingId={recording.id} />}
          <SessionExportButton recording={recording} />
        </div>
      </div>
    </header>
  );
}

/* ---------------------------------------------------------------- states */

function CancelTranscriptionButton({ recordingId }: { recordingId: string }) {
  useUiLanguage();
  const cancel = useCancelTranscription();
  const toast = useToast();
  return (
    <div className="space-y-2">
      <Button variant="surface" size="sm" loading={cancel.isPending} onClick={() => cancel.mutate(recordingId, {
        onSuccess: () => toast.success(tr("Transcrição cancelada. O áudio foi mantido.")),
      })}>
        <Square className="h-3.5 w-3.5" />
        {tr("Cancelar transcrição")}
      </Button>
      {cancel.error && <p role="alert" className="text-sm text-danger-fg">{tr(cancel.error.message)}</p>}
    </div>
  );
}

function DraftState({ recording }: { recording: Recording }) {
  useUiLanguage();
  const isMaterials = recording.execution_mode === "MATERIALS";
  const engines = useProcessingEngines({
    transcription: recording.transcription_provider,
    generation: recording.llm_provider,
  }, !isMaterials);
  const updateSettings = useUpdateSettings();
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [languageOverride, setLanguageOverride] = useState<string | null>(null);
  const [audioPreprocessing, setAudioPreprocessing] = useState(recording.audio_preprocessing ?? false);
  const language = languageOverride ?? recording.language ??
    String(engines.settings.data?.settings.find((item) => item.key === "whisper_language")?.value ?? "");
  const processMutation = useProcessRecording();
  const [style, setStyle] = useState<SummaryStyle>((recording.summary_style as SummaryStyle) || "ABSTRACT");
  const { transcription, generation } = engines;
  const ads = useAdMobStatus();
  const needsAd = ads.supported && (generation?.id === "hianoter" || (!isMaterials && transcription?.id === "hianoter"));
  const canProcess = Boolean(engines.settings.data && !engines.settings.error &&
    (isMaterials ? generation : transcription?.configured) && (!needsAd || ads.working));

  const handleStart = async () => {
    if (!canProcess) return;
    try {
      if (saveAsDefault) {
        await updateSettings.mutateAsync({
          ...(!isMaterials && transcription ? buildDefaultTranscriptionPatch(transcription.id) : {}),
          ...(generation && generation.id !== "none" ? buildDefaultSummaryAiPatch(generation.id) : {}),
        });
      }
      await processMutation.mutateAsync({
        id: recording.id, summaryStyle: style,
        transcriptionProvider: isMaterials ? undefined : transcription?.id,
        whisperModel: isMaterials ? undefined : transcription?.model,
        llmProvider: generation?.id, language, audioPreprocessing,
      });
    } catch {
      // Falhas de configuração e processamento são exibidas abaixo.
    }
  };
  const isBusy = processMutation.isPending || updateSettings.isPending;

  return (
    <section className="space-y-4 sm:space-y-5 rounded-2xl border border-line bg-surface p-4 sm:p-7 shadow-soft">
      {needsAd && <>
        <AdPlacement placement="home" />
        {!ads.working && <p role="status" className="text-sm text-ink-soft">
          {tr("O rascunho está salvo. Aguarde o anúncio ou escolha outro motor para processar.")}
        </p>}
      </>}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-subtle text-ink-soft">
              <Clock className="h-4 w-4" />
            </span>
            <h3 className="text-base font-semibold text-ink">{tr("Gravação em Rascunho")}</h3>
          </div>
          <p className="mt-1 text-xs sm:text-[13px] leading-relaxed text-ink-soft">
            {tr("O áudio e os documentos estão salvos no seu dispositivo. Escolha como processar e o formato desejado quando quiser.")}
          </p>
        </div>

        <Button
          variant="primary"
          size="md"
          onClick={() => void handleStart()}
          disabled={!canProcess}
          loading={isBusy}
          className="w-full sm:w-auto shrink-0 font-medium justify-center"
        >
          <Play className="h-4 w-4 fill-current" />
          {tr("Processar Agora")}
        </Button>
      </div>

      <ProcessingEngineFields engines={engines} audio={!isMaterials} disabled={isBusy} />
      <EngineConfigurationDialog engines={engines} />
      {canProcess && (
        <label className="flex items-center gap-2 text-xs text-ink-soft">
          <input type="checkbox" checked={saveAsDefault} onChange={(event) => setSaveAsDefault(event.target.checked)} />
          {tr("Definir como meu padrão para os próximos processamentos")}
        </label>
      )}

      <div className="pt-2 border-t border-line/60">
        {!isMaterials && <TranscriptionLanguageSelect value={language} onChange={setLanguageOverride} disabled={isBusy} />}
        {!isMaterials && <AudioPreprocessingOption checked={audioPreprocessing} onChange={setAudioPreprocessing} disabled={isBusy} />}
        {(processMutation.error || updateSettings.error) && (
          <p role="alert" className="mt-2 text-sm text-danger-fg">
            {processMutation.error?.message || updateSettings.error?.message}
          </p>
        )}
        <SummaryStyleSelector value={style} onChange={setStyle} />
      </div>

      <div className="pt-2 border-t border-line/60">
        <ContextDocumentsPanel
          recordingId={recording.id}
          documents={recording.documents ?? []}
        />
      </div>
    </section>
  );
}

function Transcribing({ recording }: { recording: Recording }) {
  useUiLanguage();
  const pct = recording.progress_pct ?? 0;
  const stage = recording.audio_preprocessing_stage;
  const stageLabel = stage ? { analyzing: tr("Analisando áudio"), enhancing: tr("Aplicando ajustes"), validating: tr("Validando áudio") }[stage] : null;
  const isCloud = Boolean(recording.transcription_provider && recording.transcription_provider !== "local");
  const isSponsored = recording.transcription_provider === "hianoter";
  const modelLabel = isSponsored ? tr("API do HiAnoter") : isCloud
    ? (recording.whisper_model || recording.transcription_provider || "Nuvem")
    : (recording.whisper_model || "Whisper Local");

  return (
    <section
      role="status"
      className="rounded-3xl border border-accent-line bg-accent-soft/40 p-6 sm:p-7 shadow-soft space-y-4 animate-fade-in"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent text-white shadow-soft">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-2xl bg-accent opacity-40" />
            <Sparkles className="h-5 w-5 animate-pulse" />
          </span>
          <div>
            <h3 className="text-sm sm:text-base font-bold text-ink flex flex-wrap items-center gap-2">
              <span>{stageLabel ?? (isCloud ? tr("Transcrevendo via Nuvem") : tr("Transcrevendo Localmente"))}</span>
              <span className="rounded-md bg-accent/20 px-2 py-0.5 font-mono text-[10px] sm:text-[11px] font-semibold text-accent-ink">
                {modelLabel}
              </span>
            </h3>
            <p className="text-xs text-ink-soft mt-0.5">
              {stageLabel ? tr("Preparando o áudio para a transcrição…") : pct < 25
                ? tr("Lendo e preparando fluxo de áudio…")
                : pct < 85
                ? tr("Decodificando fala e alinhando pontuação com IA…")
                : tr("Finalizando transcrição e gerando marcadores de tempo…")}
            </p>
          </div>
        </div>

        <div className="flex items-baseline gap-1 self-end sm:self-center font-mono">
          <span className="text-2xl font-bold tabular-nums text-accent-ink">{pct}</span>
          <span className="text-xs text-accent-ink font-semibold">%</span>
        </div>
      </div>

      <Progress value={pct} tone="accent" className="h-2.5 rounded-full" />

      <div className="flex items-center justify-between pt-1 text-[11px] text-ink-faint">
        <span className="flex items-center gap-1.5">
          <span className="flex h-2 w-2 rounded-full bg-accent animate-ping" />
          {stageLabel ? tr("Preparação no servidor do HiAnoter") :
            isSponsored ? tr("Processamento em nuvem") :
            isCloud ? tr("Provedor {0}", { 0: recording.transcription_provider }) : tr("Processamento local")}
        </span>
        <span className="font-mono">{pct === 100 ? tr("Concluindo…") : tr("Em andamento")}</span>
      </div>
    </section>
  );
}

function Queued({ recording }: { recording?: Recording }) {
  useUiLanguage();
  const position = recording?.queue_position ?? null;
  return (
    <section className="flex items-start gap-4 rounded-3xl border border-warn-line bg-warn-bg/60 p-5 sm:p-6 shadow-soft animate-fade-in">
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-warn-fg/15 text-warn-fg shadow-sm">
        <Hourglass className="h-4 w-4 animate-spin" />
      </span>
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-bold text-warn-fg">{tr("Aguardando na Fila de Processamento")}</h3>
          <span className="rounded-full bg-warn-fg/20 px-2 py-0.5 text-[10px] font-bold uppercase text-warn-fg">
            {position ? tr("Posição {0}", { 0: position }) : tr("Fila Ativa")}
          </span>
        </div>
        <p className="text-xs sm:text-[13px] leading-relaxed text-warn-fg/90">
          {position
            ? tr("Existe{0} {1} gravação(ões) à frente. Assim que a atual finalizar, esta inicia a transcrição automaticamente.", { 0: position > 1 ? "m" : "", 1: position - 1 })
            : tr("Existe outra gravação sendo processada no momento. Assim que a atual finalizar, esta gravação iniciará a transcrição de forma 100% automática.")}
        </p>
      </div>
    </section>
  );
}

function Summarizing({ recording }: { recording?: Recording }) {
  useUiLanguage();
  const [stepIndex, setStepIndex] = useState(0);
  const steps = [
    tr("Conectando ao modelo de inteligência artificial…"),
    tr("Analisando transcrição e documentos de apoio…"),
    tr("Estruturando seções conceituais, fórmulas e códigos…"),
    tr("Extraindo tarefas, deliberações e mapa mental…"),
    tr("Finalizando formatação do resumo em Markdown…"),
  ];

  useEffect(() => {
    const timer = setInterval(() => {
      setStepIndex((i) => (i < steps.length - 1 ? i + 1 : i));
    }, 2800);
    return () => clearInterval(timer);
  }, [steps.length]);

  return (
    <section className="rounded-3xl border border-accent/40 bg-accent-soft/30 p-6 sm:p-8 shadow-soft animate-fade-in space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent text-white shadow-soft">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-2xl bg-accent opacity-40" />
            <Sparkles className="h-5 w-5 animate-pulse" />
          </span>
          <div>
            <h3 className="text-sm sm:text-base font-bold text-ink flex items-center gap-2">
              <span>{tr("Gerando Resumo Inteligente com IA")}</span>
              {recording?.summary_style && (
                <span className="rounded-md bg-accent/20 px-2 py-0.5 font-mono text-[10px] sm:text-[11px] font-semibold text-accent-ink">
                  {recording.summary_style}
                </span>
              )}
            </h3>
            <p className="text-xs text-ink-soft mt-0.5 min-h-[18px] transition-all duration-300">
              {steps[stepIndex]}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-center font-mono text-xs font-semibold text-accent-ink">
          <span className="animate-pulse motion-reduce:animate-none">{tr("Processando…")}</span>
        </div>
      </div>

      <IndeterminateBar />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-ink-faint">
        <span className="flex items-center gap-1.5">
          <span className="flex h-2 w-2 rounded-full bg-accent animate-ping motion-reduce:animate-none" />
          {tr("Síntese com suporte a matemática e código em andamento")}
        </span>
        <div className="flex items-center gap-3">
          <ElapsedClock />
          {recording?.id && <CancelSummaryButton recordingId={recording.id} />}
        </div>
      </div>
    </section>
  );
}

function SummaryErrorBanner({ recording }: { recording: Recording }) {
  useUiLanguage();
  const summarize = useSummarizeRecording();
  const msg = recording.summary_error_message || "";
  const looksLikeConfig = /chave|configur|api|modelo|provider|cota|autentic/i.test(msg);

  return (
    <section role="alert" className="rounded-2xl border border-danger-line bg-danger-bg p-4 sm:p-5 shadow-soft">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-danger-fg/15 text-danger-fg">
          <AlertIcon />
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-danger-fg">
            {tr("Não foi possível gerar a síntese com IA")}
          </p>
          <p className="mt-1 text-xs sm:text-sm leading-relaxed text-ink">
            {msg}
          </p>
          <div className="mt-3 flex flex-col xs:flex-row flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              className="min-h-11 sm:min-h-9"
              loading={summarize.isPending}
              onClick={() =>
                summarize.mutate({
                  id: recording.id,
                  style: recording.summary_style || "ABSTRACT",
                  llm_provider: recording.llm_provider === "none" ? undefined : (recording.llm_provider ?? undefined),
                })
              }
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {tr("Tentar síntese novamente")}
            </Button>
            {looksLikeConfig && (
              <Button
                size="sm"
                variant="surface"
                className="min-h-11 sm:min-h-9"
                onClick={() => window.dispatchEvent(new CustomEvent("hinoter:open-settings", { detail: { focus: "engines" } }))}
              >
                <SettingsIcon className="h-3.5 w-3.5" />
                {tr("Abrir Configurações")}
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function Failed({ recording }: { recording: Recording }) {
  useUiLanguage();
  const retry = useRetryRecording();
  const msg = (recording.error_message || "").toLowerCase();
  const looksLikeConfig = /chave|configur|api|ffmpeg|modelo|provider|cota|autentic/.test(msg);
  return (
    <section role="alert" className="rounded-2xl border border-danger-line bg-danger-bg p-5 sm:p-6 shadow-soft">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-danger-fg/15 text-danger-fg">
          <AlertIcon />
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-sm sm:text-[15px] font-semibold text-danger-fg">
            {tr("A gravação não pôde ser processada")}
          </p>
          <p className="mt-1.5 text-xs sm:text-sm leading-relaxed text-ink">
            {recording.error_message || tr("Erro desconhecido durante o processamento.")}
          </p>
          <div className="mt-4 flex flex-col sm:flex-row gap-2">
            <Button
              className="min-h-11 sm:min-h-9 w-full sm:w-auto"
              variant="danger"
              onClick={() => retry.mutate(recording.id)}
              loading={retry.isPending}
            >
              <RefreshCw className="h-4 w-4" />
              {tr("Tentar novamente")}
            </Button>
            {looksLikeConfig && (
              <Button
                className="min-h-11 sm:min-h-9 w-full sm:w-auto"
                variant="surface"
                onClick={() => window.dispatchEvent(new CustomEvent("hinoter:open-settings", { detail: { focus: "engines" } }))}
              >
                <SettingsIcon className="h-4 w-4" />
                {tr("Abrir Configurações")}
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function AlertIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

/* ---------------------------------------------------------------- loaders */

function DetailSkeleton({ onBack }: { onBack?: () => void }) {
  useUiLanguage();
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-20 pt-4 sm:px-8 sm:pt-8 sm:pb-16">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="mb-3 md:hidden inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink shadow-soft"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{tr("Gravações")}</span>
        </button>
      )}
      <div className="flex items-center gap-3">
        <Skeleton className="h-6 w-24 rounded-full" />
        <Skeleton className="h-4 w-28" />
      </div>
      <Skeleton className="mt-4 h-8 w-3/5" />
      <Skeleton className="mt-3 h-4 w-1/3" />
      <div className="mt-8 space-y-4">
        <Skeleton className="h-20 w-full rounded-2xl" />
        <Skeleton className="h-48 w-full rounded-2xl" />
      </div>
    </div>
  );
}
