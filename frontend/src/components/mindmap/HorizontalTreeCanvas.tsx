import { memo, useMemo } from "react";
import {
  Download,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Move,
} from "lucide-react";
import { Button } from "../ui/button";
import { useCanvasViewport } from "@/hooks/useCanvasViewport";
import type { MindmapNode } from "@/types";
import { layoutMindmap, mindmapBounds } from "@/lib/mindmap";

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
  const layout = useMemo(() => {
    const nodes = layoutMindmap(data);
    const connections = nodes.filter((node) => node.parentPos).map((node) => ({
      from: { x: node.parentPos!.x + (node.level === 1 ? 135 : node.level === 2 ? 115 : 90), y: node.parentPos!.y },
      to: { x: node.x - (node.level === 1 ? 115 : 90), y: node.y },
      color: node.color, level: node.level,
    }));
    return { nodes, connections };
  }, [data]);
  const bounds = useMemo(() => mindmapBounds(layout.nodes), [layout]);
  const CANVAS_WIDTH = bounds.width;
  const CANVAS_HEIGHT = bounds.height;

  const surfaceWidth = Math.max(640, CANVAS_WIDTH * 0.9);
  const surfaceHeight = Math.max(480, CANVAS_HEIGHT * 0.9);
  const { containerRef, svgRef, zoomLabelRef, fitView, zoomBy } = useCanvasViewport(surfaceWidth, surfaceHeight, fullscreen);

  const handleExportPNG = () => {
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
        downloadLink.download = `${title || "arvore-conceitual"}.png`;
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

  return (
    <div className={`relative flex flex-col w-full rounded-2xl sm:rounded-3xl border border-line bg-paper overflow-hidden select-none shadow-soft ${fullscreen ? "h-full min-h-0" : "h-[460px] sm:h-[580px] min-h-[280px] max-h-[75dvh]"}`}>
      {/* Controls */}
      <div className="absolute top-2.5 left-2.5 sm:top-4 sm:left-4 z-20 flex items-center gap-1.5 sm:gap-2 rounded-xl sm:rounded-2xl border border-line/80 bg-surface/95 backdrop-blur-md p-1 sm:p-1.5 shadow-raise">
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
            className="hover:bg-subtle rounded-lg p-1.5 transition-colors touch-tap"
            title="Ajustar mapa à tela"
          >
            <RotateCcw className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </button>
        </div>

        <div className="h-3.5 sm:h-4 w-px bg-line" />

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
      </div>

      <div className="absolute bottom-2.5 left-2.5 sm:bottom-4 sm:left-4 z-20 flex items-center gap-1.5 rounded-lg sm:rounded-xl bg-surface/90 backdrop-blur-xs border border-line/60 px-2.5 py-1 text-[10px] sm:text-[11px] text-ink-faint shadow-xs pointer-events-none">
        <Move className="h-3 w-3 text-accent shrink-0" />
        <span className="hidden sm:inline">Arraste para mover · Role para ampliar</span>
        <span className="sm:hidden">{fullscreen ? "Arraste para mover · Pinça para ampliar" : "Use dois dedos para mover e ampliar"}</span>
      </div>

      {/* Interactive Drag Canvas */}
      <div
        ref={containerRef}
        role="region"
        aria-label="Árvore interativa"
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
          {/* Connections */}
          <g>
            {layout.connections.map((c, idx) => {
              const dx = c.to.x - c.from.x;
              const pathData = `M ${c.from.x} ${c.from.y} C ${c.from.x + dx * 0.5} ${c.from.y}, ${c.to.x - dx * 0.5} ${c.to.y}, ${c.to.x} ${c.to.y}`;
              return (
                <path
                  key={idx}
                  d={pathData}
                  fill="none"
                  stroke={c.color}
                  strokeWidth={c.level === 1 ? 3.2 : 2}
                  strokeOpacity={0.8}
                  strokeLinecap="round"
                />
              );
            })}
          </g>

          {/* Nodes */}
          <g>
            {layout.nodes.map((n) => {
              if (n.level === 0) {
                return (
                  <g key={n.id} transform={`translate(${n.x}, ${n.y})`}><title>{n.node.name}</title>
                    <rect
                      x="-135"
                      y="-42"
                      width="270"
                      height="84"
                      rx="26"
                      fill="#0f766e"
                      stroke="#14b8a6"
                      strokeWidth="2.5"
                    />
                    <text
                      x="0"
                      y="-12"
                      textAnchor="middle"
                      fill="#5eead4"
                      fontSize="13"
                      fontWeight="bold"
                      className="pointer-events-none"
                    >
                      {icon} MAPA MENTAL
                    </text>
                    <text
                      x="0"
                      y="14"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="14"
                      fontWeight="800"
                      fontFamily="serif"
                      className="pointer-events-none"
                    >
                      {n.node.name.length > 24 ? n.node.name.slice(0, 22) + "…" : n.node.name}
                    </text>
                  </g>
                );
              }

              if (n.level === 1) {
                return (
                  <g key={n.id} transform={`translate(${n.x}, ${n.y})`}><title>{n.node.name}</title>
                    <rect
                      x="-115"
                      y="-32"
                      width="230"
                      height="64"
                      rx="18"
                      fill="#ffffff"
                      stroke={n.color}
                      strokeWidth="2.5"
                    />
                    {n.order !== undefined && (
                      <g transform="translate(-115, -32)">
                        <circle cx="0" cy="0" r="15" fill={n.color} stroke="#ffffff" strokeWidth="2" />
                        <text
                          x="0"
                          y="4.5"
                          textAnchor="middle"
                          fill="#ffffff"
                          fontSize="12"
                          fontWeight="900"
                          className="pointer-events-none"
                        >
                          {n.order}
                        </text>
                      </g>
                    )}
                    <text
                      x="-85"
                      y="5"
                      textAnchor="start"
                      fill="#0f172a"
                      fontSize="13"
                      fontWeight="700"
                      fontFamily="serif"
                      className="pointer-events-none"
                    >
                      {n.node.name.length > 20 ? n.node.name.slice(0, 18) + "…" : n.node.name}
                    </text>
                  </g>
                );
              }

              return (
                <g key={n.id} transform={`translate(${n.x}, ${n.y})`}><title>{n.node.name}</title>
                  <rect
                    x="-90"
                    y="-22"
                    width="180"
                    height="44"
                    rx="12"
                    fill="#ffffff"
                    stroke={n.color}
                    strokeWidth="1.8"
                    strokeDasharray="4 2"
                  />
                  <circle cx="-75" cy="0" r="3.5" fill={n.color} />
                  <text
                    x="-64"
                    y="4.5"
                    textAnchor="start"
                    fill="#1e293b"
                    fontSize="11.5"
                    fontWeight="600"
                    className="pointer-events-none"
                  >
                    {n.node.name.length > 20 ? n.node.name.slice(0, 18) + "…" : n.node.name}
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
