import React, { memo, useMemo, useRef, useState } from "react";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  Move,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "../ui/button";
import { useCanvasViewport } from "@/hooks/useCanvasViewport";
import { tr, useUiLanguage } from "@/lib/ui-language";
import type { MindmapNode } from "@/types";
import {
  collectCollapsibleIds,
  collectLineageIds,
  layoutMindmap,
  mindmapBounds,
  resolveSvgThemeForExport,
  wrapSvgText,
} from "@/lib/mindmap";
import { NodeInspectorCard } from "./NodeInspectorCard";

export const HorizontalTreeCanvas = memo(function HorizontalTreeCanvas({
  data,
  title,
  icon = "🧠",
  fullscreen = false,
}: {
  data: MindmapNode;
  title?: string;
  icon?: string;
  fullscreen?: boolean;
}) {
  useUiLanguage();
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number; nodeId: string | null } | null>(null);

  const collapsibleIds = useMemo(() => collectCollapsibleIds(data), [data]);
  const allCollapsed = collapsibleIds.length > 0 && collapsibleIds.every((id) => collapsedNodes[id]);

  const layout = useMemo(() => {
    const nodes = layoutMindmap(data, false, collapsedNodes);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const connections = nodes
      .filter((node) => node.parentId && byId.has(node.parentId))
      .map((node) => {
        const parent = byId.get(node.parentId!)!;
        return {
          id: node.id,
          parentId: parent.id,
          from: { x: parent.x + parent.width / 2, y: parent.y },
          to: { x: node.x - node.width / 2, y: node.y },
          color: node.color,
          level: node.level,
        };
      });
    return { nodes, connections };
  }, [data, collapsedNodes]);

  const bounds = useMemo(() => mindmapBounds(layout.nodes), [layout]);
  const CANVAS_WIDTH = bounds.width;
  const CANVAS_HEIGHT = bounds.height;

  const surfaceWidth = Math.max(640, CANVAS_WIDTH * 0.9);
  const surfaceHeight = Math.max(480, CANVAS_HEIGHT * 0.9);
  const { containerRef, svgRef, zoomLabelRef, fitView, zoomBy } = useCanvasViewport(
    surfaceWidth,
    surfaceHeight,
    fullscreen,
  );

  const selectedNode = useMemo(
    () => layout.nodes.find((n) => n.id === selectedId) ?? null,
    [layout.nodes, selectedId],
  );
  const activeLineage = useMemo(
    () => collectLineageIds(layout.nodes, selectedId),
    [layout.nodes, selectedId],
  );
  const hasSelection = activeLineage.size > 0;

  const toggleCollapse = (e: React.SyntheticEvent, nodeId: string) => {
    e.stopPropagation();
    setCollapsedNodes((prev) => ({ ...prev, [nodeId]: !prev[nodeId] }));
  };

  const handleToggleAll = () => {
    if (allCollapsed) {
      setCollapsedNodes({});
    } else {
      setCollapsedNodes(Object.fromEntries(collapsibleIds.map((id) => [id, true])));
    }
  };

  const handlePointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    const target = e.target as Element | null;
    if (target?.closest("[data-collapse-btn]")) {
      pointerDownRef.current = null;
      return;
    }
    const nodeId = target?.closest("[data-node-id]")?.getAttribute("data-node-id") ?? null;
    pointerDownRef.current = { x: e.clientX, y: e.clientY, nodeId };
  };

  const handlePointerUpCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerDownRef.current;
    pointerDownRef.current = null;
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return;
    setSelectedId((prev) => (start.nodeId ? (prev === start.nodeId ? null : start.nodeId) : null));
  };

  const handleExportPNG = () => {
    if (!svgRef.current) return;
    try {
      const { svgString, bgHex } = resolveSvgThemeForExport(svgRef.current, CANVAS_WIDTH, CANVAS_HEIGHT);
      const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
      const URLApi = window.URL || window.webkitURL || window;
      const blobURL = URLApi.createObjectURL(svgBlob);

      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement("canvas");
        const scale = Math.min(2, 4096 / Math.max(CANVAS_WIDTH, CANVAS_HEIGHT));
        canvas.width = CANVAS_WIDTH * scale;
        canvas.height = CANVAS_HEIGHT * scale;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URLApi.revokeObjectURL(blobURL);
          return;
        }
        ctx.fillStyle = bgHex;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

        const pngUrl = canvas.toDataURL("image/png");
        const downloadLink = document.createElement("a");
        downloadLink.href = pngUrl;
        downloadLink.download = `${title || "arvore-conceitual"}.png`;
        document.body.appendChild(downloadLink);
        downloadLink.click();
        document.body.removeChild(downloadLink);
        URLApi.revokeObjectURL(blobURL);
      };
      image.onerror = () => URLApi.revokeObjectURL(blobURL);
      image.src = blobURL;
    } catch (err) {
      console.error("Erro ao exportar PNG:", err);
    }
  };

  const handleExportSVG = () => {
    if (!svgRef.current) return;
    const { svgString } = resolveSvgThemeForExport(svgRef.current, CANVAS_WIDTH, CANVAS_HEIGHT);
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title || "arvore-conceitual"}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className={`hianoter-canvas-grid relative flex w-full select-none flex-col overflow-hidden rounded-2xl border border-line bg-paper ${
        fullscreen ? "h-full min-h-0" : "h-[clamp(300px,52dvh,460px)] max-h-[75dvh] sm:h-[580px]"
      }`}
    >
      {/* Controls */}
      <div className="absolute top-2 left-2 sm:top-4 sm:left-4 z-20 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-1 sm:gap-1.5 rounded-xl sm:rounded-2xl border border-line/80 bg-surface/95 backdrop-blur-md p-1 sm:p-1.5 shadow-raise">
        <div className="flex items-center gap-0.5 sm:gap-1 font-mono text-xs text-ink-soft">
          <button
            type="button"
            onClick={() => zoomBy(1 / 1.2)}
            aria-label={tr("Diminuir Zoom")}
            className="flex min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 items-center justify-center rounded-lg hover:bg-subtle transition-colors touch-tap"
            title="Diminuir Zoom"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <output
            ref={zoomLabelRef}
            aria-label="Nível de zoom"
            className="px-1 sm:px-2 font-bold min-w-[38px] sm:min-w-[44px] text-center text-ink text-[11px] sm:text-xs tabular-nums"
          >
            100%
          </output>
          <button
            type="button"
            onClick={() => zoomBy(1.2)}
            aria-label={tr("Aumentar Zoom")}
            className="flex min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 items-center justify-center rounded-lg hover:bg-subtle transition-colors touch-tap"
            title="Aumentar Zoom"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={fitView}
            aria-label={tr("Ajustar mapa à tela")}
            className="flex min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 items-center justify-center rounded-lg hover:bg-subtle transition-colors text-ink-soft hover:text-ink touch-tap"
            title="Ajustar mapa à tela"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>

        {collapsibleIds.length > 0 && (
          <>
            <div className="h-4 w-px bg-line" />
            <button
              type="button"
              onClick={handleToggleAll}
              aria-label={allCollapsed ? tr("Expandir todos os ramos") : tr("Recolher sub-ramos")}
              className="flex min-h-11 min-w-11 sm:min-h-9 sm:min-w-0 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-medium text-ink-soft hover:bg-subtle hover:text-ink transition-colors touch-tap"
              title={allCollapsed ? tr("Expandir todos os ramos") : tr("Recolher sub-ramos")}
            >
              {allCollapsed ? (
                <ChevronsUpDown className="h-4 w-4" />
              ) : (
                <ChevronsDownUp className="h-4 w-4" />
              )}
              <span className="hidden md:inline">
                {allCollapsed ? tr("Expandir") : tr("Recolher")}
              </span>
            </button>
          </>
        )}

        <div className="h-4 w-px bg-line" />

        <div className="flex items-center gap-1">
          <Button
            variant="surface"
            size="sm"
            onClick={handleExportPNG}
            className="min-h-11 sm:min-h-8 text-[11px] sm:text-xs px-2.5 font-medium rounded-lg"
            title="Exportar Imagem PNG em Alta Resolução"
          >
            <Download className="h-3.5 w-3.5 mr-1" />
            <span>PNG</span>
          </Button>
          <Button
            variant="surface"
            size="sm"
            onClick={handleExportSVG}
            className="min-h-11 sm:min-h-8 text-[11px] sm:text-xs px-2.5 font-medium rounded-lg"
            title="Exportar Vetor SVG"
          >
            <span>SVG</span>
          </Button>
        </div>
      </div>

      <div className="absolute bottom-2.5 left-2.5 sm:bottom-4 sm:left-4 z-20 flex items-center gap-1.5 rounded-lg sm:rounded-xl bg-surface/90 backdrop-blur-xs border border-line/60 px-2.5 py-1 text-[10px] sm:text-[11px] text-ink-faint shadow-xs pointer-events-none">
        <Move className="h-3 w-3 text-accent shrink-0" />
        <span className="hidden sm:inline">
          {tr("Arraste para mover · Role para ampliar · Clique em um nó para detalhar")}
        </span>
        <span className="sm:hidden">
          {fullscreen
            ? tr("Arraste para mover · Pinça para ampliar")
            : tr("Use dois dedos para mover e ampliar")}
        </span>
      </div>

      {/* Floating Inspector */}
      <NodeInspectorCard selected={selectedNode} onClose={() => setSelectedId(null)} />

      {/* Interactive Drag Canvas */}
      <div
        ref={containerRef}
        role="region"
        aria-label="Árvore interativa"
        tabIndex={0}
        onPointerDownCapture={handlePointerDownCapture}
        onPointerUpCapture={handlePointerUpCapture}
        style={{ touchAction: fullscreen ? "none" : "auto" }}
        className="w-full h-full min-h-0 overflow-hidden select-none cursor-grab data-[interacting=true]:cursor-grabbing focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      >
        <svg
          ref={svgRef}
          width="100%"
          height="100%"
          viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}
          shapeRendering="geometricPrecision"
          textRendering="optimizeLegibility"
          style={{
            width: surfaceWidth,
            height: surfaceHeight,
            maxWidth: "none",
            transformOrigin: "0 0",
            userSelect: "none",
          }}
          className="overflow-visible w-full h-full pointer-events-none"
        >
          <defs>
            <linearGradient id="treeRootGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#0f766e" />
              <stop offset="100%" stopColor="#115e59" />
            </linearGradient>
            <filter id="treeNodeShadow" x="-15%" y="-20%" width="130%" height="150%">
              <feDropShadow dx="0" dy="4" stdDeviation="6" floodColor="#0f172a" floodOpacity="0.09" />
            </filter>
            <filter id="treeRootShadow" x="-20%" y="-25%" width="140%" height="160%">
              <feDropShadow dx="0" dy="8" stdDeviation="12" floodColor="#0f766e" floodOpacity="0.26" />
            </filter>
          </defs>

          {/* Connections anchored cleanly to right -> left card ports */}
          <g className="pointer-events-none">
            {layout.connections.map((c) => {
              const dx = c.to.x - c.from.x;
              const pathData = `M ${c.from.x} ${c.from.y} C ${c.from.x + dx * 0.52} ${c.from.y}, ${c.to.x - dx * 0.48} ${c.to.y}, ${c.to.x} ${c.to.y}`;
              const inLineage = !hasSelection || (activeLineage.has(c.id) && activeLineage.has(c.parentId));
              return (
                <g key={`tree-conn-${c.id}`} opacity={inLineage ? 1 : 0.22}>
                  {c.level === 1 && (
                    <path
                      d={pathData}
                      fill="none"
                      stroke={c.color}
                      strokeWidth="6.5"
                      strokeOpacity="0.12"
                      strokeLinecap="round"
                    />
                  )}
                  <path
                    d={pathData}
                    fill="none"
                    stroke={c.color}
                    strokeWidth={c.level === 1 ? 2.8 : 2}
                    strokeOpacity={c.level === 1 ? 0.85 : 0.65}
                    strokeLinecap="round"
                  />
                  {/* Subtle connection port dot on target edge */}
                  <circle cx={c.to.x} cy={c.to.y} r="3.2" fill={c.color} />
                </g>
              );
            })}
          </g>

          {/* Nodes */}
          <g className="pointer-events-auto">
            {layout.nodes.map((n) => {
              const hasChildren = (n.node.subbranches || []).length > 0;
              const isCollapsed = Boolean(collapsedNodes[n.id]);
              const isSelected = selectedId === n.id;
              const dimmed = hasSelection && !activeLineage.has(n.id);
              const hw = n.width / 2;
              const hh = n.height / 2;

              if (n.level === 0) {
                const lines = wrapSvgText(n.node.name, 26, 2);
                const mainCount = (n.node.subbranches || []).length;
                return (
                  <g
                    key={n.id}
                    data-node-id={n.id}
                    aria-label={n.node.name}
                    transform={`translate(${n.x}, ${n.y})`}
                    className="cursor-pointer select-none"
                  >
                    <title>{n.node.name}</title>
                    <rect
                      x={-hw - 6}
                      y={-hh - 6}
                      width={n.width + 12}
                      height={n.height + 12}
                      rx="30"
                      fill="none"
                      stroke="#14b8a6"
                      strokeWidth="1.5"
                      strokeOpacity={isSelected ? "0.7" : "0.24"}
                    />
                    <rect
                      x={-hw}
                      y={-hh}
                      width={n.width}
                      height={n.height}
                      rx="24"
                      fill="url(#treeRootGrad)"
                      stroke="#2dd4bf"
                      strokeWidth={isSelected ? "2.5" : "1.8"}
                      filter="url(#treeRootShadow)"
                    />
                    <text
                      x="0"
                      y={-hh + 25}
                      textAnchor="middle"
                      fill="#99f6e4"
                      fontSize="11"
                      fontWeight="700"
                      letterSpacing="1.1"
                      fontFamily="sans-serif"
                      className="pointer-events-none"
                    >
                      {icon} {tr("ÁRVORE CONCEITUAL")} · {mainCount}
                    </text>
                    {lines.map((line, idx) => (
                      <text
                        key={idx}
                        x="0"
                        y={lines.length === 1 ? 12 : idx === 0 ? 4 : 24}
                        textAnchor="middle"
                        fill="#ffffff"
                        fontSize="15"
                        fontWeight="800"
                        fontFamily="serif"
                        className="pointer-events-none"
                      >
                        {line}
                      </text>
                    ))}
                  </g>
                );
              }

              if (n.level === 1) {
                const lines = wrapSvgText(n.node.name, 24, 2);
                const annLines = n.node.annotation ? wrapSvgText(n.node.annotation, 30, 1) : [];
                const titleStartY = annLines.length
                  ? lines.length === 1
                    ? -6
                    : -14
                  : lines.length === 1
                  ? 5
                  : -4;

                return (
                  <g
                    key={n.id}
                    data-node-id={n.id}
                    aria-label={n.node.name}
                    transform={`translate(${n.x}, ${n.y})`}
                    opacity={dimmed ? 0.34 : 1}
                    className="cursor-pointer select-none"
                  >
                    <title>{n.node.name}</title>
                    <rect
                      x={-hw}
                      y={-hh}
                      width={n.width}
                      height={n.height}
                      rx="16"
                      fill="var(--diagram-card)"
                      stroke={n.color}
                      strokeOpacity={isSelected ? "1" : "0.65"}
                      strokeWidth={isSelected ? "2.6" : "1.8"}
                      filter="url(#treeNodeShadow)"
                    />
                    <rect
                      x={-hw + 2}
                      y={-hh + 9}
                      width="5"
                      height={n.height - 18}
                      rx="2.5"
                      fill={n.color}
                    />
                    {n.order !== undefined && (
                      <g transform={`translate(${-hw + 25}, ${-hh + 21})`}>
                        <circle cx="0" cy="0" r="11.5" fill={n.color} />
                        <text
                          x="0"
                          y="4"
                          textAnchor="middle"
                          fill="#ffffff"
                          fontSize="11"
                          fontWeight="800"
                          fontFamily="sans-serif"
                          className="pointer-events-none"
                        >
                          {n.order}
                        </text>
                      </g>
                    )}
                    {lines.map((line, idx) => (
                      <text
                        key={idx}
                        x={-hw + 44}
                        y={titleStartY + idx * 18}
                        textAnchor="start"
                        fill="var(--diagram-ink)"
                        fontSize="13.5"
                        fontWeight="700"
                        fontFamily="serif"
                        className="pointer-events-none"
                      >
                        {line}
                      </text>
                    ))}
                    {annLines.length > 0 && (
                      <text
                        x={-hw + 44}
                        y={titleStartY + lines.length * 18 + 3}
                        textAnchor="start"
                        fill="var(--diagram-ink-soft)"
                        fontSize="11"
                        fontFamily="sans-serif"
                        className="pointer-events-none"
                      >
                        {annLines[0]}
                      </text>
                    )}
                    {hasChildren && (
                      <g
                        data-collapse-btn="true"
                        role="button"
                        tabIndex={0}
                        aria-label={`${isCollapsed ? "Expandir" : "Recolher"} ${n.node.name}`}
                        aria-expanded={!isCollapsed}
                        transform={`translate(${hw}, 0)`}
                        onClick={(e) => toggleCollapse(e, n.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleCollapse(e, n.id);
                          }
                        }}
                        className="cursor-pointer pointer-events-auto"
                      >
                        <rect
                          x={isCollapsed ? -15 : -10.5}
                          y="-10.5"
                          width={isCollapsed ? 30 : 21}
                          height="21"
                          rx="10.5"
                          fill={isCollapsed ? n.color : "var(--diagram-pill-bg)"}
                          stroke={isCollapsed ? "var(--diagram-card)" : n.color}
                          strokeWidth="1.5"
                        />
                        <text
                          x="0"
                          y="4"
                          textAnchor="middle"
                          fontSize="10.5"
                          fontWeight="800"
                          fontFamily="sans-serif"
                          fill={isCollapsed ? "#ffffff" : "var(--diagram-ink)"}
                          className="pointer-events-none"
                        >
                          {isCollapsed ? `+${n.descendantCount}` : "−"}
                        </text>
                      </g>
                    )}
                  </g>
                );
              }

              // Level 2+ Nodes
              const lines = wrapSvgText(n.node.name, 25, 2);
              const annLines = n.node.annotation ? wrapSvgText(n.node.annotation, 28, 1) : [];
              const textStartY = annLines.length
                ? lines.length === 1
                  ? -4
                  : -11
                : lines.length === 1
                ? 4
                : -4;

              return (
                <g
                  key={n.id}
                  data-node-id={n.id}
                  aria-label={n.node.name}
                  transform={`translate(${n.x}, ${n.y})`}
                  opacity={dimmed ? 0.32 : 1}
                  className="cursor-pointer select-none"
                >
                  <title>{n.node.name}</title>
                  <rect
                    x={-hw}
                    y={-hh}
                    width={n.width}
                    height={n.height}
                    rx="13"
                    fill="var(--diagram-card-sub)"
                    stroke={isSelected ? n.color : "var(--diagram-border)"}
                    strokeWidth={isSelected ? "2.2" : "1.4"}
                    filter="url(#treeNodeShadow)"
                  />
                  <rect
                    x={-hw + 2}
                    y={-hh + 8}
                    width="3.5"
                    height={n.height - 16}
                    rx="2"
                    fill={n.color}
                    opacity="0.85"
                  />
                  {lines.map((line, idx) => (
                    <text
                      key={idx}
                      x={-hw + 16}
                      y={textStartY + idx * 15.5}
                      textAnchor="start"
                      fill="var(--diagram-ink)"
                      fontSize="12"
                      fontWeight="600"
                      fontFamily="sans-serif"
                      className="pointer-events-none"
                    >
                      {line}
                    </text>
                  ))}
                  {annLines.length > 0 && (
                    <text
                      x={-hw + 16}
                      y={textStartY + lines.length * 15.5 + 2}
                      textAnchor="start"
                      fill="var(--diagram-ink-soft)"
                      fontSize="10.2"
                      fontFamily="sans-serif"
                      className="pointer-events-none"
                    >
                      {annLines[0]}
                    </text>
                  )}
                  {hasChildren && (
                    <g
                      data-collapse-btn="true"
                      role="button"
                      tabIndex={0}
                      aria-label={`${isCollapsed ? "Expandir" : "Recolher"} ${n.node.name}`}
                      aria-expanded={!isCollapsed}
                      transform={`translate(${hw}, 0)`}
                      onClick={(e) => toggleCollapse(e, n.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          toggleCollapse(e, n.id);
                        }
                      }}
                      className="cursor-pointer pointer-events-auto"
                    >
                      <rect
                        x={isCollapsed ? -14 : -9.5}
                        y="-9.5"
                        width={isCollapsed ? 28 : 19}
                        height="19"
                        rx="9.5"
                        fill={isCollapsed ? n.color : "var(--diagram-pill-bg)"}
                        stroke={isCollapsed ? "var(--diagram-card)" : n.color}
                        strokeWidth="1.25"
                      />
                      <text
                        x="0"
                        y="3.5"
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="800"
                        fontFamily="sans-serif"
                        fill={isCollapsed ? "#ffffff" : "var(--diagram-ink)"}
                        className="pointer-events-none"
                      >
                        {isCollapsed ? `+${n.descendantCount}` : "−"}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
});
