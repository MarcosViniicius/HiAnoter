import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  Circle,
  FileText,
  KeyRound,
  Mic,
  Settings as SettingsIcon,
  UploadCloud,
} from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";

/**
 * Checklist de primeiros passos, guiando quem chega agora:
 * transcrição → IA de resumo → primeira gravação → primeiro resumo.
 * Esconde-se automaticamente quando tudo estiver pronto.
 */
export function GettingStarted({
  hasRecordings,
  hasSummary,
  onRecord,
  onImport,
  onOpenSettings,
}: {
  hasRecordings: boolean;
  hasSummary: boolean;
  onRecord: () => void;
  onImport: () => void;
  onOpenSettings: () => void;
}) {
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: api.settings, staleTime: 30_000 });
  const settings = settingsQuery.data;

  const provider = (settings?.settings.find((s) => s.key === "transcription_provider")?.value as string) ||
    "local";
  const prov = settings?.configured_providers;
  const transcriptionReady = provider === "local" ? true : Boolean(prov?.openrouter);
  const llmConfigured = Boolean(prov?.openrouter || prov?.openai || prov?.gemini);

  const steps = [
    {
      id: "transcription",
      done: transcriptionReady,
      icon: SettingsIcon,
      title: "Escolha como transcrever",
      detail: transcriptionReady
        ? "Pronto para transcrever."
        : "No seu PC (offline) ou na nuvem. Se escolher a nuvem, informe a chave.",
      label: "Abrir Configurações",
      action: onOpenSettings,
    },
    {
      id: "llm",
      done: llmConfigured,
      icon: KeyRound,
      title: "Adicione a IA de resumo (opcional)",
      detail: llmConfigured
        ? "IA configurada."
        : "Sem chave de IA você ainda transcreve — mas não gera resumo, mapa mental nem chat.",
      label: "Configurar IA",
      action: onOpenSettings,
    },
    {
      id: "first",
      done: hasRecordings,
      icon: Mic,
      title: "Grave ou importe o primeiro áudio",
      detail: hasRecordings ? "Você já tem gravações." : "Grave ao vivo pelo microfone ou importe um arquivo.",
      label: "Gravar agora",
      action: onRecord,
    },
    {
      id: "summary",
      done: hasSummary,
      icon: FileText,
      title: "Gere o resumo",
      detail: hasSummary
        ? "Resumo pronto."
        : "Abra uma gravação e gere o resumo no estilo que preferir.",
      label: "Importar áudio",
      action: onImport,
    },
  ];

  const doneCount = steps.filter((s) => s.done).length;
  if (doneCount === steps.length) return null;

  return (
    <section className="rounded-2xl sm:rounded-3xl border border-accent/30 bg-accent-soft/20 p-4 sm:p-5 shadow-soft space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
            <UploadCloud className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-ink">Primeiros passos</h3>
            <p className="text-[11px] text-ink-soft">Deixe tudo pronto em poucos cliques.</p>
          </div>
        </div>
        <span className="shrink-0 font-mono text-xs font-semibold text-accent-deep">
          {doneCount}/{steps.length}
        </span>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-accent/15">
        <div
          className="h-full rounded-full bg-accent transition-all"
          style={{ width: `${(doneCount / steps.length) * 100}%` }}
        />
      </div>

      <ul className="space-y-2">
        {steps.map((step) => {
          const Icon = step.icon;
          return (
            <li key={step.id} className="flex items-start gap-2.5">
              {step.done ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
              ) : (
                <Circle className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      "text-[12.5px] font-semibold",
                      step.done ? "text-ink-soft line-through decoration-line" : "text-ink",
                    )}
                  >
                    {step.title}
                  </span>
                  {!step.done && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={step.action}
                      className="h-6 px-2 text-[11px] font-semibold text-accent hover:text-accent-deep"
                    >
                      <Icon className="mr-1 h-3 w-3" />
                      {step.label}
                    </Button>
                  )}
                </div>
                <p className="text-[11px] leading-snug text-ink-faint">{step.detail}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
