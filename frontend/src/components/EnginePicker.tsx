import { useId } from "react";
import { Settings2 } from "lucide-react";
import { tr } from "@/lib/ui-language";
import { cn } from "@/lib/utils";
import type { EngineChoice } from "@/lib/engine-choices";
import { Button } from "./ui/button";
import { Select } from "./ui/select";

export function EnginePicker<T extends string>({
  label, choices, value, onChange, onConfigure, disabled,
}: {
  label: string;
  choices: EngineChoice<T>[];
  value?: T;
  onChange: (value: T) => void;
  onConfigure?: () => void;
  disabled?: boolean;
}) {
  const id = useId();
  const available = onConfigure ? choices.filter((choice) => choice.configured) : choices;
  const active = available.find((choice) => choice.id === value);
  const configureLabel = tr("Configurar {0}", { 0: label.toLocaleLowerCase() });
  return (
    <div className={cn("min-w-0 space-y-1", onConfigure && "engine-picker")}>
      <label htmlFor={id} className="block text-xs font-semibold text-ink">{label}</label>
      <div className="flex items-center gap-2">
        <Select<T> id={id} value={(active?.id ?? "") as T} disabled={disabled || available.length === 0}
          onChange={onChange}
          placeholder={tr("Selecione um motor")}
          options={available.map((choice) => ({
            value: choice.id,
            label: tr(choice.label),
            description: choice.subtitle ? tr(choice.subtitle) : undefined,
          }))}
          className="flex-1"
        />
        {onConfigure && (
          <Button type="button" size="sm" variant="surface" className="min-h-11 shrink-0"
            onClick={onConfigure} disabled={disabled} aria-label={configureLabel} title={configureLabel}>
            <Settings2 className="size-4" aria-hidden="true" />
            <span className="engine-picker-config-label">{tr("Configurar")}</span>
          </Button>
        )}
      </div>
      {active?.subtitle && <p className="break-words text-xs text-ink-soft">{tr(active.subtitle)}</p>}
    </div>
  );
}
