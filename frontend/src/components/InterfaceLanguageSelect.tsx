import { useId } from "react";
import { setUiLanguage, tr, useUiLanguage } from "@/lib/ui-language";
import { Select } from "./ui/select";

export function InterfaceLanguageSelect() {
  const id = useId();
  const language = useUiLanguage();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-semibold text-ink">{tr("Idioma da interface")}</label>
      <Select id={id} value={language} onChange={setUiLanguage} options={[
        { value: "pt-BR", label: "Português (Brasil)" },
        { value: "en", label: "English" },
      ]} />
    </div>
  );
}
