import { useId } from "react";
import { tr } from "@/lib/ui-language";

const WEEKLY_INTERVAL = "7";

export function AutoCompactionControl({ value, onChange, disabled = false, onboarding = false }: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  onboarding?: boolean;
}) {
  const interval = useId();
  const description = useId();
  const enabled = value !== "0";

  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2 rounded-xl border border-line bg-surface p-3.5">
      <legend className="px-1 text-sm font-semibold text-ink">{tr("Compactação automática")}</legend>
      <p id={description} className="text-sm leading-relaxed text-ink-soft">
        {tr("Economiza espaço convertendo áudios já processados quando a nova cópia fica menor.")}
        {" "}{tr("A compactação roda enquanto o app ou servidor está ativo.")}
        {onboarding && <> {tr("Você pode mudar essa escolha em Configurações → Avançado → Armazenamento.")}</>}
      </p>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg text-sm font-medium text-ink">
        <input type="checkbox" checked={enabled} aria-describedby={description}
          onChange={event => onChange(event.target.checked ? WEEKLY_INTERVAL : "0")}
          className="size-4 shrink-0 accent-accent" />
        {tr("Ativar compactação automática")}
      </label>
      {enabled && <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={interval} className="text-sm text-ink-soft">{tr("Compactar a cada (dias)")}</label>
        <input id={interval} type="number" inputMode="numeric" min={1} max={365} step={1} required
          value={value} onChange={event => onChange(event.target.value)}
          onBlur={() => {
            const days = Number(value);
            if (value === "" || !Number.isFinite(days)) onChange(WEEKLY_INTERVAL);
            else if (days < 1 || days > 365 || !Number.isInteger(days)) {
              onChange(String(Math.min(365, Math.max(1, Math.round(days)))));
            }
          }}
          className="min-h-11 w-24 rounded-xl border border-line bg-surface2 px-3 text-base text-ink focus:outline-none focus:ring-2 focus:ring-accent" />
      </div>}
    </fieldset>
  );
}
