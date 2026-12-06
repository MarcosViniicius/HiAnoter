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
import { MindmapPaint } from "./MindmapPaint";

export const RadialMindmapCanvas = memo(function RadialMindmapCanvas({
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

  const nodePositions = useMemo(
    () => layoutMindmap(data, true, collapsedNodes),
    [data, collapsedNodes],
  );
  const bounds = useMemo(() => mindmapBounds(nodePositions), [nodePositions]);
  const CANVAS_WIDTH = bounds.width;
  const CANVAS_HEIGHT = bounds.height;

  const surfaceWidth = Math.max(640, CANVAS_WIDTH * 0.9);
  const surfaceHeight = Math.max(480, CANVAS_HEIGHT * 0.9);
  const openingFocus = useMemo(() => {
    const root = nodePositions[0];
    const branch = nodePositions.filter((node) => node.level === 1)
      .sort((a, b) => Math.abs(a.x - root.x) - Math.abs(b.x - root.x))[0];
    if (!branch) return undefined;

    // The SVG centers its viewBox when the display and diagram proportions differ.
    const scale = Math.min(surfaceWidth / bounds.width, surfaceHeight / bounds.height);
    const project = (node: typeof root) => ({
      x: (surfaceWidth - bounds.width * scale) / 2 + (node.x - node.width / 2 - bounds.x) * scale,
      y: (surfaceHeight - bounds.height * scale) / 2 + (node.y - node.height / 2 - bounds.y) * scale,
      width: node.width * scale,
      height: node.height * scale,
    });
    const rootRect = project(root);
    const branchRect = project(branch);
    const x = Math.min(rootRect.x, branchRect.x);
    const y = Math.min(rootRect.y, branchRect.y);
    return {
      zoom: 0.8 / scale,
      root: rootRect,
      group: {
        x,
        y,
        width: Math.max(rootRect.x + rootRect.width, branchRect.x + branchRect.width) - x,
        height: Math.max(rootRect.y + rootRect.height, branchRect.y + branchRect.height) - y,
      },
    };
  }, [nodePositions, bounds, surfaceWidth, surfaceHeight]);
  const { containerRef, svgRef, zoomLabelRef, fitView, zoomBy } = useCanvasViewport(
    surfaceWidth,
    surfaceHeight,
    fullscreen,
    openingFocus,
  );

  const selectedNode = useMemo(
    () => nodePositions.find((n) => n.id === selectedId) ?? null,
    [nodePositions, selectedId],
  );
  const activeLineage = useMemo(
    () => collectLineageIds(nodePositions, selectedId),
    [nodePositions, selectedId],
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

  // Export as PNG (High-Res 2x with resolved light/dark theme colors)
  const handleExportPNG = async () => {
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
        downloadLink.download = `${title || "mapa-mental-radial"}.png`;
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

  // Export as SVG
  const handleExportSVG = () => {
    if (!svgRef.current) return;
    const { svgString } = resolveSvgThemeForExport(svgRef.current, CANVAS_WIDTH, CANVAS_HEIGHT);
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title || "mapa-mental-radial"}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const posById = useMemo(() => new Map(nodePositions.map((n) => [n.id, n])), [nodePositions]);

  return (
    <div
      className={`hianoter-canvas-grid relative flex w-full select-none flex-col overflow-hidden rounded-2xl border border-line bg-paper ${
        fullscreen ? "h-full min-h-0" : "h-[clamp(300px,52dvh,460px)] max-h-[75dvh] sm:h-[580px]"
      }`}
    >
      {/* Floating Canvas Toolbar */}
      <div data-map-toolbar className="absolute top-2 left-2 sm:top-4 sm:left-4 z-20 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-1 sm:gap-1.5 rounded-xl sm:rounded-2xl border border-line/80 bg-surface/95 backdrop-blur-md p-1 sm:p-1.5 shadow-raise">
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
            className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-2 text-ink-soft transition-colors hover:bg-subtle hover:text-ink touch-tap sm:min-h-9 sm:min-w-9"
            title="Ajustar mapa à tela"
          >
            <RotateCcw className="h-4 w-4" />
            <span className="font-sans text-[11px] font-semibold sm:hidden">{tr("Mapa inteiro")}</span>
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

        {/* Export Buttons */}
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

      {/* Helpful Hint */}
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

      {/* Floating Inspector when a node is selected */}
      <NodeInspectorCard selected={selectedNode} onClose={() => setSelectedId(null)} />

      {/* Interactive Pan/Zoom Canvas */}
      <div
        ref={containerRef}
        role="region"
        aria-label="Mapa mental interativo"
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
          <MindmapPaint prefix="radial" />

          {/* 1. Organic Curved Bézier Connectors */}
          <g className="mindmap-connectors pointer-events-none">
            {nodePositions
              .filter((p) => p.parentPos)
              .map((p) => {
                const parent = p.parentId ? posById.get(p.parentId) : undefined;
                const x1 = parent ? parent.x : p.parentPos!.x;
                const y1 = parent ? parent.y : p.parentPos!.y;
                const x2 = p.x;
                const y2 = p.y;
                const dx = x2 - x1;
                const dy = y2 - y1;

                // Smooth organic S-curve radiating cleanly from parent toward child
                const cx1 = x1 + dx * 0.42;
                const cy1 = y1 + dy * 0.08;
                const cx2 = x1 + dx * 0.58;
                const cy2 = y2 - dy * 0.08;
                const pathData = `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`;

                const inLineage = !hasSelection || (activeLineage.has(p.id) && (!p.parentId || activeLineage.has(p.parentId)));
                const strokeWidth = p.level === 1 ? 2.3 : 1.6;

                return (
                  <g key={`conn-${p.id}`} opacity={inLineage ? 1 : 0.22}>
                    {p.level === 1 && (
                      <path
                        d={pathData}
                        fill="none"
                        stroke={p.color}
                        strokeWidth={strokeWidth + 5}
                        strokeLinecap="round"
                        strokeOpacity={0.09}
                      />
                    )}
                    <path
                      d={pathData}
                      fill="none"
                      stroke={p.color}
                      strokeWidth={strokeWidth}
                      strokeLinecap="round"
                      strokeOpacity={p.level === 1 ? 0.78 : 0.62}
                    />
                  </g>
                );
              })}
          </g>

          {/* 2. Nodes Layer */}
          <g className="mindmap-nodes pointer-events-auto">
            {nodePositions.map((pos) => {
              const isRoot = pos.level === 0;
              const isMain = pos.level === 1;
              const hasChildren = (pos.node.subbranches || []).length > 0;
              const isCollapsed = Boolean(collapsedNodes[pos.id]);
              const isSelected = selectedId === pos.id;
              const dimmed = hasSelection && !activeLineage.has(pos.id);
              const hw = pos.width / 2;
              const hh = pos.height / 2;

              if (isRoot) {
                const lines = wrapSvgText(pos.node.name, 26, 2);
                const mainCount = (pos.node.subbranches || []).length;
                return (
                  <g
                    key={pos.id}
                    data-node-id={pos.id}
                    aria-label={pos.node.name}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    className="cursor-pointer select-none"
                  >
                    <title>{pos.node.name}</title>
                    {/* Subtle Ambient Outer Ring */}
                    <rect
                      x={-hw - 7}
                      y={-hh - 7}
                      width={pos.width + 14}
                      height={pos.height + 14}
                      rx="36"
                      fill="none"
                      stroke="var(--diagram-root-rim)"
                      strokeWidth="1.5"
                      strokeOpacity={isSelected ? "0.7" : "0.25"}
                    />
                    {/* Root Card */}
                    <rect
                      x={-hw}
                      y={-hh}
                      width={pos.width}
                      height={pos.height}
                      rx="29"
                      fill="url(#radialRootGrad)"
                      stroke="var(--diagram-root-rim)"
                      strokeWidth={isSelected ? "2.5" : "1.5"}
                      filter="url(#radialRootShadow)"
                    />
                    <text
                      x="0"
                      y={-hh + 26}
                      textAnchor="middle"
                      fill="var(--diagram-root-meta)"
                      fontSize="11"
                      fontWeight="700"
                      letterSpacing="1.2"
                      fontFamily="sans-serif"
                      className="pointer-events-none select-none"
                    >
                      {icon} {tr("MAPA MENTAL")} · {mainCount}
                    </text>
                    {lines.map((line, idx) => (
                      <text
                        key={idx}
                        x="0"
                        y={lines.length === 1 ? 12 : idx === 0 ? 4 : 25}
                        textAnchor="middle"
                        fill="var(--diagram-root-ink)"
                        fontSize="15.5"
                        fontWeight="800"
                        fontFamily="'Fraunces Variable', Georgia, serif"
                        className="pointer-events-none select-none"
                      >
                        {line}
                      </text>
                    ))}
                  </g>
                );
              }

              if (isMain) {
                const lines = wrapSvgText(pos.node.name, 24, 2);
                const annLines = pos.node.annotation ? wrapSvgText(pos.node.annotation, 32, 1) : [];
                const titleStartY = annLines.length
                  ? lines.length === 1
                    ? -6
                    : -14
                  : lines.length === 1
                  ? 5
                  : -4;

                return (
                  <g
                    key={pos.id}
                    data-node-id={pos.id}
                    aria-label={pos.node.name}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    opacity={dimmed ? 0.35 : 1}
                    className="cursor-pointer select-none"
                  >
                    <title>{pos.node.name}</title>
                    {/* Elevated Card */}
                    <rect
                      x={-hw}
                      y={-hh}
                      width={pos.width}
                      height={pos.height}
                      rx="22"
                      fill="url(#radialBranchGrad)"
                      stroke={isSelected ? pos.color : "var(--diagram-border)"}
                      strokeWidth={isSelected ? "2.6" : "1.5"}
                      filter="url(#radialNodeShadow)"
                    />
                    {/* Colored Accent Left Rail */}
                    <rect
                      x={-hw + 4}
                      y={-hh + 13}
                      width="3"
                      height={pos.height - 26}
                      rx="1.5"
                      fill={pos.color}
                    />

                    {/* Order Pill Badge */}
                    {pos.order !== undefined && (
                      <g transform={`translate(${-hw + 26}, ${-hh + 22})`}>
                        <circle cx="0" cy="0" r="12" fill="var(--diagram-pill-bg)" stroke={pos.color} strokeWidth="1.2" />
                        <text
                          x="0"
                          y="4"
                          textAnchor="middle"
                          fill="var(--diagram-ink)"
                          fontSize="11"
                          fontWeight="800"
                          fontFamily="sans-serif"
                          className="pointer-events-none select-none"
                        >
                          {pos.order}
                        </text>
                      </g>
                    )}

                    {/* Multi-line Serif Title */}
                    {lines.map((line, idx) => (
                      <text
                        key={idx}
                        x={-hw + 46}
                        y={titleStartY + idx * 18}
                        textAnchor="start"
                        fill="var(--diagram-ink)"
                        fontSize="13.5"
                        fontWeight="700"
                        fontFamily="'Fraunces Variable', Georgia, serif"
                        className="pointer-events-none select-none"
                      >
                        {line}
                      </text>
                    ))}

                    {/* Subtle Annotation */}
                    {annLines.length > 0 && (
                      <text
                        x={-hw + 46}
                        y={titleStartY + lines.length * 18 + 3}
                        textAnchor="start"
                        fill="var(--diagram-ink-soft)"
                        fontSize="11"
                        fontWeight="500"
                        fontFamily="sans-serif"
                        className="pointer-events-none select-none"
                      >
                        {annLines[0]}
                      </text>
                    )}

                    {/* Collapse / Expand Pill */}
                    {hasChildren && (
                      <g
                        data-collapse-btn="true"
                        role="button"
                        tabIndex={0}
                        aria-label={`${isCollapsed ? "Expandir" : "Recolher"} ${pos.node.name}`}
                        aria-expanded={!isCollapsed}
                        transform={`translate(${hw - 2}, 0)`}
                        onClick={(e) => toggleCollapse(e, pos.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleCollapse(e, pos.id);
                          }
                        }}
                        className="cursor-pointer pointer-events-auto"
                      >
                        <rect
                          x={isCollapsed ? -16 : -11}
                          y="-11"
                          width={isCollapsed ? 32 : 22}
                          height="22"
                          rx="11"
                          fill={isCollapsed ? pos.color : "var(--diagram-pill-bg)"}
                          stroke={isCollapsed ? "var(--diagram-card)" : pos.color}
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
                          className="pointer-events-none select-none"
                        >
                          {isCollapsed ? `+${pos.descendantCount}` : "−"}
                        </text>
                      </g>
                    )}
                  </g>
                );
              }

              // Level 2+ Sub-branch Node
              const lines = wrapSvgText(pos.node.name, 25, 2);
              const annLines = pos.node.annotation ? wrapSvgText(pos.node.annotation, 28, 1) : [];
              const textStartY = annLines.length
                ? lines.length === 1
                  ? -4
                  : -11
                : lines.length === 1
                ? 4
                : -4;

              return (
                <g
                  key={pos.id}
                  data-node-id={pos.id}
                  aria-label={pos.node.name}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  opacity={dimmed ? 0.32 : 1}
                  className="cursor-pointer select-none"
                >
                  <title>{pos.node.name}</title>
                  <rect
                    x={-hw}
                    y={-hh}
                    width={pos.width}
                    height={pos.height}
                    rx="17"
                    fill="var(--diagram-card-sub)"
                    stroke={isSelected ? pos.color : "var(--diagram-border)"}
                    strokeWidth={isSelected ? "2.2" : "1.4"}
                    filter="url(#radialNodeShadow)"
                  />
                  {/* Subtle Colored Status Dot */}
                  <circle cx={-hw + 14} cy="0" r="4" fill={pos.color} />

                  {lines.map((line, idx) => (
                    <text
                      key={idx}
                      x={-hw + 26}
                      y={textStartY + idx * 15.5}
                      textAnchor="start"
                      fill="var(--diagram-ink)"
                      fontSize="12"
                      fontWeight="600"
                      fontFamily="sans-serif"
                      className="pointer-events-none select-none"
                    >
                      {line}
                    </text>
                  ))}

                  {annLines.length > 0 && (
                    <text
                      x={-hw + 26}
                      y={textStartY + lines.length * 15.5 + 2}
                      textAnchor="start"
                      fill="var(--diagram-ink-soft)"
                      fontSize="10.2"
                      fontWeight="400"
                      fontFamily="sans-serif"
                      className="pointer-events-none select-none"
                    >
                      {annLines[0]}
                    </text>
                  )}

                  {hasChildren && (
                    <g
                      data-collapse-btn="true"
                      role="button"
                      tabIndex={0}
                      aria-label={`${isCollapsed ? "Expandir" : "Recolher"} ${pos.node.name}`}
                      aria-expanded={!isCollapsed}
                      transform={`translate(${hw - 2}, 0)`}
                      onClick={(e) => toggleCollapse(e, pos.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          toggleCollapse(e, pos.id);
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
                        fill={isCollapsed ? pos.color : "var(--diagram-pill-bg)"}
                        stroke={isCollapsed ? "var(--diagram-card)" : pos.color}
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
                        className="pointer-events-none select-none"
                      >
                        {isCollapsed ? `+${pos.descendantCount}` : "−"}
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
