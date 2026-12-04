import { tr, useUiLanguage } from "@/lib/ui-language";
import { useId } from "react";
import { LANGUAGES } from "@/lib/languages";

export function TranscriptionLanguageSelect({ value, onChange, disabled = false, isDefault = false }: {
  value: string;
  onChange: (language: string) => void;
  disabled?: boolean;
  isDefault?: boolean;
}) {
  useUiLanguage();
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-ink">{isDefault ? tr("Idioma padrão do áudio") : tr("Idioma do áudio")}</label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        aria-describedby={`${id}-help`}
        className="w-full rounded-xl border border-line bg-surface2 px-3 py-2.5 text-base text-ink focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50"
      >
        <option value="">{tr("Detectar automaticamente")}</option>
        {LANGUAGES.map((language) => (
          <option key={language.value} value={language.value}>{tr(language.label)}</option>
        ))}
      </select>
      <p id={`${id}-help`} className="text-xs leading-relaxed text-ink-soft">
        {isDefault ? tr("Você pode escolher outro idioma ao transcrever uma gravação.") : tr("Escolha o idioma falado neste áudio. Vale apenas para esta transcrição.")}
      </p>
    </div>
  );
}
