import { tr, useUiLanguage } from "@/lib/ui-language";
import { ChevronDown, Database, HardDrive, Layers, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
import { FieldHelp } from "./ui/field-help";

export function AdvancedConfigCard({
  values,
  onChange,
}: {
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
}) {
  useUiLanguage();
  return (
    <div className="space-y-4 animate-fade-in">
      <p className="rounded-xl border border-warn-line bg-warn-bg px-3.5 py-2.5 text-xs leading-relaxed text-ink">
        <strong className="font-semibold text-warn-fg">{tr("Requer Reinício")}:</strong>{" "}
        {tr("Opções marcadas com este selo entram em vigor na próxima inicialização do servidor.")}
      </p>

      {/* Grupo 1: Armazenamento & Banco de Dados */}
      <details className="group rounded-2xl border border-line bg-surface shadow-soft open:border-accent/30 relative focus-within:z-30" open>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2.5 p-4 sm:p-5 select-none">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
              <HardDrive className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-ink flex flex-wrap items-center gap-1.5">
                <span>{tr("Armazenamento & Banco de Dados")}</span>
                <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-ink">
                  {tr("Sistema")}
                </span>
              </h3>
              <p className="text-[11px] text-ink-soft">
                {tr("Diretórios de persistência de áudios, banco de dados SQLite local e limites de upload.")}
              </p>
            </div>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-ink-soft transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>

        <div className="space-y-4 border-t border-line px-4 pb-4 pt-3.5 sm:px-5 sm:pb-5">
          {/* Pasta de Dados */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex min-w-0 items-center gap-1">
                <label htmlFor="adv-data-dir" className="text-xs font-bold uppercase tracking-wider text-ink-soft">
                  {tr("Diretório de Dados (Uploads & Modelos):")}
                </label>
                <FieldHelp k="data_dir" />
              </span>
              <span className="rounded border border-warn-line bg-warn-bg px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-warn-fg">
                {tr("Requer Reinício")}
              </span>
            </div>
            <input
              id="adv-data-dir"
              type="text"
              value={values["data_dir"] || "~/.hinoter-lite/data"}
              onChange={(e) => onChange("data_dir", e.target.value)}
              placeholder="~/.hinoter-lite/data"
              className="min-h-11 w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs font-mono text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
          </div>

          {/* Database URL */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex min-w-0 items-center gap-1">
                <label htmlFor="adv-database-url" className="text-xs font-bold uppercase tracking-wider text-ink-soft flex items-center gap-1">
                  <Database className="h-3.5 w-3.5 text-accent-ink" aria-hidden="true" />
                  <span>{tr("URL do Banco de Dados (SQLite):")}</span>
                </label>
                <FieldHelp k="database_url" />
              </span>
              <span className="rounded border border-warn-line bg-warn-bg px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-warn-fg">
                {tr("Requer Reinício")}
              </span>
            </div>
            <input
              id="adv-database-url"
              type="text"
              value={values["database_url"] || ""}
              onChange={(e) => onChange("database_url", e.target.value)}
              placeholder="sqlite+aiosqlite:///~/.hinoter-lite/data/hinoter.db (vazio = padrão)"
              className="min-h-11 w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs font-mono text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <p className="text-[11px] text-ink-faint">
              {tr("Deixe em branco para usar o banco SQLite embutido no diretório de dados.")}
            </p>
          </div>

          {/* Limite de Upload */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex min-w-0 items-center gap-1">
                <label htmlFor="adv-max-upload-mb" className="text-xs font-bold uppercase tracking-wider text-ink-soft">
                  {tr("Limite Máximo de Upload por Arquivo (MB):")}
                </label>
                <FieldHelp k="max_upload_mb" />
              </span>
              <span className="text-[11px] font-mono text-accent-ink font-bold">
                {values["max_upload_mb"] || "300"} MB
              </span>
            </div>
            <input
              id="adv-max-upload-mb"
              type="number"
              min={10}
              max={5000}
              value={values["max_upload_mb"] || "300"}
              onChange={(e) => onChange("max_upload_mb", e.target.value)}
              className="min-h-11 w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs font-mono text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <p className="text-[11px] text-ink-faint">
              {tr("Arquivos de áudio ou PDFs maiores que este tamanho serão recusados no upload.")}
            </p>
          </div>

          {/* Concorrência do pipeline */}
          <div className="space-y-1.5 pt-2 border-t border-line/60">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex min-w-0 items-center gap-1">
                <label htmlFor="adv-pipeline-concurrency" className="text-xs font-bold uppercase tracking-wider text-ink-soft flex items-center gap-1">
                  <Layers className="h-3.5 w-3.5 text-accent-ink" aria-hidden="true" />
                  <span>{tr("Transcrições simultâneas:")}</span>
                </label>
                <FieldHelp k="pipeline_concurrency" />
              </span>
              <span className="rounded border border-warn-line bg-warn-bg px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-warn-fg">
                {tr("Requer Reinício")}
              </span>
            </div>
            <input
              id="adv-pipeline-concurrency"
              type="number"
              min={1}
              max={4}
              value={values["pipeline_concurrency"] || "1"}
              onChange={(e) => onChange("pipeline_concurrency", e.target.value)}
              className="min-h-11 w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs font-mono text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <p className="text-[11px] text-ink-faint">
              {tr("Quantos jobs processar em paralelo (1–4). Acima de 1 ajuda em CPU/rede; na GPU, mantenha 1.")}
            </p>
          </div>
        </div>
      </details>

      {/* Grupo 2: Pipeline de Inteligência & Chunking de Texto */}
      <details className="group rounded-2xl border border-line bg-surface shadow-soft open:border-accent/30 relative focus-within:z-30">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2.5 p-4 sm:p-5 select-none">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
              <Layers className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-ink flex flex-wrap items-center gap-1.5">
                <span>{tr("Pipeline de Resumo & Limites de Contexto (Tokens)")}</span>
                <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-ink">
                  Chunking
                </span>
              </h3>
              <p className="text-[11px] text-ink-soft">
                {tr("Parâmetros de fragmentação de transcrições longas e resiliência de chamadas à API.")}
              </p>
            </div>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-ink-soft transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>

        <div className="space-y-4 border-t border-line px-4 pb-4 pt-3.5 sm:px-5 sm:pb-5">
          {/* Limite de Tokens por Chunk */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex min-w-0 items-center gap-1">
                <label htmlFor="adv-chunk-token-limit" className="text-xs font-bold uppercase tracking-wider text-ink-soft flex items-center gap-1">
                  <Sparkles className="h-3.5 w-3.5 text-accent-ink" aria-hidden="true" />
                  <span>{tr("Limite de Tokens por Fragmento (Chunking):")}</span>
                </label>
                <FieldHelp k="llm_chunk_token_limit" />
              </span>
              <span className="text-[11px] font-mono text-accent-ink font-bold">
                {values["llm_chunk_token_limit"] || "12000"} tokens
              </span>
            </div>
            <input
              id="adv-chunk-token-limit"
              type="number"
              min={1000}
              max={100000}
              step={1000}
              value={values["llm_chunk_token_limit"] || "12000"}
              onChange={(e) => onChange("llm_chunk_token_limit", e.target.value)}
              className="min-h-11 w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs font-mono text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <p className="text-[11px] text-ink-faint">
              {tr("Transcrições que ultrapassarem este tamanho serão divididas em blocos e sintetizadas em mapa mental hierárquico.")}
            </p>
          </div>

          {/* Resiliência e Tentativas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-line/60">
            <div className="space-y-1.5">
              <span className="inline-flex min-w-0 items-center gap-1">
                <label htmlFor="adv-llm-max-retries" className="text-xs font-bold uppercase tracking-wider text-ink-soft flex items-center gap-1">
                  <RefreshCw className="h-3.5 w-3.5 text-accent-ink" aria-hidden="true" />
                  <span>{tr("Tentativas (Retries):")}</span>
                </label>
                <FieldHelp k="llm_max_retries" />
              </span>
              <input
                id="adv-llm-max-retries"
                type="number"
                min={1}
                max={10}
                value={values["llm_max_retries"] || "3"}
                onChange={(e) => onChange("llm_max_retries", e.target.value)}
                className="min-h-11 w-full rounded-xl border border-line bg-surface2 px-3.5 py-2 text-xs font-mono text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
              />
            </div>

            <div className="space-y-1.5">
              <span className="inline-flex min-w-0 items-center gap-1">
                <label htmlFor="adv-llm-retry-base-delay" className="text-xs font-bold uppercase tracking-wider text-ink-soft flex items-center gap-1">
                  <ShieldAlert className="h-3.5 w-3.5 text-accent-ink" aria-hidden="true" />
                  <span>{tr("Delay Base (Segundos):")}</span>
                </label>
                <FieldHelp k="llm_retry_base_delay" />
              </span>
              <input
                id="adv-llm-retry-base-delay"
                type="number"
                min={0.5}
                max={10}
                step={0.5}
                value={values["llm_retry_base_delay"] || "2.0"}
                onChange={(e) => onChange("llm_retry_base_delay", e.target.value)}
                className="min-h-11 w-full rounded-xl border border-line bg-surface2 px-3.5 py-2 text-xs font-mono text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
              />
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
