import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plus, Trash2 } from "lucide-react";
import { useUpdateSession } from "@/hooks/useProjects";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { tr } from "@/lib/ui-language";
import type { ChartEntry, MindmapNode } from "@/types";
import { contextFieldClass } from "../SessionContextFields";
import { Button } from "../ui/button";
import { useConfirm } from "../ui/confirm-dialog";

export function VisualizationEditor({ recordingId, mode, map, chart, customized, onClose }: {
  recordingId: string;
  mode: "mindmap" | "chart";
  map: MindmapNode;
  chart: ChartEntry[];
  customized: boolean;
  onClose: () => void;
}) {
  const heading = useId();
  const panel = useRef<HTMLFormElement>(null);
  const [tree, setTree] = useState(map);
  const [rows, setRows] = useState(() => chart.map((row) => ({ ...row, value: String(row.value) })));
  const [error, setError] = useState("");
  const save = useUpdateSession();
  const confirm = useConfirm();
  const close = () => { if (!save.isPending) onClose(); };
  useFocusTrap(true, panel, close);
  const submit = (clear = false) => {
    if (!clear && mode === "mindmap" && !validTree(tree)) {
      setError(tr("Preencha o nome de todos os tópicos."));
      return;
    }
    if (!clear && mode === "chart" && rows.some((row) => !row.name.trim() || !row.value.trim() ||
      !Number.isFinite(Number(row.value)) || Number(row.value) < 0)) {
      setError(tr("Preencha os nomes e use valores iguais ou maiores que zero."));
      return;
    }
    const values = mode === "mindmap" ? { mindmap: clear ? null : tree } :
      { chart: clear ? null : rows.map((row) => ({ name: row.name, value: Number(row.value) })) };
    save.mutate({ id: recordingId, values }, { onSuccess: onClose });
  };
  return createPortal(
    <div className="app-modal-overlay fixed inset-0 z-[100] flex items-end justify-center sm:items-center">
      <div className="liquid-veil absolute inset-0" onClick={close} aria-hidden="true" />
      <form ref={panel} role="dialog" aria-modal="true" aria-labelledby={heading}
        className="app-modal-frame relative flex w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-line bg-paper"
        onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <h2 id={heading} className="shrink-0 border-b border-line p-4 font-serif text-xl font-semibold">
          {tr(mode === "mindmap" ? "Editar mapa mental" : "Editar dados do gráfico")}
        </h2>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-visual-editor-scroll>
        <fieldset className="min-w-0 space-y-3 p-4" disabled={save.isPending}>
          {mode === "mindmap" ? <NodeEditor node={tree} onChange={setTree} depth={0} /> : <>
            {rows.map((row, index) => (
              <div key={index} className="grid grid-cols-[minmax(0,1fr)_6rem_auto] items-end gap-2">
                <label className="min-w-0 text-sm">
                  {tr("Tópico")}
                  <input className={contextFieldClass} required maxLength={500} value={row.name}
                    onChange={(event) => setRows(rows.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} />
                </label>
                <label className="text-sm">
                  {tr("Valor")}
                  <input className={contextFieldClass} type="number" min="0" max="1000000000" step="any" required value={row.value}
                    onChange={(event) => setRows(rows.map((item, i) => i === index ? { ...item, value: event.target.value } : item))} />
                </label>
                <Button type="button" variant="ghost" size="icon" className="min-h-11" aria-label={tr("Remover tópico")}
                  onClick={() => setRows(rows.filter((_, i) => i !== index))}><Trash2 className="size-4" /></Button>
              </div>
            ))}
            <Button type="button" variant="surface" className="min-h-11" disabled={rows.length >= 250}
              onClick={() => setRows([...rows, { name: "", value: "0" }])}><Plus className="size-4" />{tr("Adicionar tópico")}</Button>
          </>}
          {(error || save.error) && <p role="alert" className="text-sm text-danger-fg">{error || save.error?.message}</p>}
        </fieldset>
        </div>
        <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line p-3">
          {customized && <Button type="button" variant="ghost" className="min-h-11 mr-auto" disabled={save.isPending}
            onClick={async () => {
              if (await confirm({ title: tr("Remover a edição manual?"), confirmLabel: tr("Restaurar"), tone: "danger" })) submit(true);
            }}>{tr("Restaurar original")}</Button>}
          <Button type="button" variant="ghost" className="min-h-11" onClick={close} disabled={save.isPending}>{tr("Cancelar")}</Button>
          <Button type="submit" className="min-h-11" loading={save.isPending}>{tr("Salvar")}</Button>
        </footer>
      </form>
    </div>,
    document.body,
  );
}

function validTree(node: MindmapNode): boolean {
  return Boolean(node.name.trim()) && (node.subbranches ?? []).every(validTree);
}

function NodeEditor({ node, onChange, remove, depth }: {
  node: MindmapNode;
  onChange: (node: MindmapNode) => void;
  remove?: () => void;
  depth: number;
}) {
  const children = node.subbranches ?? [];
  const [expanded, setExpanded] = useState(depth < 2);
  useEffect(() => { if (!children.length) setExpanded(false); }, [children.length]);
  return (
    <div className="min-w-0 space-y-2 rounded-xl border border-line bg-surface px-2 py-2">
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1 text-sm">
          {tr(depth ? "Tópico" : "Tema principal")}
          <input className={contextFieldClass} value={node.name} required maxLength={500}
            onChange={(event) => onChange({ ...node, name: event.target.value })} />
        </label>
        {remove && <Button type="button" variant="ghost" size="icon" className="min-h-11" onClick={remove}
          aria-label={tr("Remover tópico e subtópicos")}><Trash2 className="size-4" /></Button>}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer py-2 font-medium text-ink-soft">{tr("Anotação do tópico")}</summary>
        <textarea aria-label={tr("Anotação do tópico")} className={contextFieldClass} rows={2}
          value={node.annotation ?? ""} onChange={(event) => onChange({ ...node, annotation: event.target.value })} />
      </details>
      <div className="flex flex-wrap gap-1">
        {depth < 12 && <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => {
          onChange({ ...node, subbranches: [...children, { name: "", subbranches: [] }] });
          setExpanded(true);
        }}><Plus className="size-4" />{tr("Adicionar subtópico")}</Button>}
        {children.length > 0 && <Button type="button" variant="ghost" size="sm" className="min-h-11"
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{tr("Subtópicos")} ({children.length})</Button>}
      </div>
      {expanded && <div className={depth < 4 ? "space-y-2 pl-2" : "space-y-2"}>
        {children.map((child, index) => <NodeEditor key={index} node={child} depth={depth + 1}
          onChange={(updated) => onChange({ ...node, subbranches: children.map((item, i) => i === index ? updated : item) })}
          remove={() => onChange({ ...node, subbranches: children.filter((_, i) => i !== index) })} />)}
      </div>}
    </div>
  );
}
