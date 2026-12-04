import { tr, useUiLanguage } from "@/lib/ui-language";
import { useId } from "react";
import { Cloud, KeyRound } from "lucide-react";
import { cn } from "@/lib/utils";

export type UsageMode = "own" | "sponsored";

export function UsageModeOptions({ value, onChange, sponsoredAvailable, disabled }: {
  value: UsageMode;
  onChange: (mode: UsageMode) => void;
  sponsoredAvailable: boolean;
  disabled?: boolean;
}) {
  useUiLanguage();
  const name = useId();
  const options = [
    {
      mode: "sponsored",
      icon: Cloud,
      title: tr("Usar API do HiAnoter"),
      description: tr("Pronto para usar, sem precisar configurar chave de API. Transcrição, resumos e chat direto na nuvem do HiAnoter."),
      ads: tr("Anúncios no início e na biblioteca"),
    },
    {
      mode: "own",
      icon: KeyRound,
      title: tr("Usar minhas chaves"),
      description: tr("Use sua conta de IA, com os limites e preços do provedor. Você também pode transcrever offline."),
      ads: tr("Anúncios no início e na biblioteca"),
    },
  ] as const;

  return (
    <fieldset disabled={disabled} className="space-y-2.5">
      <legend className="mb-2 text-sm font-semibold text-ink">{tr("Como começar")}</legend>
      {options.map(({ mode, icon: Icon, title, description, ads }) => {
        const unavailable = mode === "sponsored" && !sponsoredAvailable;
        return (
          <label key={mode} className={cn(
            "flex items-start gap-2.5 rounded-xl border p-3 sm:p-4",
            value === mode ? "border-accent bg-accent-soft" : "border-line bg-surface",
            unavailable ? "cursor-not-allowed" : "cursor-pointer hover:border-accent",
          )}>
            <input
              type="radio"
              name={name}
              value={mode}
              checked={value === mode}
              disabled={unavailable}
              onChange={() => onChange(mode)}
              className="mt-1 size-4 shrink-0 accent-accent"
              aria-label={title}
            />
            <span className="min-w-0 space-y-1">
              <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                <Icon className="size-4 shrink-0 text-accent-ink" aria-hidden="true" />
                {title}
              </span>
              <span className="block text-sm leading-snug text-ink-soft">{description}</span>
              <span className="block text-xs font-medium text-ink-soft">
                {unavailable ? tr("Disponível quando a API do HiAnoter estiver ativada.") : ads}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
