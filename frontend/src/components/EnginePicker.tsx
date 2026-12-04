import { useId } from "react";
import { Settings2 } from "lucide-react";
import { tr } from "@/lib/ui-language";
import type { EngineChoice } from "@/lib/engine-choices";
import { Button } from "./ui/button";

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
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-xs font-semibold text-ink">{label}</label>
      <div className="flex items-center gap-2">
        <select id={id} value={active?.id ?? ""} disabled={disabled || available.length === 0}
          onChange={(event) => {
            const choice = available.find((item) => item.id === event.target.value);
            if (choice) onChange(choice.id);
          }}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-sm text-ink focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
        >
          {!active && <option value="" disabled>{tr("Selecione um motor")}</option>}
          {available.map((choice) => <option key={choice.id} value={choice.id}>{tr(choice.label)}</option>)}
        </select>
        {onConfigure && (
          <Button type="button" size="sm" variant="surface" className="min-h-11 shrink-0"
            onClick={onConfigure} disabled={disabled} aria-label={tr("Configurar {0}", { 0: label.toLocaleLowerCase() })}>
            <Settings2 className="size-4" aria-hidden="true" />
            {tr("Configurar")}
          </Button>
        )}
      </div>
      {active?.subtitle && <p className="break-words text-xs text-ink-soft">{tr(active.subtitle)}</p>}
    </div>
  );
}
