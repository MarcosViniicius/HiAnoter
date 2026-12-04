import { ArrowUpRight, FileText } from "lucide-react";
import { useExportNotion } from "@/hooks/queries";
import { tr, useUiLanguage } from "@/lib/ui-language";
import type { Recording } from "@/types";
import { Button } from "./ui/button";

export function NotionExportCard({ recording }: { recording: Recording }) {
  useUiLanguage();
  const exportMutation = useExportNotion();
  const exporting = exportMutation.isPending || recording.notion_export_status === "EXPORTING";
  const pageUrl = recording.notion_page_url;
  const error = exportMutation.error?.message || recording.notion_error_message;

  return (
    <section className="liquid-surface rounded-3xl border border-line bg-surface p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="liquid-icon grid size-10 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent-ink">
          <FileText className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-[1_1_12rem]">
          <h3 className="text-sm font-semibold text-ink">Notion</h3>
          <p className="text-xs leading-relaxed text-ink-soft">{tr("Envie transcrição, resumo, mapa, gráfico e notas disponíveis.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="surface" size="sm" loading={exporting} disabled={exporting}
            onClick={() => exportMutation.mutate(recording.id)}>
            {tr(pageUrl ? "Atualizar no Notion" : "Exportar para o Notion")}
          </Button>
          {pageUrl && (
            <a href={pageUrl} target="_blank" rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-accent-ink hover:bg-accent-soft">
              {tr("Página no Notion")}
              <ArrowUpRight className="size-4" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
      {!exporting && error && <p role="alert" className="mt-2 text-xs text-danger-fg">{error}</p>}
      {!exporting && !error && exportMutation.isSuccess && (
        <p role="status" className="mt-2 text-xs text-accent-ink">{tr("Conteúdo enviado ao Notion.")}</p>
      )}
    </section>
  );
}
