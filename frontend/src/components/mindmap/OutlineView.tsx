import { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Search,
  X,
} from "lucide-react";
import { Button } from "../ui/button";
import { tr, useUiLanguage } from "@/lib/ui-language";
import { copyText } from "@/lib/clipboard";
import { MINDMAP_COLORS, mindmapMarkdownOutline } from "@/lib/mindmap";
import type { MindmapNode } from "@/types";
import { cn } from "@/lib/utils";

function countBranchNodes(node: MindmapNode): number {
  return (node.subbranches ?? []).reduce((sum, child) => sum + 1 + countBranchNodes(child), 0);
}

function filterTree(node: MindmapNode, query: string): MindmapNode | null {
  const q = query.trim().toLowerCase();
  if (!q) return node;
  const selfMatches =
    node.name.toLowerCase().includes(q) ||
    (node.annotation?.toLowerCase().includes(q) ?? false);
  const matchedChildren = (node.subbranches ?? [])
    .map((child) => filterTree(child, q))
    .filter((child): child is MindmapNode => child !== null);
  if (selfMatches) return node;
  if (matchedChildren.length > 0) {
    return { ...node, subbranches: matchedChildren };
  }
  return null;
}

function HighlightText({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === q.toLowerCase() ? (
          <mark
            key={i}
            className="rounded bg-accent/20 px-0.5 font-semibold text-ink"
          >
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

export function OutlineView({
  data,
  icon = "🧠",
}: {
  data: MindmapNode;
  icon?: string;
}) {
  useUiLanguage();
  const [search, setSearch] = useState("");
  const [collapsedBranches, setCollapsedBranches] = useState<Record<number, boolean>>({});
  const [copied, setCopied] = useState(false);

  const branches = data.subbranches ?? [];
  const totalTopics = useMemo(() => countBranchNodes(data), [data]);

  const filteredBranches = useMemo(() => {
    const q = search.trim();
    if (!q) {
      return branches.map((branch, index) => ({
        branch,
        originalIndex: index,
        color: branch.color || MINDMAP_COLORS[index % MINDMAP_COLORS.length],
      }));
    }
    return branches
      .map((branch, index) => {
        const filtered = filterTree(branch, q);
        if (!filtered) return null;
        return {
          branch: filtered,
          originalIndex: index,
          color: branch.color || MINDMAP_COLORS[index % MINDMAP_COLORS.length],
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [branches, search]);

  const allCollapsed =
    branches.length > 0 && branches.every((_b, idx) => Boolean(collapsedBranches[idx]));

  const toggleBranch = (idx: number) => {
    setCollapsedBranches((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const toggleAll = () => {
    if (allCollapsed) {
      setCollapsedBranches({});
    } else {
      setCollapsedBranches(Object.fromEntries(branches.map((_b, idx) => [idx, true])));
    }
  };

  const handleCopyMarkdown = async () => {
    try {
      await copyText(mindmapMarkdownOutline(data));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-4 rounded-2xl border border-line bg-paper/75 p-4 sm:p-6">
      {/* Executive Header & Controls */}
      <div className="flex flex-col gap-3 border-b border-line pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-lg">
              {icon}
            </span>
            <div className="min-w-0">
              <h3 className="font-serif text-base sm:text-lg font-bold text-ink leading-snug break-words">
                {data.name}
              </h3>
              <p className="text-[11px] text-ink-soft">
                {branches.length} {tr("eixos principais")} · {totalTopics} {tr("tópicos estruturados")}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {branches.length > 1 && (
              <Button variant="surface" size="sm" onClick={toggleAll} className="text-xs h-8">
                {allCollapsed ? (
                  <>
                    <ChevronsUpDown className="h-3.5 w-3.5 mr-1" />
                    {tr("Expandir tudo")}
                  </>
                ) : (
                  <>
                    <ChevronsDownUp className="h-3.5 w-3.5 mr-1" />
                    {tr("Recolher tudo")}
                  </>
                )}
              </Button>
            )}
            <Button
              variant="surface"
              size="sm"
              onClick={() => void handleCopyMarkdown()}
              className="text-xs h-8"
              title={tr("Copiar estrutura completa em Markdown")}
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    {tr("Copiado!")}
                  </span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 mr-1" />
                  {tr("Copiar Markdown")}
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Search bar */}
        {totalTopics >= 4 && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr("Filtrar tópicos ou anotações…")}
              aria-label={tr("Filtrar tópicos ou anotações")}
              className="w-full rounded-xl border border-line bg-surface pl-8 pr-8 py-2 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-accent/35"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label={tr("Limpar busca")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-ink-faint hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Filtered Axis Cards */}
      {filteredBranches.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface/60 px-4 py-8 text-center text-xs text-ink-soft">
          {tr('Nenhum tópico encontrado para "{0}".', { 0: search })}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredBranches.map(({ branch, originalIndex, color }) => {
            const subs = branch.subbranches ?? [];
            const isCollapsed = !search.trim() && Boolean(collapsedBranches[originalIndex]);
            const subCount = countBranchNodes(branch);

            return (
              <section
                key={originalIndex}
                className="overflow-hidden rounded-2xl border border-line bg-surface shadow-soft transition-shadow hover:shadow-md"
                style={{ borderLeftWidth: "4px", borderLeftColor: color }}
              >
                <button
                  type="button"
                  onClick={() => toggleBranch(originalIndex)}
                  aria-expanded={!isCollapsed}
                  className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface2/50"
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <span
                      className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold text-white shadow-xs"
                      style={{ backgroundColor: color }}
                    >
                      {originalIndex + 1}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <h4 className="font-serif text-[15px] sm:text-base font-bold leading-snug text-ink break-words">
                        <HighlightText text={branch.name} query={search} />
                      </h4>
                      {branch.annotation && (
                        <p className="text-xs leading-relaxed text-ink-soft break-words">
                          <HighlightText text={branch.annotation} query={search} />
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 pt-0.5">
                    {subCount > 0 && (
                      <span className="rounded-full bg-subtle px-2 py-0.5 font-mono text-[10.5px] font-semibold text-ink-soft">
                        {subCount}
                      </span>
                    )}
                    {subs.length > 0 && (
                      <span className="text-ink-faint">
                        {isCollapsed ? (
                          <ChevronRight className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </span>
                    )}
                  </div>
                </button>

                {!isCollapsed && subs.length > 0 && (
                  <div className="border-t border-line/60 bg-surface2/25 px-4 py-3 sm:px-5">
                    <ul className="space-y-2.5">
                      {subs.map((sub, sIdx) => (
                        <OutlineTreeBranch
                          key={sIdx}
                          node={sub}
                          color={color}
                          query={search}
                          depth={2}
                        />
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function OutlineTreeBranch({
  node,
  color,
  query,
  depth,
}: {
  node: MindmapNode;
  color: string;
  query: string;
  depth: number;
}) {
  const subs = node.subbranches ?? [];
  return (
    <li className="relative pl-4">
      {/* Vertical hierarchy rail */}
      <span
        aria-hidden="true"
        className="absolute left-1 top-2 bottom-1 w-0.5 rounded-full opacity-30"
        style={{ backgroundColor: color }}
      />
      {/* Node marker dot */}
      <span
        aria-hidden="true"
        className={cn(
          "absolute left-0 top-[7px] rounded-full",
          depth === 2 ? "h-2.5 w-2.5" : "h-2 w-2 left-[1px] opacity-75",
        )}
        style={{ backgroundColor: color }}
      />
      <div className="space-y-1">
        <p
          className={cn(
            "leading-relaxed break-words",
            depth === 2
              ? "text-[13.5px] font-semibold text-ink"
              : "text-xs sm:text-[13px] font-medium text-ink-soft",
          )}
        >
          <HighlightText text={node.name} query={query} />
        </p>
        {node.annotation && (
          <p className="rounded-lg bg-surface px-2.5 py-1.5 text-[11.5px] leading-relaxed text-ink-soft border border-line/60">
            <HighlightText text={node.annotation} query={query} />
          </p>
        )}
        {subs.length > 0 && (
          <ul className="mt-2 space-y-2">
            {subs.map((child, idx) => (
              <OutlineTreeBranch
                key={idx}
                node={child}
                color={color}
                query={query}
                depth={depth + 1}
              />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}
