import { useState } from "react";
import { Check, ChevronRight, Copy, Layers, X } from "lucide-react";
import { tr, useUiLanguage } from "@/lib/ui-language";
import { copyText } from "@/lib/clipboard";
import type { MapPosition } from "@/lib/mindmap";

export function NodeInspectorCard({
  selected,
  onClose,
}: {
  selected: MapPosition | null;
  onClose: () => void;
}) {
  useUiLanguage();
  const [copied, setCopied] = useState(false);

  if (!selected) return null;

  const handleCopy = async () => {
    const text = selected.node.annotation
      ? `${selected.node.name}\n${selected.node.annotation}`
      : selected.node.name;
    try {
      await copyText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const breadcrumbs = selected.path.slice(0, -1);

  return (
    <div
      data-node-inspector="true"
      className="absolute bottom-2.5 right-2.5 sm:bottom-4 sm:right-4 z-30 w-[min(320px,calc(100%-1.25rem))] rounded-2xl border border-line bg-surface/95 backdrop-blur-md p-3.5 shadow-depth animate-scale-in"
      style={{ borderLeftWidth: "4px", borderLeftColor: selected.color }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          {breadcrumbs.length > 0 && (
            <div className="flex flex-wrap items-center gap-0.5 text-[10px] font-medium text-ink-faint">
              {breadcrumbs.map((crumb, idx) => (
                <span key={idx} className="inline-flex items-center gap-0.5 max-w-[120px]">
                  {idx > 0 && <ChevronRight className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />}
                  <span className="[overflow-wrap:anywhere]">{crumb}</span>
                </span>
              ))}
            </div>
          )}
          <h4 className="font-serif text-sm font-bold leading-snug text-ink break-words">
            {selected.node.name}
          </h4>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void handleCopy()}
            title={tr("Copiar conteúdo do nó")}
            className="rounded-lg p-1 text-ink-faint hover:bg-subtle hover:text-ink transition-colors"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr("Fechar detalhes do nó")}
            className="rounded-lg p-1 text-ink-faint hover:bg-subtle hover:text-ink transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {selected.node.annotation && (
        <p className="mt-2 rounded-xl bg-surface2/80 px-2.5 py-2 text-xs leading-relaxed text-ink-soft break-words">
          {selected.node.annotation}
        </p>
      )}

      {selected.descendantCount > 0 && (
        <div className="mt-2 flex items-center gap-1.5 text-[11px] text-ink-faint">
          <Layers className="h-3 w-3 shrink-0" style={{ color: selected.color }} aria-hidden="true" />
          <span>
            {selected.descendantCount}{" "}
            {selected.descendantCount === 1 ? tr("subtópico conectado") : tr("subtópicos conectados")}
          </span>
        </div>
      )}
    </div>
  );
}
