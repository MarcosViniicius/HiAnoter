import { tr, useUiLanguage } from "@/lib/ui-language";
import { useId } from "react";
import { LANGUAGES } from "@/lib/languages";
import { Select } from "./ui/select";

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
      <Select
        id={id}
        value={value}
        onChange={onChange}
        disabled={disabled}
        describedBy={`${id}-help`}
        searchable
        searchPlaceholder={tr("Buscar idioma…")}
        options={[
          { value: "", label: tr("Detectar automaticamente") },
          ...LANGUAGES.map(({ value, label }) => ({ value, label: tr(label) })),
        ]}
      />
      <p id={`${id}-help`} className="text-xs leading-relaxed text-ink-soft">
        {isDefault ? tr("Você pode escolher outro idioma ao transcrever uma gravação.") : tr("Escolha o idioma falado neste áudio. Vale apenas para esta transcrição.")}
      </p>
    </div>
  );
}
