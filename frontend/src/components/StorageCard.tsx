import { tr, useUiLanguage } from "@/lib/ui-language";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownWideNarrow, HardDrive, Layers, Music, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { StorageCategory } from "@/types";
import { Button } from "./ui/button";
import { useToast } from "./ui/toast";

const AUDIO_FORMATS: Array<{ id: string; title: string; description: string }> = [
  { id: "flac", title: "FLAC", description: "Lossless · ~50% menor que WAV" },
  { id: "opus", title: "Opus", description: "Voz · ~10× menor (lossy leve)" },
  { id: "wav", title: "WAV", description: "PCM sem compressão (maior)" },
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
    mutationFn: (target: string) => api.storageCompact(target),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["storage-usage"] });
      const parts = [
        `${formatBytes(res.freed_bytes)} liberados`,
        res.converted ? `${res.converted} áudio(s) convertido(s)` : null,
        res.originals_removed ? `${res.originals_removed} original(is) descartado(s)` : null,
        res.models_removed ? `${res.models_removed} modelo(s) removido(s)` : null,
        res.orphan_dirs_removed ? `${res.orphan_dirs_removed} pasta(s) órfã(s)` : null,
        res.orphan_files_removed ? `${res.orphan_files_removed} arquivo(s) órfão(s)` : null,
        res.temp_backups_removed ? `${res.temp_backups_removed} temporário(s)` : null,
      ].filter(Boolean);
      toast.success("Compactação concluída", { description: parts.join(" · ") || "Nada a compactar." });
    },
    onError: (err: any) => {
      toast.error("Falha ao compactar", { description: err?.message || "Erro desconhecido" });
    },
  });

  const currentFormat = values["audio_format"] || usageQuery.data?.audio_format || "flac";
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
              {tr("Vale para novas gravações. Use “Compactar” abaixo para converter o acervo existente.")}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {AUDIO_FORMATS.map((opt) => {
            const selected = currentFormat === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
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

      {/* Uso de disco */}
      <div className="rounded-2xl border border-accent/30 bg-surface p-4 sm:p-5 shadow-soft space-y-4">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-line">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
              <HardDrive className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-ink">{tr("Uso de disco")}</h3>
              <p className="text-[11px] text-ink-soft font-mono truncate max-w-[240px]" title={usageQuery.data?.data_dir}>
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
            onClick={() => compactMutation.mutate(currentFormat)}
            className="justify-center"
          >
            {!compactMutation.isPending && <ArrowDownWideNarrow className="h-3.5 w-3.5 mr-1.5" />}
            {tr("Compactar agora (→")}{" "}{currentFormat.toUpperCase()})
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
    </div>
  );
}
