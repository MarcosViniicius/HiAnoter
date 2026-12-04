import { tr, useUiLanguage } from "@/lib/ui-language";
import { useId } from "react";
import { Laptop, Moon, Palette, Sun, User } from "lucide-react";
import { useTheme, type Theme } from "@/context/ThemeContext";
import { useUserName } from "@/lib/user-profile";
import { cn } from "@/lib/utils";

export function AppearanceConfigCard({
  onChange,
}: {
  onChange: (key: string, value: string) => void;
}) {
  useUiLanguage();
  const { theme, setTheme } = useTheme();
  const [userName, saveUserName] = useUserName();
  const nameInputId = useId();
  const nameHintId = useId();

  const handleSelect = (t: Theme) => {
    setTheme(t);
    onChange("theme", t);
  };

  const options: Array<{
    id: Theme;
    title: string;
    description: string;
    icon: typeof Sun;
  }> = [
    {
      id: "light",
      title: tr("Claro"),
      description: tr("Papel aquecido e leitura confortável"),
      icon: Sun,
    },
    {
      id: "dark",
      title: tr("Escuro"),
      description: tr("Tons profundos e contraste suave à noite"),
      icon: Moon,
    },
    {
      id: "system",
      title: tr("Sistema"),
      description: tr("Segue automaticamente o tema do seu dispositivo"),
      icon: Laptop,
    },
  ];

  return (
    <div className="liquid-surface space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
      {/* Header do Card */}
      <div className="flex items-center gap-2.5 pb-2 border-b border-line">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-soft text-accent-ink">
          <Palette className="h-4 w-4" />
        </div>
        <div>
          <h3 className="text-xs sm:text-sm font-bold text-ink flex items-center gap-1.5">
            {tr("Aparência")}
          </h3>
          <p className="text-[11px] text-ink-soft">
            {tr("Escolha o tema do app.")}
          </p>
        </div>
      </div>

      {/* Opções de Tema */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {options.map((opt) => {
          const Icon = opt.icon;
          const isSelected = theme === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => handleSelect(opt.id)}
              className={cn(
                "liquid-control flex flex-col items-start gap-2 rounded-xl border p-3 text-left touch-tap",
                isSelected
                  ? "border-accent bg-accent-soft/50 ring-1 ring-accent text-ink shadow-sm"
                  : "border-line bg-surface2/50 text-ink-soft hover:bg-surface2 hover:border-line2 hover:text-ink",
              )}
            >
              <div className="flex items-center justify-between w-full">
                <span
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-lg transition-colors",
                    isSelected ? "bg-accent text-white" : "bg-subtle text-ink-soft",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                {isSelected && (
                  <span className="h-2 w-2 rounded-full bg-accent" />
                )}
              </div>
              <div>
                <span className="text-xs font-bold text-ink block">{opt.title}</span>
                <span className="text-[10.5px] text-ink-faint leading-tight block mt-0.5">
                  {opt.description}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Nome exibido na saudação */}
      <div className="space-y-1.5 border-t border-line pt-3.5">
        <label htmlFor={nameInputId} className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <User className="h-3.5 w-3.5 text-accent-ink" aria-hidden="true" />
          {tr("Como podemos te chamar?")}
        </label>
        <input
          id={nameInputId}
          aria-describedby={nameHintId}
          type="text"
          maxLength={40}
          value={userName}
          onChange={(e) => saveUserName(e.target.value)}
          placeholder={tr("Seu nome ou apelido (ex: Marcos)")}
          className="min-h-11 w-full rounded-xl border border-line bg-surface2 px-3 text-xs sm:text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-accent/40"
        />
        <p id={nameHintId} className="text-[11px] text-ink-faint">
          {tr("Usado para personalizar a saudação na tela inicial.")}
        </p>
      </div>
    </div>
  );
}
