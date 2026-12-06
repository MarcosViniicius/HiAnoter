import { useMemo, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileCode2,
  GitBranch,
  Network,
} from "lucide-react";
import { Button } from "../ui/button";
import { tr, useUiLanguage } from "@/lib/ui-language";
import { copyText } from "@/lib/clipboard";
import {
  layoutMindmap,
  mindmapBounds,
  mindmapFlowchartMermaid,
  mindmapMermaid,
  wrapSvgText,
} from "@/lib/mindmap";
import type { MindmapNode } from "@/types";
import { cn } from "@/lib/utils";
import { MindmapPaint } from "./MindmapPaint";

type MermaidFormat = "mindmap" | "flowchart";

function highlightMermaidLine(line: string) {
  const trimmed = line.trim();
  if (/^(mindmap|flowchart\s+\w+)/.test(trimmed)) {
    return <span className="font-bold text-teal-300">{line}</span>;
  }
  if (trimmed.startsWith("style ")) {
    const parts = line.split(/(#[0-9a-fA-F]{3,8})/);
    return (
      <span className="text-slate-400">
        {parts.map((part, idx) =>
          part.startsWith("#") ? (
            <span key={idx} className="inline-flex items-center gap-1 text-amber-300">
              <span
                className="inline-block h-2 w-2 rounded-full border border-white/30"
                style={{ backgroundColor: part.slice(0, 7) }}
              />
              {part}
            </span>
          ) : (
            <span key={idx}>{part}</span>
          ),
        )}
      </span>
    );
  }
  const tokens = line.split(/(-->|-\.->|"[^"]*"|\broot\b|\bN\d+\b)/g);
  return (
    <>
      {tokens.map((tok, idx) => {
        if (!tok) return null;
        if (tok === "-->" || tok === "-.->") {
          return (
            <span key={idx} className="font-bold text-sky-400">
              {tok}
            </span>
          );
        }
        if (tok.startsWith('"') && tok.endsWith('"')) {
          return (
            <span key={idx} className="text-emerald-300">
              {tok}
            </span>
          );
        }
        if (tok === "root" || /^N\d+$/.test(tok)) {
          return (
            <span key={idx} className="font-semibold text-amber-300">
              {tok}
            </span>
          );
        }
        return (
          <span key={idx} className="text-slate-300">
            {tok}
          </span>
        );
      })}
    </>
  );
}

/** Crisp offline vector preview synchronized with the Mermaid diagram format. */
function MermaidOfflinePreview({
  data,
  format,
}: {
  data: MindmapNode;
  format: MermaidFormat;
}) {
  const isRadial = format === "mindmap";
  const nodes = useMemo(() => layoutMindmap(data, isRadial, {}), [data, isRadial]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const bounds = useMemo(() => mindmapBounds(nodes), [nodes]);

  return (
    <div className="hianoter-canvas-grid relative overflow-hidden rounded-2xl border border-line bg-paper p-3">
      <div className="mb-2 flex items-center justify-between text-[11px] text-ink-soft">
        <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
          <Eye className="h-3.5 w-3.5 text-accent-ink" />
          {format === "mindmap"
            ? tr("Prévia visual · Mermaid Mindmap")
            : tr("Prévia visual · Flowchart LR")}
        </span>
        <span className="rounded-md bg-subtle px-2 py-0.5 font-mono text-[10px] text-ink-soft">
          {nodes.length} {tr("nós")}
        </span>
      </div>
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}
          className="mx-auto block h-[260px] sm:h-[340px] w-full"
          preserveAspectRatio="xMidYMid meet"
        >
          <MindmapPaint prefix="mermaidPreview" />
          {/* Edges */}
          <g>
            {nodes
              .filter((n) => n.parentId && byId.has(n.parentId))
              .map((n) => {
                const parent = byId.get(n.parentId!)!;
                const x1 = isRadial ? parent.x : parent.x + parent.width / 2;
                const y1 = parent.y;
                const x2 = isRadial ? n.x : n.x - n.width / 2;
                const y2 = n.y;
                const dx = x2 - x1;
                const d = `M ${x1} ${y1} C ${x1 + dx * 0.48} ${y1}, ${x2 - dx * 0.48} ${y2}, ${x2} ${y2}`;
                return (
                  <path
                    key={`m-edge-${n.id}`}
                    d={d}
                    fill="none"
                    stroke={n.color}
                    strokeWidth={n.level === 1 ? 2.3 : 1.6}
                    strokeDasharray={!isRadial && n.level > 1 ? "5 4" : undefined}
                    strokeOpacity={0.75}
                    strokeLinecap="round"
                  />
                );
              })}
          </g>
          {/* Nodes */}
          <g>
            {nodes.map((n) => {
              const hw = n.width / 2;
              const hh = n.height / 2;
              const lines = wrapSvgText(n.node.name, n.level === 0 ? 24 : 22, 2);
              const isRoot = n.level === 0;
              return (
                <g key={`m-node-${n.id}`} transform={`translate(${n.x}, ${n.y})`}>
                  <rect
                    x={-hw}
                    y={-hh}
                    width={n.width}
                    height={n.height}
                    rx={isRoot ? 29 : n.level === 1 ? 22 : 17}
                    fill={isRoot ? "url(#mermaidPreviewRootGrad)" : "url(#mermaidPreviewBranchGrad)"}
                    stroke={isRoot ? "var(--diagram-root-rim)" : "var(--diagram-border)"}
                    strokeWidth="1.5"
                  />
                  {lines.map((line, idx) => (
                    <text
                      key={idx}
                      x="0"
                      y={lines.length === 1 ? 4.5 : idx === 0 ? -4 : 13}
                      textAnchor="middle"
                      fill={isRoot ? "var(--diagram-root-ink)" : "var(--diagram-ink)"}
                      fontSize={isRoot ? 14 : n.level === 1 ? 12.5 : 11.5}
                      fontWeight={isRoot || n.level === 1 ? 700 : 600}
                      fontFamily={isRoot ? "'Fraunces Variable', Georgia, serif" : "sans-serif"}
                    >
                      {line}
                    </text>
                  ))}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
}

export function MermaidStudioView({
  data,
  title,
}: {
  data: MindmapNode;
  title?: string;
}) {
  useUiLanguage();
  const [format, setFormat] = useState<MermaidFormat>("mindmap");
  const [showPreview, setShowPreview] = useState(true);
  const [copiedMode, setCopiedMode] = useState<"raw" | "fenced" | null>(null);
  const [copyError, setCopyError] = useState("");

  const code = useMemo(
    () => (format === "mindmap" ? mindmapMermaid(data) : mindmapFlowchartMermaid(data)),
    [data, format],
  );
  const lines = useMemo(() => code.split("\n"), [code]);

  const handleCopy = async (fenced: boolean) => {
    try {
      setCopyError("");
      const payload = fenced ? `\`\`\`mermaid\n${code}\n\`\`\`` : code;
      await copyText(payload);
      setCopiedMode(fenced ? "fenced" : "raw");
      setTimeout(() => setCopiedMode(null), 2000);
    } catch {
      setCopyError(tr("Não foi possível copiar o mapa. Tente baixar o arquivo Mermaid."));
    }
  };

  const handleDownload = () => {
    const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title || "mapa-mental"}-${format}.mmd`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Studio Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-2xl border border-line bg-surface2/50 p-3">
        {/* Format Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-line bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setFormat("mindmap")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors",
                format === "mindmap"
                  ? "bg-accent text-white shadow-xs"
                  : "text-ink-soft hover:text-ink",
              )}
            >
              <Network className="h-3.5 w-3.5" />
              <span>Mindmap</span>
            </button>
            <button
              type="button"
              onClick={() => setFormat("flowchart")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors",
                format === "flowchart"
                  ? "bg-accent text-white shadow-xs"
                  : "text-ink-soft hover:text-ink",
              )}
            >
              <GitBranch className="h-3.5 w-3.5" />
              <span>{tr("Fluxograma")}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-soft hover:text-ink transition-colors"
          >
            {showPreview ? <Code2 className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            <span>{showPreview ? tr("Ocultar prévia") : tr("Mostrar prévia")}</span>
          </button>
        </div>

        {/* Export Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="surface"
            size="sm"
            onClick={() => void handleCopy(false)}
            className="text-xs h-8"
          >
            {copiedMode === "raw" ? (
              <>
                <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  {tr("Copiado!")}
                </span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 mr-1" />
                {tr("Copiar código")}
              </>
            )}
          </Button>

          <Button
            variant="surface"
            size="sm"
            onClick={() => void handleCopy(true)}
            className="text-xs h-8"
            title={tr("Copia já dentro de ```mermaid para colar no Notion, Obsidian ou GitHub")}
          >
            {copiedMode === "fenced" ? (
              <>
                <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  {tr("Bloco copiado!")}
                </span>
              </>
            ) : (
              <>
                <FileCode2 className="h-3.5 w-3.5 mr-1 text-accent-ink" />
                {tr("Bloco .md")}
              </>
            )}
          </Button>

          <Button variant="surface" size="sm" onClick={handleDownload} className="text-xs h-8">
            <Download className="h-3.5 w-3.5 mr-1" />
            {tr("Baixar .mmd")}
          </Button>
        </div>
      </div>

      {copyError && (
        <p role="alert" className="text-xs text-danger-fg">
          {copyError}
        </p>
      )}

      {/* Visual Preview */}
      {showPreview && <MermaidOfflinePreview data={data} format={format} />}

      {/* Syntax-Highlighted Code Block with Line Numbers */}
      <div className="overflow-hidden rounded-2xl border border-line bg-[#0f172a] shadow-soft">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-2 text-[11px] font-mono text-slate-400">
          <span className="flex items-center gap-2">
            <span className="inline-flex gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500/70" />
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" />
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
            </span>
            <span className="font-semibold text-slate-200">
              {format === "mindmap" ? "diagram.mindmap.mmd" : "diagram.flowchart.mmd"}
            </span>
          </span>
          <span>
            {lines.length} {tr("linhas")} · Notion · Obsidian · GitHub
          </span>
        </div>
        <div className="overflow-x-auto p-4 font-mono text-xs leading-6">
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, idx) => (
                <tr key={idx} className="hover:bg-white/5">
                  <td className="select-none pr-4 text-right text-[11px] text-slate-500 align-top w-8">
                    {idx + 1}
                  </td>
                  <td className="whitespace-pre text-slate-200 align-top">
                    {highlightMermaidLine(line)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
