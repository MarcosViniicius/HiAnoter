import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, X } from "lucide-react";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { useRecordingDocuments } from "@/hooks/queries";
import { isNativeApp } from "@/lib/platform";
import { exportSession, getExportContent, type ExportFormat, type ExportSection } from "@/lib/session-export";
import { tr } from "@/lib/ui-language";
import type { Recording } from "@/types";
import { Button } from "./ui/button";

export function SessionExportButton({ recording }: { recording: Recording }) {
  const [open, setOpen] = useState(false);
  const content = getExportContent(recording);
  if (!content.summary && !content.tasks.length && !content.transcript &&
    !(recording.documents?.length || recording.documents_count)) return null;
  return (
    <>
      <Button variant="surface" size="sm" onClick={() => setOpen(true)} className="min-h-11">
        <Download className="size-4" aria-hidden="true" />
        {tr("Exportar sessão")}
      </Button>
      {open && <SessionExportDialog recording={recording} onClose={() => setOpen(false)} />}
    </>
  );
}

function SessionExportDialog({ recording, onClose }: { recording: Recording; onClose: () => void }) {
  const heading = useId();
  const panel = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const [exportAction, setExportAction] = useState<"save" | "share" | null>(null);
  const exporting = exportAction !== null;
  const [notice, setNotice] = useState("");
  const [format, setFormat] = useState<ExportFormat>("pdf");
  const [excluded, setExcluded] = useState<Set<ExportSection>>(new Set());
  const documents = useRecordingDocuments(recording.id);
  const available = (documents.data ?? recording.documents ?? []).filter((doc) => !doc.is_optimistic);
  const content = getExportContent(recording, available);
  const choices: [ExportSection, string, boolean][] = [
    ["summary", tr("Resumo e tarefas"), Boolean(content.summary || content.tasks.length)],
    ["transcript", tr("Transcrição"), Boolean(content.transcript)],
    ["notes", tr("Notas e textos anexados"), Boolean(content.notes.length)],
    ["links", tr("Links"), Boolean(content.links.length)],
    ["images", tr("Imagens anexadas"), Boolean(content.images.length)],
  ];
  const selected = new Set(choices.filter(([key, , exists]) => exists && !excluded.has(key)).map(([key]) => key));
  const close = () => { if (!busy.current) onClose(); };
  useFocusTrap(true, panel, close);

  const download = async (action: "save" | "share") => {
    if (busy.current || !selected.size) return;
    busy.current = true;
    setExportAction(action);
    setNotice("");
    try {
      const { saved, omittedImages } = await exportSession(recording, available, selected, format, action === "share");
      if (!saved) return;
      if (omittedImages) setNotice(tr("Arquivo gerado. Algumas imagens não puderam ser incluídas."));
      else onClose();
    } catch {
      setNotice(tr("Não foi possível exportar a sessão. Tente novamente."));
    } finally {
      busy.current = false;
      setExportAction(null);
    }
  };

  return createPortal(
    <div className="app-modal-overlay fixed inset-0 z-[100] flex items-end justify-center sm:items-center">
      <div className="liquid-veil absolute inset-0" onClick={close} aria-hidden="true" />
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={heading}
        className="app-modal-frame relative flex w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-line bg-paper">
        <header className="flex items-center justify-between gap-3 border-b border-line p-4 sm:p-5">
          <h2 id={heading} className="font-serif text-xl font-semibold text-ink">{tr("Exportar sessão")}</h2>
          <Button variant="ghost" size="icon" onClick={close} disabled={exporting} aria-label={tr("Fechar")}>
            <X className="size-5" aria-hidden="true" />
          </Button>
        </header>
        <div className="min-h-0 space-y-4 overflow-y-auto p-4 sm:p-5">
          <fieldset disabled={exporting}>
            <legend className="mb-2 text-sm font-semibold text-ink">{tr("Formato do arquivo")}</legend>
            <div className="grid grid-cols-2 gap-2">
              {(["pdf", "md"] as const).map((option) => (
                <Button key={option} variant={format === option ? "primary" : "surface"} aria-pressed={format === option}
                  className="min-h-11" onClick={() => { setFormat(option); setNotice(""); }}>
                  {option === "pdf" ? "PDF" : "Markdown"}
                </Button>
              ))}
            </div>
          </fieldset>
          <fieldset disabled={exporting}>
            <legend className="mb-2 text-sm font-semibold text-ink">{tr("Incluir na exportação")}</legend>
            <div className="divide-y divide-line rounded-xl border border-line bg-surface">
              {choices.filter(([, , exists]) => exists).map(([key, label]) => (
                <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm text-ink">
                  <input type="checkbox" checked={selected.has(key)} className="size-4 shrink-0 accent-accent"
                    onChange={(event) => {
                      setNotice("");
                      const checked = event.target.checked;
                      setExcluded((previous) => {
                        const next = new Set(previous);
                        if (checked) next.delete(key); else next.add(key);
                        return next;
                      });
                    }} />
                  {label}
                </label>
              ))}
            </div>
            {documents.isPending && <p role="status" className="mt-2 text-sm text-ink-soft">{tr("Carregando documentos…")}</p>}
            {documents.isError && <Button variant="ghost" size="sm" onClick={() => void documents.refetch()}>
              {tr("Tentar carregar documentos novamente")}
            </Button>}
            {!choices.some(([, , exists]) => exists) && !documents.isPending && !documents.isError && (
              <p role="status" className="mt-2 text-sm text-ink-soft">{tr("Esta sessão ainda não tem conteúdo para exportar.")}</p>
            )}
          </fieldset>
          {format === "md" && selected.has("images") && <p className="text-sm text-ink-soft">
            {tr("O ZIP inclui o arquivo Markdown e as imagens. Extraia tudo na mesma pasta.")}
          </p>}
          {notice && <p role="status" className="text-sm text-ink-soft">{notice}</p>}
        </div>
        <footer className="flex flex-wrap justify-end gap-2 border-t border-line p-3">
          <Button variant="ghost" className="min-h-11" disabled={exporting} onClick={close}>{tr("Fechar")}</Button>
          {isNativeApp() && (
            <Button variant="surface" className="min-h-11" loading={exportAction === "share"} disabled={exporting || !selected.size}
              onClick={() => void download("share")}>{tr("Compartilhar arquivo")}</Button>
          )}
          <Button className="min-h-11" loading={exportAction === "save"} disabled={exporting || !selected.size}
            onClick={() => void download("save")}>{tr("Baixar arquivo")}</Button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
