import { tr, useUiLanguage } from "@/lib/ui-language";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BarChart3,
  BrainCircuit,
  GitFork,
  ListTree,
  Maximize2,
  Minimize2,
  RefreshCw,
  Sparkles,
  Compass,
  Workflow,
} from "lucide-react";
import { useGenerateMindmap } from "@/hooks/queries";
import { Button } from "./ui/button";
import { cn } from "@/lib/utils";
import type { ChartEntry, MindmapNode, Recording } from "@/types";
import { RadialMindmapCanvas } from "./mindmap/RadialMindmapCanvas";
import { HorizontalTreeCanvas } from "./mindmap/HorizontalTreeCanvas";
import { OutlineView } from "./mindmap/OutlineView";
import { MermaidStudioView } from "./mindmap/MermaidStudioView";
import { MINDMAP_COLORS, normalizeMindmap } from "@/lib/mindmap";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { EngineConfigurationDialog, GenerationEngineField, useProcessingEngines } from "./ProcessingEngineFields";
import { VisualizationEditor } from "./mindmap/VisualizationEditor";

export const MindmapPanel = memo(function MindmapPanel({
  recording,
}: {
  recording: Recording;
}) {
  useUiLanguage();
  const [viewMode, setViewMode] = useState<"radial" | "horizontal" | "chart" | "outline" | "mermaid">("radial");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [choosingEngine, setChoosingEngine] = useState(false);
  const [editing, setEditing] = useState<"mindmap" | "chart" | null>(null);
  const engines = useProcessingEngines({ generation: recording.llm_provider }, false);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeFullscreen = () => {
    setIsFullscreen(false);
    requestAnimationFrame(() => panelRef.current?.querySelector<HTMLButtonElement>("[data-map-fullscreen]")?.focus({ preventScroll: true }));
  };
  useFocusTrap(isFullscreen && !engines.configuration && !editing, panelRef, closeFullscreen);
  useEffect(() => {
    if (!isFullscreen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [isFullscreen]);

  const generateMindmapMutation = useGenerateMindmap();

  const activeSv = (recording.summary_versions ?? []).find(
    (sv) => sv.id === recording.active_summary_id,
  ) || recording.summary_versions?.[0];

  const effectiveMindmapJson = recording.mindmap_json || activeSv?.mindmap_json;
  const effectiveSummaryMarkdown = recording.summary_markdown || activeSv?.summary_markdown;
  const customMap = recording.visual_overrides?.mindmap;
  const customChart = recording.visual_overrides?.chart;

  // Parse mindmap from recording
  const mindmapData: MindmapNode | null = useMemo(() => {
    if (customMap) return normalizeMindmap(customMap);
    // 1. Check if mindmap_json is a rich, valid mindmap (more than 1 branch)
    if (effectiveMindmapJson) {
      try {
        const parsed = normalizeMindmap(effectiveMindmapJson);
        if (
          parsed &&
          typeof parsed === "object" &&
          parsed.name &&
          Array.isArray(parsed.subbranches) &&
          parsed.subbranches.length > 0
        ) {
          return parsed as MindmapNode;
        }
      } catch {}
    }

    // 2. Infer rich tree structure from summary markdown headers, numbered sections & bullets
    if (effectiveSummaryMarkdown && effectiveSummaryMarkdown.trim()) {
      const parsedFromMd = parseMarkdownToMindmap(recording.title, effectiveSummaryMarkdown);
      if (parsedFromMd.subbranches && parsedFromMd.subbranches.length > 0) {
        return parsedFromMd;
      }
    }

    // 3. Fallback to whatever mindmap_json had if available
    if (effectiveMindmapJson) {
      try {
        const parsed = normalizeMindmap(effectiveMindmapJson);
        if (parsed && typeof parsed === "object" && parsed.name) {
          return parsed as MindmapNode;
        }
      } catch {}
    }

    return null;
  }, [recording.id, effectiveMindmapJson, effectiveSummaryMarkdown, recording.title, customMap]);
  const visualMap = mindmapData ?? { name: recording.title, subbranches: [] };
  const automaticChart = (visualMap.subbranches ?? []).map((branch) => ({ name: branch.name, value: countNodes(branch) }));
  const editor = editing && <VisualizationEditor recordingId={recording.id} mode={editing} map={visualMap}
    chart={customChart ?? automaticChart} customized={editing === "mindmap" ? Boolean(customMap) : Boolean(customChart)}
    onClose={() => setEditing(null)} />;

  const handleGenerate = () => {
    const provider = engines.generation?.id;
    if (provider && provider !== "none") {
      generateMindmapMutation.mutate({ id: recording.id, provider }, { onSuccess: () => setChoosingEngine(false) });
    }
  };

  if (!mindmapData && !customChart) {
    return (
      <div className="flex flex-col items-center justify-center gap-6 rounded-3xl border-2 border-dashed border-accent/30 bg-surface/80 p-8 sm:p-12 text-center animate-fade-in shadow-soft">
        <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-accent text-white shadow-soft">
          <BrainCircuit className="h-8 w-8" />
        </div>
        <div className="max-w-md space-y-2">
          <h3 className="font-serif text-xl font-bold text-ink">
            {tr("Gerar Mapa Mental Conceitual")}
          </h3>
          <p className="text-xs sm:text-sm text-ink-soft leading-relaxed">
            {tr("Estruture automaticamente os tópicos, argumentos, fórmulas e conexões da sua gravação em uma árvore visual interativa.")}
          </p>
        </div>
        <div className="w-full max-w-sm space-y-3 text-left">
          <GenerationEngineField engines={engines} label={tr("IA para mapa mental")} disabled={recording.mindmap_generating} />
          <Button onClick={handleGenerate} disabled={!engines.generation}
            loading={generateMindmapMutation.isPending || recording.mindmap_generating}>
            <Sparkles className="h-4 w-4" />
            {tr("Gerar Mapa Mental com IA")}
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button variant="surface" className="min-h-11" onClick={() => setEditing("mindmap")}>{tr("Criar mapa manualmente")}</Button>
            <Button variant="surface" className="min-h-11" onClick={() => { setViewMode("chart"); setEditing("chart"); }}>{tr("Editar dados do gráfico")}</Button>
          </div>
        </div>
        {generateMindmapMutation.error && <p role="alert" className="text-sm text-danger-fg">{generateMindmapMutation.error.message}</p>}
        <EngineConfigurationDialog engines={engines} />
        {editor}
      </div>
    );
  }

  const panel = (
    <div
      ref={panelRef}
      role={isFullscreen ? "dialog" : undefined}
      aria-modal={isFullscreen || undefined}
      aria-label={isFullscreen ? tr("Mapa mental em tela cheia") : undefined}
      className={cn(
        "liquid-surface flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-3 sm:p-5",
        isFullscreen && "fixed inset-2 sm:inset-4 z-50 overflow-hidden bg-paper shadow-2xl p-3 sm:p-6 border-accent/40",
      )}
    >
      {/* Mindmap Toolbar */}
      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5 border-b border-line pb-3 xl:grid-cols-[auto_minmax(0,1fr)_auto]">
          <h2 className="liquid-section-title flex items-center gap-2 text-ink">
            <BrainCircuit className="size-4 shrink-0 text-accent-ink" aria-hidden="true" />
            {tr("Mapa mental")}
          </h2>

          <div aria-label={tr("Modo do mapa")} role="group" className="liquid-segmented col-span-2 row-start-2 flex min-w-0 flex-wrap gap-1 xl:col-span-1 xl:col-start-2 xl:row-start-1 xl:w-max">
            <button
              type="button"
              onClick={() => setViewMode("radial")}
              aria-pressed={viewMode === "radial"}
              className={cn(
                "flex min-h-11 sm:min-h-10 flex-1 items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition-colors xl:flex-initial",
                viewMode === "radial"
                  ? "bg-accent-soft text-accent-ink"
                  : "text-ink-soft hover:text-ink",
              )}
            >
              <Compass className="hidden size-3.5 sm:block" aria-hidden="true" />
              <span>Radial 360°</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("horizontal")}
              aria-pressed={viewMode === "horizontal"}
              className={cn(
                "flex min-h-11 sm:min-h-10 flex-1 items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition-colors xl:flex-initial",
                viewMode === "horizontal"
                  ? "bg-accent-soft text-accent-ink"
                  : "text-ink-soft hover:text-ink",
              )}
            >
              <Workflow className="hidden size-3.5 xs:block" aria-hidden="true" />
              <span>{tr("Árvore")}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("chart")}
              aria-pressed={viewMode === "chart"}
              className={cn(
                "flex min-h-11 sm:min-h-10 flex-1 items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition-colors xl:flex-initial",
                viewMode === "chart"
                  ? "bg-accent-soft text-accent-ink"
                  : "text-ink-soft hover:text-ink",
              )}
            >
              <BarChart3 className="hidden size-3.5 xs:block" aria-hidden="true" />
              <span>{tr("Gráfico")}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("outline")}
              aria-pressed={viewMode === "outline"}
              className={cn(
                "flex min-h-11 sm:min-h-10 flex-1 items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition-colors xl:flex-initial",
                viewMode === "outline"
                  ? "bg-accent-soft text-accent-ink"
                  : "text-ink-soft hover:text-ink",
              )}
            >
              <ListTree className="hidden size-3.5 xs:block" aria-hidden="true" />
              <span>{tr("Lista")}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("mermaid")}
              aria-pressed={viewMode === "mermaid"}
              className={cn(
                "flex min-h-11 sm:min-h-10 flex-1 items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition-colors xl:flex-initial",
                viewMode === "mermaid"
                  ? "bg-accent-soft text-accent-ink"
                  : "text-ink-soft hover:text-ink",
              )}
            >
              <GitFork className="hidden size-3.5 xs:block" aria-hidden="true" />
              <span>Mermaid</span>
            </button>
          </div>

        <div className="col-start-2 row-start-1 flex items-center gap-1.5 xl:col-start-3">
          <Button
            variant="surface"
            size="sm"
            onClick={() => setChoosingEngine((previous) => !previous)}
            aria-expanded={choosingEngine}
            loading={generateMindmapMutation.isPending || recording.mindmap_generating}
            className="min-h-11 px-2.5 text-xs sm:min-h-9"
            aria-label={tr("Regenerar mapa mental")}
            title={tr("Regenerar Mapa Mental com IA")}
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1" />
            <span className="hidden xs:inline">{tr("Regenerar")}</span>
          </Button>

          <Button
            variant="surface"
            size="sm"
            onClick={() => isFullscreen ? closeFullscreen() : setIsFullscreen(true)}
            data-map-fullscreen
            className="min-h-11 px-2.5 text-xs sm:min-h-9"
            aria-label={isFullscreen ? tr("Sair da Tela Cheia") : tr("Tela Cheia")}
            title={isFullscreen ? tr("Sair da Tela Cheia") : tr("Tela Cheia")}
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant="surface" size="sm" className="min-h-11"
          onClick={() => setEditing(viewMode === "chart" ? "chart" : "mindmap")}>
          {tr(viewMode === "chart" ? "Editar dados do gráfico" : "Editar mapa mental")}
        </Button>
      </div>
      {editor}
      {generateMindmapMutation.error && <p role="alert" className="text-sm text-danger-fg">{generateMindmapMutation.error.message}</p>}
      {choosingEngine && <div className="flex flex-wrap items-end gap-3 rounded-xl border border-line p-3">
        <div className="min-w-0 flex-1 basis-56">
          <GenerationEngineField engines={engines} label={tr("IA para mapa mental")} disabled={generateMindmapMutation.isPending} />
        </div>
        <Button onClick={handleGenerate} disabled={!engines.generation} loading={generateMindmapMutation.isPending}>
          {tr("Gerar Mapa Mental com IA")}
        </Button>
      </div>}
      <EngineConfigurationDialog engines={engines} />
      {/* Mindmap Canvas / Views */}
      <div className={cn("relative w-full overflow-hidden rounded-2xl", isFullscreen && "flex-1 min-h-0 overflow-y-auto overscroll-contain")}>
        {viewMode === "radial" && (
          <RadialMindmapCanvas
            data={visualMap}
            title={recording.title}
            icon={recording.icon || "🧠"}
            fullscreen={isFullscreen}
          />
        )}

        {viewMode === "horizontal" && (
          <HorizontalTreeCanvas
            data={visualMap}
            title={recording.title}
            icon={recording.icon || "🧠"}
            fullscreen={isFullscreen}
          />
        )}

        {viewMode === "chart" && (
          <TopicDistributionChart
            data={visualMap}
            entries={customChart}
            actionItemsCount={recording.action_items?.length ?? 0}
          />
        )}

        {viewMode === "outline" && (
          <OutlineView
            data={visualMap}
            icon={recording.icon || "📚"}
          />
        )}

        {viewMode === "mermaid" && (
          <MermaidStudioView
            data={visualMap}
            title={recording.title}
          />
        )}
      </div>
    </div>
  );
  return isFullscreen ? createPortal(panel, document.body) : panel;
});

function countNodes(node: MindmapNode): number {
  return 1 + (node.subbranches ?? []).reduce((sum, child) => sum + countNodes(child), 0);
}

function maxDepth(node: MindmapNode, depth = 1): number {
  const subs = node.subbranches ?? [];
  if (subs.length === 0) return depth;
  return Math.max(...subs.map((child) => maxDepth(child, depth + 1)));
}

function TopicDistributionChart({
  data,
  entries,
  actionItemsCount,
}: {
  data: MindmapNode;
  entries?: ChartEntry[];
  actionItemsCount: number;
}) {
  useUiLanguage();
  const branches = data.subbranches ?? [];
  const stats = (entries ?? branches.map((branch) => ({ name: branch.name, value: countNodes(branch) }))).map((entry, idx) => ({
    branch: entries ? { name: entry.name, subbranches: [] } : branches[idx],
    weight: entry.value,
    color: (!entries && branches[idx].color) || MINDMAP_COLORS[idx % MINDMAP_COLORS.length],
  }));
  const totalWeight = stats.reduce((sum, item) => sum + item.weight, 0) || 1;
  const maxWeight = Math.max(...stats.map((item) => item.weight), 1);
  const depth = maxDepth(data);
  const metrics = [
    { label: "Eixos principais", value: branches.length },
    { label: "Conceitos mapeados", value: branches.reduce((total, branch) => total + countNodes(branch), 0) },
    { label: "Profundidade", value: depth },
    { label: "Itens de ação", value: actionItemsCount },
  ];

  return (
    <div className="space-y-4">
      <dl className="liquid-chart-metrics grid grid-cols-2 overflow-hidden rounded-2xl border border-line bg-paper sm:grid-cols-4">
        {metrics.map(({ label, value }) => (
          <div key={label} className="flex min-w-0 flex-col-reverse gap-1 px-3 py-2.5 sm:px-4 sm:py-3">
            <dt className="text-xs font-medium text-ink-soft [overflow-wrap:anywhere]">{tr(label)}</dt>
            <dd className="font-serif text-xl font-semibold leading-none text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {/* Horizontal proportional bar chart */}
      <div className="liquid-surface space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="font-serif text-xl font-semibold leading-tight text-ink">
            {tr("Distribuição de tópicos")}
          </h3>
          <span className="text-xs text-ink-soft">
            {tr("Proporção de pontos por tema")}
          </span>
        </div>

        {/* Segmented stacked bar */}
        <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-subtle">
          {stats.map((item, idx) => (
            <div
              key={idx}
              style={{
                width: `${(item.weight / totalWeight) * 100}%`,
                backgroundColor: item.color,
              }}
              title={`${item.branch.name}: ${Math.round((item.weight / totalWeight) * 100)}%`}
              className="liquid-chart-bar h-full first:rounded-l-full last:rounded-r-full"
            />
          ))}
        </div>

        <div className="space-y-3.5">
          {stats.map((item, idx) => {
            const pct = Math.round((item.weight / totalWeight) * 100);
            const barWidth = Math.round((item.weight / maxWeight) * 100);
            return (
              <div key={idx} className="space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
                  <span className="flex items-center gap-2 min-w-0 font-semibold text-ink">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: item.color }}
                      aria-hidden="true"
                    />
                    <span className="[overflow-wrap:anywhere]">{item.branch.name}</span>
                  </span>
                  <span className="text-xs tabular-nums text-ink-soft">
                    {item.weight} {item.weight === 1 ? tr("ponto") : tr("pontos")} · {pct}%
                  </span>
                </div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className="liquid-chart-bar h-full rounded-full"
                    style={{ width: `${barWidth}%`, backgroundColor: item.color }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Topic cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {stats.map((item, idx) => (
          <div
            key={idx}
            className="liquid-surface space-y-2 rounded-2xl border border-line bg-surface p-3.5 sm:p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <h4 className="flex min-w-0 items-baseline gap-2 font-serif text-base font-semibold leading-snug text-ink">
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} aria-hidden="true" />
                <span className="[overflow-wrap:anywhere]">
                  {item.branch.name}
                </span>
              </h4>
              <span className="shrink-0 rounded-md bg-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-soft">
                {Math.round((item.weight / totalWeight) * 100)}%
              </span>
            </div>
            {item.branch.annotation && (
              <p className="text-xs leading-relaxed text-ink-soft">{item.branch.annotation}</p>
            )}
            {(item.branch.subbranches ?? []).length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {(item.branch.subbranches ?? []).slice(0, 6).map((sub, sIdx) => (
                  <span
                    key={sIdx}
                    className="rounded-lg border border-line bg-surface2/70 px-2 py-0.5 text-[11px] text-ink"
                  >
                    {sub.name}
                  </span>
                ))}
                {(item.branch.subbranches ?? []).length > 6 && (
                  <span className="rounded-lg bg-subtle px-2 py-0.5 font-mono text-[10px] text-ink-faint">
                    +{(item.branch.subbranches ?? []).length - 6}
                  </span>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function parseMarkdownToMindmap(title: string, md: string): MindmapNode {
  const lines = md.split("\n");
  const branches: MindmapNode[] = [];
  let currentBranch: MindmapNode | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Check for Headings: ## ..., ### ..., # ..., or numbered sections like "1. Tese Central", "2. Definições", etc.
    const isHeading =
      /^#{1,4}\s+/.test(trimmed) ||
      /^\d+[\.\)]\s+[A-ZÀ-Úa-zà-ú]/.test(trimmed) ||
      /^\*\*\d+[\.\)]\s+/.test(trimmed) ||
      /^\*\*[A-ZÀ-Ú][^*]{3,40}\*\*:?$/.test(trimmed);

    if (isHeading) {
      // Clean header text
      let headerText = trimmed
        .replace(/^#{1,4}\s+/, "")
        .replace(/^\*\*/, "")
        .replace(/\*\*$/, "")
        .replace(/[:：]$/, "")
        .trim();

      // Skip generic summary titles
      const lower = headerText.toLowerCase();
      if (
        headerText.length > 1 &&
        !lower.includes("fichamento analítico") &&
        !lower.includes("resumo estruturado") &&
        !lower.includes("resumo anotado")
      ) {
        if (headerText.length > 45) {
          headerText = headerText.slice(0, 42) + "…";
        }
        currentBranch = { name: headerText, subbranches: [] };
        branches.push(currentBranch);
        continue;
      }
    }

    // Check for bullets: - ..., * ..., or numbered sub-items "1.1 ...", "a) ..."
    const isBullet =
      /^[-*•]\s+/.test(trimmed) ||
      /^\d+\.\d+\s+/.test(trimmed) ||
      /^[a-zA-Z][\.\)]\s+/.test(trimmed) ||
      /^\*\*[^*]+\*\*:/.test(trimmed);

    if (isBullet && currentBranch) {
      let bulletText = trimmed
        .replace(/^[-*•]\s+/, "")
        .replace(/^\d+\.\d+\s+/, "")
        .replace(/^[a-zA-Z][\.\)]\s+/, "")
        .replace(/\*\*/g, "")
        .trim();

      if (bulletText.length > 1) {
        if (bulletText.length > 40) {
          bulletText = bulletText.slice(0, 38) + "…";
        }
        currentBranch.subbranches = currentBranch.subbranches || [];
        if (currentBranch.subbranches.length < 8) {
          currentBranch.subbranches.push({ name: bulletText, subbranches: [] });
        }
      }
    } else if (!isHeading && currentBranch && currentBranch.subbranches && currentBranch.subbranches.length < 5) {
      // If there are key sentences under a heading that is not bulleted
      const sentences = trimmed.split(/[\.;]\s+/);
      for (const sent of sentences) {
        const cleanSent = sent.replace(/\*\*/g, "").trim();
        if (
          cleanSent.length > 10 &&
          cleanSent.length < 75 &&
          !cleanSent.startsWith("|") &&
          !cleanSent.startsWith("$$") &&
          !cleanSent.startsWith("```")
        ) {
          const name = cleanSent.length > 38 ? cleanSent.slice(0, 36) + "…" : cleanSent;
          currentBranch.subbranches.push({ name, subbranches: [] });
          break;
        }
      }
    }
  }

  // If still fewer than 2 branches, parse by paragraphs
  if (branches.length < 2 && md.length > 80) {
    const paragraphs = md.split(/\n\s*\n/).filter((p) => p.trim().length > 15);
    for (let i = 0; i < Math.min(paragraphs.length, 6); i++) {
      const firstLine = paragraphs[i].trim().split("\n")[0].replace(/[#*`_]/g, "").trim();
      if (firstLine && firstLine.length > 3) {
        branches.push({
          name: firstLine.length > 38 ? firstLine.slice(0, 36) + "…" : firstLine,
          subbranches: [],
        });
      }
    }
  }

  return {
    name: title || "Mapa Mental",
    subbranches: branches.length > 0 ? branches : [{ name: "Tópicos Principais", subbranches: [] }],
  };
}
