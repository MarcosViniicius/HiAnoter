import React, { memo, useMemo, useState } from "react";
import {
  Download,
  Move,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "../ui/button";
import { useCanvasViewport } from "@/hooks/useCanvasViewport";
import type { MindmapNode } from "@/types";
import { layoutMindmap, mindmapBounds, MINDMAP_COLORS as DEFAULT_COLORS } from "@/lib/mindmap";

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
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});

  const nodePositions = useMemo(() => layoutMindmap(data, true, collapsedNodes), [data, collapsedNodes]);
  const bounds = useMemo(() => mindmapBounds(nodePositions), [nodePositions]);
  const CANVAS_WIDTH = bounds.width;
  const CANVAS_HEIGHT = bounds.height;

  const surfaceWidth = Math.max(640, CANVAS_WIDTH * 0.9);
  const surfaceHeight = Math.max(480, CANVAS_HEIGHT * 0.9);
  const { containerRef, svgRef, zoomLabelRef, fitView, zoomBy } = useCanvasViewport(surfaceWidth, surfaceHeight, fullscreen);

  // Toggle Collapse
  const toggleCollapse = (e: React.SyntheticEvent, nodeId: string) => {
    e.stopPropagation();
    setCollapsedNodes((prev) => ({ ...prev, [nodeId]: !prev[nodeId] }));
  };

  // Export as PNG (Ultra HD 3x)
  const handleExportPNG = async () => {
    if (!svgRef.current) return;
    try {
      // Clona o SVG, força dimensões numéricas reais e reseta qualquer zoom/pan de tela
      const clone = svgRef.current.cloneNode(true) as SVGSVGElement;
      clone.setAttribute("width", String(CANVAS_WIDTH));
      clone.setAttribute("height", String(CANVAS_HEIGHT));
      clone.style.transform = "none";
      clone.removeAttribute("style");

      const svgString = new XMLSerializer().serializeToString(clone);
      const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
      const URL = window.URL || window.webkitURL || window;
      const blobURL = URL.createObjectURL(svgBlob);

      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement("canvas");
        const scale = Math.min(2, 4096 / Math.max(CANVAS_WIDTH, CANVAS_HEIGHT)); // Exporta sem alocar centenas de MB; alta resolução 3x
        canvas.width = CANVAS_WIDTH * scale;
        canvas.height = CANVAS_HEIGHT * scale;
        const ctx = canvas.getContext("2d");
        if (!ctx) { URL.revokeObjectURL(blobURL); return; }

        ctx.fillStyle = "#faf9f6";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

        const pngUrl = canvas.toDataURL("image/png");
        const downloadLink = document.createElement("a");
        downloadLink.href = pngUrl;
        downloadLink.download = `${title || "mapa-mental-radial"}.png`;
        document.body.appendChild(downloadLink);
        downloadLink.click();
        document.body.removeChild(downloadLink);
        URL.revokeObjectURL(blobURL);
      };
      image.onerror = () => URL.revokeObjectURL(blobURL);
      image.src = blobURL;
    } catch (err) {
      console.error("Erro ao exportar PNG:", err);
    }
  };

  // Export as SVG
  const handleExportSVG = () => {
    if (!svgRef.current) return;
    const clone = svgRef.current.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("width", String(CANVAS_WIDTH));
    clone.setAttribute("height", String(CANVAS_HEIGHT));
    clone.style.transform = "none";
    clone.removeAttribute("style");

    const svgString = new XMLSerializer().serializeToString(clone);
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

  return (
    <div className={`relative flex flex-col w-full rounded-2xl sm:rounded-3xl border border-line bg-paper overflow-hidden select-none shadow-soft ${fullscreen ? "h-full min-h-0" : "h-[460px] sm:h-[580px] min-h-[280px] max-h-[75dvh]"}`}>
      {/* Floating Canvas Toolbar */}
      <div className="absolute top-2.5 left-2.5 sm:top-4 sm:left-4 z-20 flex flex-wrap items-center gap-1.5 sm:gap-2 rounded-xl sm:rounded-2xl border border-line/80 bg-surface/95 backdrop-blur-md p-1 sm:p-1.5 shadow-raise">
        <div className="flex items-center gap-0.5 sm:gap-1 font-mono text-xs text-ink-soft">
          <button
            type="button"
            onClick={() => zoomBy(1 / 1.2)}
            className="hover:bg-subtle rounded-lg p-1.5 transition-colors touch-tap"
            title="Diminuir Zoom"
          >
            <ZoomOut className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </button>
          <output ref={zoomLabelRef} aria-label="Nível de zoom" className="px-1.5 sm:px-2 font-bold min-w-[38px] sm:min-w-[44px] text-center text-ink text-[11px] sm:text-xs">100%</output>
          <button
            type="button"
            onClick={() => zoomBy(1.2)}
            className="hover:bg-subtle rounded-lg p-1.5 transition-colors touch-tap"
            title="Aumentar Zoom"
          >
            <ZoomIn className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </button>
          <button
            type="button"
            onClick={fitView}
            className="hover:bg-subtle rounded-lg p-1.5 transition-colors text-ink-soft hover:text-ink touch-tap"
            title="Ajustar mapa à tela"
          >
            <RotateCcw className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </button>
        </div>

        <div className="h-3.5 sm:h-4 w-px bg-line" />

        {/* Export Buttons */}
        <div className="flex items-center gap-1">
          <Button
            variant="surface"
            size="sm"
            onClick={handleExportPNG}
            className="h-6 sm:h-7 text-[11px] sm:text-xs px-2 sm:px-2.5 font-medium rounded-lg"
            title="Exportar Imagem PNG em Alta Resolução"
          >
            <Download className="h-3 w-3 sm:h-3.5 sm:w-3.5 mr-1" />
            <span>PNG</span>
          </Button>
          <Button
            variant="surface"
            size="sm"
            onClick={handleExportSVG}
            className="h-6 sm:h-7 text-[11px] sm:text-xs px-2 sm:px-2.5 font-medium rounded-lg"
            title="Exportar Vetor SVG"
          >
            <span>SVG</span>
          </Button>
        </div>
      </div>

      {/* Helpful Hint */}
      <div className="absolute bottom-2.5 left-2.5 sm:bottom-4 sm:left-4 z-20 flex items-center gap-1.5 rounded-lg sm:rounded-xl bg-surface/90 backdrop-blur-xs border border-line/60 px-2.5 py-1 text-[10px] sm:text-[11px] text-ink-faint shadow-xs pointer-events-none">
        <Move className="h-3 w-3 text-accent shrink-0" />
        <span className="hidden sm:inline">Arraste para mover · Role para ampliar</span>
        <span className="sm:hidden">{fullscreen ? "Arraste para mover · Pinça para ampliar" : "Use dois dedos para mover e ampliar"}</span>
      </div>

      {/* Interactive Pan/Zoom Canvas */}
      <div
        ref={containerRef}
        role="region"
        aria-label="Mapa mental interativo"
        tabIndex={0}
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
            {DEFAULT_COLORS.map((col, idx) => (
              <marker
                key={idx}
                id={`rad-arrow-${idx}`}
                viewBox="0 0 10 10"
                refX="7"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill={col} />
              </marker>
            ))}
          </defs>

          {/* Background Grid Texture */}
          <pattern
            id="dotPatternRadial"
            x="0"
            y="0"
            width="36"
            height="36"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="18" cy="18" r="1.2" fill="#cbd5e1" opacity="0.6" />
          </pattern>
          <rect
            x={bounds.x}
            y={bounds.y}
            width={CANVAS_WIDTH}
            height={CANVAS_HEIGHT}
            fill="url(#dotPatternRadial)"
            className="pointer-events-none"
          />

          {/* 1. Curved Bézier Connectors */}
          <g className="mindmap-connectors pointer-events-none">
            {nodePositions
              .filter((p) => p.parentPos)
              .map((p) => {
                const { x: x1, y: y1 } = p.parentPos!;
                const { x: x2, y: y2, color, level } = p;

                const dx = x2 - x1;
                const dy = y2 - y1;
                const cx1 = x1 + dx * 0.45;
                const cy1 = y1 + dy * 0.15;
                const cx2 = x1 + dx * 0.55;
                const cy2 = y2 - dy * 0.15;

                const pathData = `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`;
                const strokeWidth = level === 1 ? 3.5 : 2;
                const colorIndex = DEFAULT_COLORS.indexOf(color);
                const markerId = colorIndex >= 0 ? `url(#rad-arrow-${colorIndex})` : undefined;

                return (
                  <g key={`conn-${p.id}`}>
                    <path
                      d={pathData}
                      fill="none"
                      stroke={color}
                      strokeWidth={strokeWidth}
                      strokeLinecap="round"
                      strokeOpacity={level === 1 ? 0.85 : 0.65}
                      markerEnd={markerId}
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
              const isCollapsed = !!collapsedNodes[pos.id];

              if (isRoot) {
                return (
                  <g
                    key={pos.id}
                    data-node-id={pos.id}
                    aria-label={pos.node.name}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    className="cursor-grab active:cursor-grabbing select-none"
                  >
                    {/* Root Bubble */}
                    <rect
                      x="-145"
                      y="-48"
                      width="290"
                      height="96"
                      rx="30"
                      fill="#0f766e"
                      stroke="#14b8a6"
                      strokeWidth="2.5"
                    />
                    <rect
                      x="-140"
                      y="-43"
                      width="280"
                      height="86"
                      rx="25"
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth="1.5"
                      strokeOpacity="0.3"
                    />
                    <text
                      x="0"
                      y="-14"
                      textAnchor="middle"
                      fill="#5eead4"
                      fontSize="13"
                      fontWeight="bold"
                      fontFamily="sans-serif"
                      className="pointer-events-none select-none"
                    >
                      {icon} MAPA MENTAL
                    </text>
                    <text
                      x="0"
                      y="16"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="15"
                      fontWeight="800"
                      fontFamily="serif"
                      className="tracking-tight pointer-events-none select-none"
                    >
                      {pos.node.name.length > 28
                        ? pos.node.name.slice(0, 26) + "…"
                        : pos.node.name}
                    </text>
                  </g>
                );
              }

              if (isMain) {
                const nodeText = pos.node.name;
                const nodeAnnotation = pos.node.annotation;
                const badgeColor = pos.color;

                return (
                  <g
                    key={pos.id}
                    data-node-id={pos.id}
                    aria-label={pos.node.name}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    className="cursor-grab active:cursor-grabbing select-none group"
                  >
                    <rect
                      x="-125"
                      y="-40"
                      width="250"
                      height={nodeAnnotation ? "80" : "58"}
                      rx="20"
                      fill="#ffffff"
                      stroke={badgeColor}
                      strokeWidth="2.5"
                    />

                    {/* Number Badge */}
                    {pos.order !== undefined && (
                      <g transform="translate(-125, -40)">
                        <circle
                          cx="0"
                          cy="0"
                          r="16"
                          fill={badgeColor}
                          stroke="#ffffff"
                          strokeWidth="2"
                        />
                        <text
                          x="0"
                          y="5"
                          textAnchor="middle"
                          fill="#ffffff"
                          fontSize="13"
                          fontWeight="900"
                          fontFamily="sans-serif"
                          className="pointer-events-none select-none"
                        >
                          {pos.order}
                        </text>
                      </g>
                    )}

                    {/* Title */}
                    <text
                      x="-96"
                      y={nodeAnnotation ? "-10" : "4"}
                      textAnchor="start"
                      fill="#0f172a"
                      fontSize="13.5"
                      fontWeight="700"
                      fontFamily="serif"
                      className="pointer-events-none select-none"
                    >
                      {nodeText.length > 24 ? nodeText.slice(0, 22) + "…" : nodeText}
                    </text>

                    {/* Annotation */}
                    {nodeAnnotation && (
                      <text
                        x="-96"
                        y="15"
                        textAnchor="start"
                        fill="#64748b"
                        fontSize="11"
                        fontWeight="500"
                        fontFamily="sans-serif"
                        className="pointer-events-none select-none"
                      >
                        {nodeAnnotation.length > 32
                          ? nodeAnnotation.slice(0, 30) + "…"
                          : nodeAnnotation}
                      </text>
                    )}

                    {/* Collapse / Expand */}
                    {hasChildren && (
                      <g
                        data-collapse-btn="true"
                        role="button"
                        tabIndex={0}
                        aria-label={`${isCollapsed ? "Expandir" : "Recolher"} ${pos.node.name}`}
                        aria-expanded={!isCollapsed}
                        transform="translate(112, 0)"
                        onClick={(e) => toggleCollapse(e, pos.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleCollapse(e, pos.id);
                          }
                        }}
                        className="cursor-pointer pointer-events-auto"
                      >
                        <circle
                          cx="0"
                          cy="0"
                          r="10"
                          fill="#f8fafc"
                          stroke="#cbd5e1"
                          strokeWidth="1.5"
                        />
                        <text
                          x="0"
                          y="3.5"
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="bold"
                          fill="#334155"
                          className="pointer-events-none select-none"
                        >
                          {isCollapsed ? "+" : "−"}
                        </text>
                      </g>
                    )}
                  </g>
                );
              }

              // Level 2 Sub-branch
              return (
                <g
                  key={pos.id}
                  data-node-id={pos.id}
                    aria-label={pos.node.name}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  className="cursor-grab active:cursor-grabbing select-none"
                >
                  <rect
                    x="-90"
                    y="-24"
                    width="180"
                    height="48"
                    rx="14"
                    fill="#ffffff"
                    stroke={pos.color}
                    strokeWidth="1.8"
                    strokeDasharray="4 2"
                  />
                  <circle cx="-74" cy="0" r="4" fill={pos.color} />
                  <text
                    x="-62"
                    y="4.5"
                    textAnchor="start"
                    fill="#1e293b"
                    fontSize="12"
                    fontWeight="600"
                    fontFamily="sans-serif"
                    className="pointer-events-none select-none"
                  >
                    {pos.node.name.length > 22
                      ? pos.node.name.slice(0, 20) + "…"
                      : pos.node.name}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
});
