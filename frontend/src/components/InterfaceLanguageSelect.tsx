import { useId } from "react";
import { setUiLanguage, tr, useUiLanguage } from "@/lib/ui-language";

export function InterfaceLanguageSelect() {
  const id = useId();
  const language = useUiLanguage();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-semibold text-ink">{tr("Idioma da interface")}</label>
      <select id={id} value={language}
        onChange={event => setUiLanguage(event.target.value === "en" ? "en" : "pt-BR")}
        className="min-h-11 w-full rounded-lg border border-line bg-surface2 px-3 text-base text-ink">
        <option value="pt-BR">Português (Brasil)</option>
        <option value="en">English</option>
      </select>
    </div>
  );
}
