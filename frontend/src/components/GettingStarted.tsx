import { tr, useUiLanguage } from "@/lib/ui-language";
import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  Circle,
  ChevronDown,
} from "lucide-react";
import { api } from "@/lib/api";
import { getSummaryAiChoices, getTranscriptionChoices } from "@/lib/engine-choices";
import { cn } from "@/lib/utils";

/**
 * Checklist de primeiros passos, guiando quem chega agora:
 * transcrição → IA de resumo → primeira gravação → primeiro resumo.
 * Esconde-se automaticamente quando tudo estiver pronto.
 */
export function GettingStarted({
  hasRecordings,
  hasSummary,
}: {
  hasRecordings: boolean;
  hasSummary: boolean;
}) {
  useUiLanguage();
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: api.settings, staleTime: 30_000 });
  const settings = settingsQuery.data;
  const transcription = getTranscriptionChoices(settings);
  const generation = getSummaryAiChoices(settings);
  const transcriptionReady = transcription.choices.some((choice) => choice.id === transcription.defaultId && choice.configured);
  const llmConfigured = generation.choices.some((choice) => choice.id === generation.defaultId && choice.configured);

  const steps = [
    {
      id: "transcription",
      done: transcriptionReady,
      title: tr("Escolha como transcrever"),
      detail: transcriptionReady
        ? tr("Pronto para transcrever.")
        : tr("Selecione um motor local ou configure um provedor na nuvem."),
    },
    {
      id: "llm",
      done: llmConfigured,
      title: tr("Adicione a IA de resumo (opcional)"),
      detail: llmConfigured
        ? tr("IA configurada.")
        : tr("Ative resumos, mapas mentais e chat."),
    },
    {
      id: "first",
      done: hasRecordings,
      title: tr("Grave ou importe o primeiro áudio"),
      detail: hasRecordings ? tr("Você já tem gravações.") : tr("Grave ao vivo pelo microfone ou importe um arquivo."),
    },
    {
      id: "summary",
      done: hasSummary,
      title: tr("Gere o resumo"),
      detail: hasSummary
        ? tr("Resumo pronto.")
        : tr("Abra uma gravação e gere o resumo no estilo que preferir."),
    },
  ];

  const doneCount = steps.filter((s) => s.done).length;
  if (!settings || doneCount === steps.length) return null;

  return (
    <details className="liquid-surface group rounded-2xl border border-line bg-surface px-4">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">
        <span className="flex-1">{tr("Primeiros passos")}</span>
        <span className="text-xs tabular-nums text-ink-soft">{doneCount}/{steps.length}</span>
        <ChevronDown className="size-4 text-ink-soft group-open:rotate-180" aria-hidden="true" />
      </summary>

      <ul className="divide-y divide-line">
        {steps.map((step) => {
          return (
            <li key={step.id} className="flex items-start gap-2.5 py-2">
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
                </div>
                {!step.done && <p className="text-xs leading-snug text-ink-faint">{step.detail}</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
