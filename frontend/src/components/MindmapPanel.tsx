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
import type { MindmapNode, Recording } from "@/types";
import { RadialMindmapCanvas } from "./mindmap/RadialMindmapCanvas";
import { HorizontalTreeCanvas } from "./mindmap/HorizontalTreeCanvas";
import { OutlineView } from "./mindmap/OutlineView";
import { MermaidStudioView } from "./mindmap/MermaidStudioView";
import { MINDMAP_COLORS, normalizeMindmap } from "@/lib/mindmap";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { EngineConfigurationDialog, GenerationEngineField, useProcessingEngines } from "./ProcessingEngineFields";

export const MindmapPanel = memo(function MindmapPanel({
  recording,
}: {
  recording: Recording;
}) {
  useUiLanguage();
  const [viewMode, setViewMode] = useState<"radial" | "horizontal" | "chart" | "outline" | "mermaid">("radial");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [choosingEngine, setChoosingEngine] = useState(false);
  const engines = useProcessingEngines({ generation: recording.llm_provider }, false);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeFullscreen = () => {
    setIsFullscreen(false);
    requestAnimationFrame(() => panelRef.current?.querySelector<HTMLButtonElement>("[data-map-fullscreen]")?.focus({ preventScroll: true }));
  };
  useFocusTrap(isFullscreen && !engines.configuration, panelRef, closeFullscreen);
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

  // Parse mindmap from recording
  const mindmapData: MindmapNode | null = useMemo(() => {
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
  }, [recording.id, effectiveMindmapJson, effectiveSummaryMarkdown, recording.title]);

  const handleGenerate = () => {
    const provider = engines.generation?.id;
    if (provider && provider !== "none") {
      generateMindmapMutation.mutate({ id: recording.id, provider }, { onSuccess: () => setChoosingEngine(false) });
    }
  };

  if (!mindmapData) {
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
        </div>
        {generateMindmapMutation.error && <p role="alert" className="text-sm text-danger-fg">{generateMindmapMutation.error.message}</p>}
        <EngineConfigurationDialog engines={engines} />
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
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <BrainCircuit className="size-4 shrink-0 text-accent-ink" aria-hidden="true" />
            {tr("Mapa mental")}
          </h2>

          <div aria-label={tr("Modo do mapa")} role="group" className="col-span-2 row-start-2 flex min-w-0 flex-wrap gap-1 rounded-xl border border-line bg-surface2 p-1 xl:col-span-1 xl:col-start-2 xl:row-start-1 xl:w-max">
            <button
              type="button"
              onClick={() => setViewMode("radial")}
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
            data={mindmapData}
            title={recording.title}
            icon={recording.icon || "🧠"}
            fullscreen={isFullscreen}
          />
        )}

        {viewMode === "horizontal" && (
          <HorizontalTreeCanvas
            data={mindmapData}
            title={recording.title}
            icon={recording.icon || "🧠"}
            fullscreen={isFullscreen}
          />
        )}

        {viewMode === "chart" && (
          <TopicDistributionChart
            data={mindmapData}
            actionItemsCount={recording.action_items?.length ?? 0}
          />
        )}

        {viewMode === "outline" && (
          <OutlineView
            data={mindmapData}
            icon={recording.icon || "📚"}
          />
        )}

        {viewMode === "mermaid" && (
          <MermaidStudioView
            data={mindmapData}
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
  actionItemsCount,
}: {
  data: MindmapNode;
  actionItemsCount: number;
}) {
  useUiLanguage();
  const branches = data.subbranches ?? [];
  const stats = branches.map((branch, idx) => ({
    branch,
    weight: countNodes(branch),
    color: branch.color || MINDMAP_COLORS[idx % MINDMAP_COLORS.length],
  }));
  const totalWeight = stats.reduce((sum, item) => sum + item.weight, 0) || 1;
  const maxWeight = Math.max(...stats.map((item) => item.weight), 1);
  const depth = maxDepth(data);

  return (
    <div className="space-y-5 rounded-2xl border border-line bg-paper/70 p-4 sm:p-6">
      {/* KPI strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-xl border border-line bg-surface p-3">
          <p className="text-[11px] font-medium text-ink-soft">{tr("Eixos principais")}</p>
          <p className="mt-1 font-mono text-xl font-bold text-ink tabular-nums">{branches.length}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-3">
          <p className="text-[11px] font-medium text-ink-soft">{tr("Conceitos mapeados")}</p>
          <p className="mt-1 font-mono text-xl font-bold text-accent-ink tabular-nums">{totalWeight}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-3">
          <p className="text-[11px] font-medium text-ink-soft">{tr("Profundidade")}</p>
          <p className="mt-1 font-mono text-xl font-bold text-ink tabular-nums">{depth}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-3">
          <p className="text-[11px] font-medium text-ink-soft">{tr("Itens de ação")}</p>
          <p className="mt-1 font-mono text-xl font-bold text-ink tabular-nums">{actionItemsCount}</p>
        </div>
      </div>

      {/* Horizontal proportional bar chart */}
      <div className="space-y-3 rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-ink-soft">
            {tr("Distribuição de tópicos")}
          </h3>
          <span className="text-[11px] text-ink-faint">
            {tr("Proporção de pontos por tema")}
          </span>
        </div>

        {/* Segmented stacked bar */}
        <div className="flex h-3 w-full overflow-hidden rounded-full bg-subtle gap-0.5">
          {stats.map((item, idx) => (
            <div
              key={idx}
              style={{
                width: `${Math.max(4, (item.weight / totalWeight) * 100)}%`,
                backgroundColor: item.color,
              }}
              title={`${item.branch.name}: ${Math.round((item.weight / totalWeight) * 100)}%`}
              className="h-full transition-all duration-300 first:rounded-l-full last:rounded-r-full"
            />
          ))}
        </div>

        <div className="space-y-2.5 pt-1">
          {stats.map((item, idx) => {
            const pct = Math.round((item.weight / totalWeight) * 100);
            const barWidth = Math.max(8, Math.round((item.weight / maxWeight) * 100));
            return (
              <div key={idx} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-2 min-w-0 font-semibold text-ink">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: item.color }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.branch.name}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-soft">
                    {item.weight} {item.weight === 1 ? tr("ponto") : tr("pontos")} · {pct}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className="h-full rounded-full transition-all duration-500"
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
            className="rounded-2xl border border-line bg-surface p-3.5 space-y-2 shadow-sm"
            style={{ borderTopWidth: "3px", borderTopColor: item.color }}
          >
            <div className="flex items-start justify-between gap-2">
              <h4 className="font-serif text-sm font-bold text-ink leading-snug">
                {item.branch.name}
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
