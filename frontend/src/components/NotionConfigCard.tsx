import { tr, useUiLanguage } from "@/lib/ui-language";
import { useState } from "react";
import { ExternalLink, Eye, EyeOff, FileText, Lock, ShieldCheck } from "lucide-react";
import type { SettingsResponse } from "@/types";

export function NotionConfigCard({
  values,
  onChange,
  settings,
}: {
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  settings?: SettingsResponse;
}) {
  useUiLanguage();
  const [revealToken, setRevealToken] = useState(false);
  const notionApiKey = values["notion_api_key"] || "";
  const notionDatabaseId = values["notion_database_id"] || "";

  const keyStatus = settings?.keys_status?.["notion_api_key"];
  const isConfigured = Boolean(keyStatus?.configured || notionApiKey);

  return (
    <div className="liquid-surface relative space-y-4 rounded-3xl border border-line bg-surface p-4 focus-within:z-30 sm:p-5">
      {/* Header do Card */}
      <div className="flex items-center gap-2.5 pb-2 border-b border-line">
        <div className="liquid-icon flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
          <FileText className="h-4 w-4" />
        </div>
        <div>
          <h3 className="text-sm font-bold text-ink">
            {tr("Integração com o Notion")}
          </h3>
          <p className="text-[11px] text-ink-soft">
            {tr("Envie transcrição, resumo, mapa, gráfico e notas disponíveis.")}
          </p>
        </div>
      </div>

      {/* 1. Integration Token */}
      <div className="space-y-1.5 animate-fade-in">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="notion-token" className="flex items-center gap-1 text-xs font-semibold text-ink">
            <Lock className="h-3.5 w-3.5 text-accent-ink" />
            <span>{tr("Token Secreto de Integração (Internal Secret):")}</span>
          </label>
          <a
            href="https://www.notion.so/my-integrations"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-accent-ink hover:underline"
          >
            <span>{tr("Criar integração no Notion")}</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        {/* Banner de status criptografado */}
        {isConfigured && (
          <div className="flex items-center justify-between rounded-xl bg-success-bg/60 border border-success-line px-3 py-1.5 text-[11px] text-success-fg">
            <div className="flex items-center gap-1.5 font-medium truncate">
              <ShieldCheck className="h-3.5 w-3.5 text-success shrink-0" />
              <span className="truncate">
                {tr("Token salvo no banco (Criptografado)")}
                {keyStatus?.masked && <span className="ml-1 font-mono font-bold text-[10.5px]">[{keyStatus.masked}]</span>}
              </span>
            </div>
            {keyStatus?.sha256 && (
              <span className="font-mono text-[9px] text-success-fg/80 hidden sm:inline" title={`Hash SHA-256: ${keyStatus.sha256}`}>
                SHA-256: {keyStatus.sha256.slice(0, 8)}…
              </span>
            )}
          </div>
        )}

        <div className="relative">
          <input
            id="notion-token"
            type={revealToken ? "text" : "password"}
            value={notionApiKey}
            onChange={(e) => onChange("notion_api_key", e.target.value)}
            placeholder={isConfigured ? tr("•••••••• (Token salvo — digite para alterar)") : "secret_..."}
            className="w-full rounded-xl border border-line bg-surface2 px-3.5 pr-10 py-2.5 text-xs font-mono text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
          />
          <button
            type="button"
            onClick={() => setRevealToken((v) => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-ink-faint hover:text-ink transition-colors"
            aria-label={revealToken ? tr("Ocultar token") : tr("Mostrar token")}
          >
            {revealToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* 2. Database ID */}
      <div className="space-y-1.5 animate-fade-in">
        <label htmlFor="notion-destination" className="text-xs font-semibold text-ink">
          {tr("Banco de dados do Notion")}
        </label>
        <input
          id="notion-destination"
          type="text"
          value={notionDatabaseId}
          onChange={(e) => onChange("notion_database_id", e.target.value)}
          placeholder={tr("Cole o link do banco ou o ID da fonte de dados")}
          className="w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs font-mono text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
        />
        <p className="text-[10px] text-ink-faint">
          {tr("Lembre-se de clicar em")}{" "}<strong>{tr("\"Conectar a\"")}</strong>{" "}{tr("na página da sua database no Notion e autorizar sua integração.")}
        </p>
      </div>
    </div>
  );
}
