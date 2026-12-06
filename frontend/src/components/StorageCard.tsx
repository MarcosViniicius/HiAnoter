import { tr, useUiLanguage } from "@/lib/ui-language";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownWideNarrow, HardDrive, Layers, Music, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { StorageCategory } from "@/types";
import { Button } from "./ui/button";
import { useToast } from "./ui/toast";
import { useConfirm } from "./ui/confirm-dialog";
import { AutoCompactionControl } from "./AutoCompactionControl";

const AUDIO_FORMATS: Array<{ id: string; title: string; description: string }> = [
  { id: "flac", title: "FLAC", description: "Lossless · ~50% menor que WAV" },
  { id: "opus", title: "Opus", description: "Voz · ~10× menor (lossy leve)" },
  { id: "wav", title: "WAV", description: "PCM sem compressão (maior)" },
  { id: "m4a", title: "M4A (AAC)", description: "Formato compacto para voz no Android." },
];

const CATEGORY_LABEL: Record<string, string> = {
  audio: "Áudio normalizado",
  uploads: "Uploads originais",
  documents: "Documentos e anexos",
  models: "Modelos de IA",
  database: "Banco de dados",
  temp_backups: "Backups temporários",
  audio_preprocessing: "Cópias temporárias de áudio",
};

/** Configurações → Armazenamento: formato do áudio, uso de disco e compactação. */
export function StorageCard({
  values,
  onChange,
}: {
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
}) {
  useUiLanguage();
  const queryClient = useQueryClient();
  const toast = useToast();

  const usageQuery = useQuery({
    queryKey: ["storage-usage"],
    queryFn: api.storageUsage,
    staleTime: 15_000,
  });

  const compactMutation = useMutation({
    mutationFn: (target: string | undefined) => api.storageCompact(target),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["storage-usage"] });
      queryClient.invalidateQueries({ queryKey: ["storage-models"] });
      const parts = [
        `${formatBytes(res.freed_bytes)} liberados`,
        res.converted ? `${res.converted} áudio(s) convertido(s)` : null,
        res.originals_removed ? `${res.originals_removed} original(is) descartado(s)` : null,
        res.models_removed ? `${res.models_removed} modelo(s) removido(s)` : null,
        res.orphan_dirs_removed ? `${res.orphan_dirs_removed} pasta(s) órfã(s)` : null,
        res.orphan_files_removed ? `${res.orphan_files_removed} arquivo(s) órfão(s)` : null,
        res.temp_backups_removed ? `${res.temp_backups_removed} temporário(s)` : null,
        res.convert_errors?.length ? tr("Alguns áudios ficaram sem conversão.") : null,
      ].filter(Boolean);
      toast.success(tr(res.convert_errors?.length ? "Compactação concluída com avisos" : "Compactação concluída"), {
        description: parts.join(" · "),
      });
    },
    onError: (err: any) => {
      toast.error("Falha ao compactar", { description: err?.message || "Erro desconhecido" });
    },
  });

  const offeredFormats = usageQuery.data?.storage_formats ?? ["flac", "opus", "wav"];
  const selectedFormat = values["audio_format"];
  const currentFormat = offeredFormats.includes(selectedFormat) ? selectedFormat : usageQuery.data?.audio_format || offeredFormats[0];
  const canConvert = offeredFormats.length > 0;
  const keepOriginal = (values["keep_original_upload"] ?? String(usageQuery.data?.keep_original_upload ?? true)) === "true";
  const retentionDays = Number(values["model_retention_days"] ?? 30) || 0;

  const total = usageQuery.data?.total_bytes ?? 0;
  const categories: StorageCategory[] = usageQuery.data?.categories ?? [];
  const maxBytes = Math.max(1, ...categories.map((c) => c.bytes));

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Formato do áudio */}
      <div className="rounded-2xl border border-accent/30 bg-surface p-4 sm:p-5 shadow-soft space-y-4">
        <div className="flex items-center gap-2.5 pb-2 border-b border-line">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
            <Music className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-ink">{tr("Formato do áudio armazenado")}</h3>
            <p className="text-[11px] text-ink-soft">
              {offeredFormats.length === 1 && offeredFormats[0] === "m4a"
                ? tr("No Android, a compactação usa M4A para áudios compatíveis. O gravador nativo também usa M4A.")
                : canConvert ? tr("Vale para novas gravações. Use “Compactar” abaixo para converter o acervo existente.")
                : tr("A limpeza está disponível. A conversão de áudio precisa de um motor de mídia no servidor.")}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {AUDIO_FORMATS.filter((opt) => offeredFormats.includes(opt.id)).map((opt) => {
            const selected = currentFormat === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={offeredFormats.length < 2}
                aria-pressed={selected}
                onClick={() => onChange("audio_format", opt.id)}
                className={cn(
                  "flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-all touch-tap",
                  selected
                    ? "border-accent bg-accent-soft/50 ring-1 ring-accent text-ink shadow-sm"
                    : "border-line bg-surface2/50 text-ink-soft hover:bg-surface2 hover:text-ink",
                )}
              >
                <span className="text-xs font-bold text-ink">{opt.title}</span>
                <span className="text-[10.5px] text-ink-faint leading-tight">{opt.description}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-3 pt-2 border-t border-line/60">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-ink">{tr("Manter o áudio original após normalizar")}</p>
            <p className="text-[10.5px] text-ink-faint">
              {tr("Desligue para apagar o upload e economizar mais (o áudio passa a ser o arquivo normalizado).")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {[
              { v: "true", label: tr("Sim") },
              { v: "false", label: tr("Não") },
            ].map((o) => (
              <button
                key={o.v}
                type="button"
                onClick={() => onChange("keep_original_upload", o.v)}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-[11px] font-semibold transition-colors",
                  keepOriginal === (o.v === "true")
                    ? "border-accent bg-accent text-white"
                    : "border-line text-ink-soft hover:bg-subtle",
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {"auto_compact_days" in values && <div className="space-y-2">
        <AutoCompactionControl value={values.auto_compact_days}
          onChange={value => onChange("auto_compact_days", value)} disabled={!canConvert} />
        <p className="px-1 text-xs text-ink-soft">
          {tr("Usa o formato salvo e respeita a opção de manter o áudio original.")}
        </p>
        {usageQuery.data?.last_auto_compaction_at && <p className="px-1 text-xs text-ink-soft">
          {tr("Última compactação automática em {0}", { 0: formatDate(usageQuery.data.last_auto_compaction_at) })}
        </p>}
      </div>}
      {/* Uso de disco */}
      <div className="rounded-2xl border border-accent/30 bg-surface p-4 sm:p-5 shadow-soft space-y-4">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-line">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
              <HardDrive className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-ink">{tr("Uso de disco")}</h3>
              <p className="text-[11px] text-ink-soft font-mono [overflow-wrap:anywhere] max-w-[240px]" title={usageQuery.data?.data_dir}>
                {usageQuery.data?.data_dir || "—"}
              </p>
            </div>
          </div>
          <span className="font-mono text-sm font-bold text-ink">{formatBytes(total)}</span>
        </div>

        <div className="space-y-2.5">
          {categories.map((c) => (
            <div key={c.key} className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-ink-soft">
                  {CATEGORY_LABEL[c.key] || c.key}
                  {c.files > 0 && <span className="text-ink-faint"> · {c.files}{" "}{tr("arquivo(s)")}</span>}
                </span>
                <span className="font-mono text-ink-faint">{formatBytes(c.bytes)}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                <div
                  className={cn(
                    "h-full rounded-full",
                    c.key === "models" ? "bg-ink-faint/50" : "bg-accent",
                  )}
                  style={{ width: `${Math.max(2, (c.bytes / maxBytes) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>

        <p className="text-[10.5px] text-ink-faint">
          Modelos de IA: mantemos o do motor ativo e os usados recentemente; os que ficarem
          <strong> {retentionDays} dias</strong> sem uso são removidos e baixados de novo quando necessário.
        </p>

        <div className="flex flex-wrap items-center gap-3 py-2 border-t border-line/60">
          <label htmlFor="storage-model-retention-days" className="text-[11px] font-bold uppercase tracking-wider text-ink-soft">
            {tr("Remover modelos sem uso após")}
          </label>
          <div className="flex items-center gap-2">
            <input
              id="storage-model-retention-days"
              type="number"
              min={0}
              max={3650}
              value={values["model_retention_days"] ?? String(retentionDays)}
              onChange={(e) => onChange("model_retention_days", e.target.value)}
              className="w-20 rounded-lg border border-line bg-surface2 px-2.5 py-1.5 text-xs font-mono text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <span className="text-[11px] text-ink-faint">{tr("dias (0 = nunca)")}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line/60">
          <Button
            variant="primary"
            size="sm"
            loading={compactMutation.isPending}
            onClick={() => compactMutation.mutate(canConvert ? currentFormat : undefined)}
            className="justify-center"
          >
            {!compactMutation.isPending && <ArrowDownWideNarrow className="h-3.5 w-3.5 mr-1.5" />}
            {canConvert ? tr("Compactar agora (→ {0})", { 0: currentFormat?.toUpperCase() ?? "" }) : tr("Limpar armazenamento")}
          </Button>
          <span className="inline-flex items-center gap-1.5 text-[10.5px] text-ink-faint">
            <Layers className="h-3.5 w-3.5" />
            {tr("Converte áudios, limpa órfãos e temporários")}
          </span>
          {compactMutation.data && (
            <span className="inline-flex items-center gap-1.5 text-[10.5px] text-success-fg">
              <Trash2 className="h-3.5 w-3.5" />
              {formatBytes(compactMutation.data.freed_bytes)} liberados
            </span>
          )}
        </div>
      </div>
      <LocalModels />
    </div>
  );
}

function LocalModels() {
  const confirm = useConfirm();
  const toast = useToast();
  const client = useQueryClient();
  const models = useQuery({ queryKey: ["storage-models"], queryFn: api.storageModels });
  const removal = useMutation({
    mutationFn: api.removeStoredModel,
    onError: () => { void client.invalidateQueries({ queryKey: ["storage-models"] }); },
    onSuccess: ({ freed_bytes }) => {
      void client.invalidateQueries({ queryKey: ["storage-models"] });
      void client.invalidateQueries({ queryKey: ["storage-usage"] });
      toast.success(tr("Modelo local removido."), { description: tr("{0} liberados", { 0: formatBytes(freed_bytes) }) });
    },
  });

  const remove = async (key: string) => {
    if (await confirm({
      title: tr("Remover modelo local?"),
      description: tr("{0} será removido do armazenamento. Você pode baixar o modelo novamente quando precisar.", { 0: key }),
      confirmLabel: tr("Remover modelo"), cancelLabel: tr("Cancelar"), tone: "danger",
    })) removal.mutate(key);
  };

  return (
    <section className="space-y-3 rounded-2xl border border-line bg-surface p-4 shadow-soft sm:p-5">
      <h3 className="font-serif text-base font-semibold text-ink">{tr("Modelos locais baixados")}</h3>
      {models.isPending && <p role="status" className="text-sm text-ink-soft">{tr("Carregando modelos locais…")}</p>}
      {models.error && <p role="alert" className="text-sm text-danger-fg">{models.error.message}</p>}
      {removal.error && <p role="alert" className="text-sm text-danger-fg">{removal.error.message}</p>}
      {models.data && !models.data.models?.length && <p className="text-sm text-ink-soft">{tr("Nenhum modelo local baixado.")}</p>}
      <ul className="divide-y divide-line">
        {models.data?.models?.map(model => <li key={model.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div className="min-w-0 flex-1 basis-36">
            <p className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{model.key}</p>
            <p className="text-xs text-ink-soft">{formatBytes(model.bytes)}</p>
          </div>
          {model.in_use ? <span className="rounded-lg bg-accent-soft px-2 py-1 text-xs font-medium text-accent-ink">{tr("Em uso")}</span> :
            model.in_use === false && <Button type="button" size="sm" variant="surface" className="min-h-11 text-danger-fg"
              aria-label={tr("Remover modelo {0}", { 0: model.key })} disabled={removal.isPending} onClick={() => void remove(model.key)}>
              <Trash2 className="size-4" aria-hidden="true" />{tr("Remover")}
            </Button>}
        </li>)}
      </ul>
    </section>
  );
}
