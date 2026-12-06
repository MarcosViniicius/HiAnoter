import { useEffect, useId, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { transcriptionChoice } from "@/lib/transcription";
import { tr, useUiLanguage } from "@/lib/ui-language";
import type { ModelsResponse, SettingsResponse } from "@/types";
import { Select } from "./ui/select";
import { Button } from "./ui/button";
import { ApiKeyHelp } from "./ApiKeyHelp";

export function CloudTranscriptionSettings({ values, onChange, settings }: {
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  settings?: SettingsResponse;
}) {
  useUiLanguage();
  const keyId = useId();
  const helpId = `${keyId}-help`;
  const choice = transcriptionChoice(values);
  const { provider, model, modelKey, keyName } = choice;
  const key = values[keyName] || "";
  const baseUrl = provider === "custom" ? values.custom_transcription_base_url || "" : provider === "openrouter" ? values.openrouter_base_url || "" : "";
  const keyStatus = settings?.keys_status?.[keyName];
  const configuredKey = keyStatus?.configured || (provider === "openrouter" && values.llm_provider === "openrouter" && settings?.keys_status?.llm_api_key?.configured);
  const [result, setResult] = useState<ModelsResponse | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [manual, setManual] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setResult(null); setError(""); setLoading(true);
    const timer = window.setTimeout(() => {
      void api.models({ provider, purpose: "transcription", apiKey: key, baseUrl, signal: controller.signal, force: refresh > 0 })
        .then(data => { if (!controller.signal.aborted) { setResult(data); setError(data.error || ""); } })
        .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Não foi possível consultar os modelos de áudio."); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [provider, key, baseUrl, keyStatus?.sha256, refresh]);

  const models = (result?.models ?? []).map(item => ({ value: item.id, label: item.name || item.id, description: item.id }));
  if (model && !models.some(item => item.value === model)) models.unshift({ value: model, label: model, description: "Modelo selecionado; confirme a disponibilidade no provedor." });

  return <div className="space-y-3">
    <div className="space-y-1.5">
      <label htmlFor={keyId} className="block text-xs font-semibold text-ink">{tr("Chave de API · {0}", { 0: tr(choice.label) })}</label>
      <input id={keyId} aria-describedby={helpId} type="password" autoComplete="new-password" value={key} onChange={event => onChange(keyName, event.target.value)}
        placeholder={tr(configuredKey ? "Chave salva · preencha somente para alterar" : provider === "custom" ? "Opcional se o seu endpoint não exigir autenticação" : "Cole a chave deste provedor")}
        className="w-full rounded-xl border border-line bg-surface2 px-3 py-2.5 text-sm text-ink focus:border-accent focus:outline-none" />
      <ApiKeyHelp provider={provider} baseUrl={baseUrl} descriptionId={helpId} />
    </div>
    {provider === "custom" && <div className="space-y-1.5">
      <label htmlFor="audio-api-base" className="block text-xs font-semibold text-ink">URL base da API de áudio</label>
      <input id="audio-api-base" type="url" value={baseUrl} onChange={event => onChange("custom_transcription_base_url", event.target.value)} placeholder="https://seu-provedor.com/v1"
        className="w-full rounded-xl border border-line bg-surface2 px-3 py-2.5 text-sm text-ink focus:border-accent focus:outline-none" />
      <p className="text-xs text-ink-soft">O servidor precisa oferecer o endpoint /audio/transcriptions.</p>
    </div>}
    <div className="flex items-center justify-between gap-2">
      <label htmlFor="cloud-transcription-model" className="text-xs font-semibold text-ink">Modelo de transcrição · {choice.label}</label>
      <Button type="button" variant="ghost" size="sm" onClick={() => setRefresh(value => value + 1)} disabled={loading} title="Atualizar modelos de áudio">
        <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Atualizar
      </Button>
    </div>
    <Select id="cloud-transcription-model" value={model} onChange={value => onChange(modelKey, value)} options={models} searchable searchPlaceholder="Buscar modelos de transcrição…" placeholder={loading ? "Consultando modelos de áudio…" : "Escolha um modelo"} />
    <p role="status" className="text-xs text-ink-soft">{loading ? "Consultando modelos de transcrição…" : result?.source === "live" ? `${result.models.length} modelo(s) de áudio disponíveis na API.` : result?.source === "cache" ? "Exibindo a lista de áudio salva deste provedor." : "Informe um modelo compatível ou atualize a lista."}</p>
    {error && <p role="alert" className="text-xs text-danger-fg">{error}</p>}
    <label className="flex items-center gap-2 text-xs text-ink-soft">
      <input type="checkbox" checked={manual} onChange={event => setManual(event.target.checked)} /> Informar ID do modelo manualmente
    </label>
    {manual && <input aria-label="ID do modelo de transcrição" value={model} onChange={event => onChange(modelKey, event.target.value)} placeholder="ID exato do modelo no provedor"
      className="w-full rounded-xl border border-line bg-surface2 px-3 py-2.5 text-sm text-ink focus:border-accent focus:outline-none" />}
  </div>;
}
