import { HelpCircle } from "lucide-react";
import { useFieldHelp } from "@/hooks/useFieldHelp";
import { cn } from "@/lib/utils";

/**
 * Ícone de ajuda que mostra o texto `help` do campo (vindo do backend).
 * Acessível: o próprio botão carrega a descrição em aria-label e o tooltip
 * aparece no hover e no foco.
 */
export function FieldHelp({ k, className }: { k: string; className?: string }) {
  const help = useFieldHelp(k);
  if (!help) return null;
  return (
    <span className={cn("group relative inline-flex align-middle", className)}>
      <button
        type="button"
        aria-label={`Ajuda: ${help}`}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-ink-faint transition-colors hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute left-1/2 top-full z-50 mt-1.5 hidden w-64 -translate-x-1/2 rounded-xl border border-line bg-paper p-2.5 text-[11px] leading-relaxed text-ink-soft shadow-depth group-hover:block group-focus-within:block"
      >
        {help}
      </span>
    </span>
  );
}
