import { tr, useUiLanguage } from "@/lib/ui-language";
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, Upload, User, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { buildPatch, useSettings, useUpdateSettings } from "@/hooks/useSettings";
import { api } from "@/lib/api";
import { getUserName, setUserName } from "@/lib/user-profile";
import { Button } from "./ui/button";
import { DefaultEngineSettings } from "./DefaultEngineSettings";
import { getSummaryAiChoices, getTranscriptionChoices, settingsValues } from "@/lib/engine-choices";
import { UsageModeOptions, type UsageMode } from "./UsageModeOptions";
import { InterfaceLanguageSelect } from "./InterfaceLanguageSelect";
import { AutoCompactionControl } from "./AutoCompactionControl";

export function OnboardingModal({ open, onClose, isReview = false }: {
  open: boolean;
  onClose: () => void;
  isReview?: boolean;
}) {
  useUiLanguage();
  const { data, isPending, error: settingsError, refetch } = useSettings();
  const queryClient = useQueryClient();
  const updateSettings = useUpdateSettings();
  const [selection, setSelection] = useState<UsageMode | null>(null);
  const [step, setStep] = useState<"mode" | "preferences">("mode");
  const [changes, setChanges] = useState<Record<string, string>>({});
  const [userName, setUserNameInput] = useState<string>(getUserName);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const nameId = useId();
  const busy = updateSettings.isPending || importing;
  const stored = settingsValues(data);
  const supportsAutoCompaction = "auto_compact_days" in stored;
  const audioFormats = useQuery({ queryKey: ["audio-formats"], queryFn: api.audioFormats, staleTime: 60_000,
    enabled: open && step === "preferences" && supportsAutoCompaction, retry: false });
  const available = data?.sponsored_available === true;
  const legacySponsored = stored.usage_mode === "sponsored";
  const sponsoredAudio = stored.default_transcription_provider ? stored.default_transcription_provider === "hianoter" : legacySponsored;
  const sponsoredAi = stored.default_llm_provider ? stored.default_llm_provider === "hianoter" : legacySponsored;
  const mode = selection ?? (available && (!isReview || (sponsoredAudio && sponsoredAi)) ? "sponsored" : "own");
  const applyPreset = !isReview || selection !== null;
  const ownAudio = getTranscriptionChoices(data).choices.find((choice) => choice.id === stored.transcription_provider && choice.configured)?.id ?? "local";
  const ownAiChoices = getSummaryAiChoices(data).choices.filter((choice) => choice.id !== "hianoter" && choice.configured);
  const ownAi = ownAiChoices.find((choice) => choice.id === stored.llm_provider)?.id ?? ownAiChoices[0]?.id ?? "openrouter";
  const presetValues: Record<string, string> = applyPreset
    ? mode === "offline"
      ? {
          default_transcription_provider: "local",
          default_llm_provider: ownAi,
          auto_summarize: "false",
        }
      : {
          default_transcription_provider: mode === "sponsored" ? "hianoter" : ownAudio,
          default_llm_provider: mode === "sponsored" ? "hianoter" : ownAi,
        }
    : {};
  const values = { ...stored, ...presetValues, ...changes } as Record<string, string>;
  const setValue = (name: string, value: string) => setChanges((previous) => ({ ...previous, [name]: value }));

  const dismiss = () => { if (!busy) onClose(); };
  useFocusTrap(open, panelRef, dismiss);

  if (!open) return null;

  const finish = async () => {
    setError("");
    const patch = buildPatch(data?.settings ?? [], values, new Set([...Object.keys(presetValues), ...Object.keys(changes)]));
    try {
      if (userName.trim()) setUserName(userName);
      await updateSettings.mutateAsync(patch);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("Não foi possível salvar o modo de uso."));
    }
  };

  const importSettings = async (file?: File) => {
    if (!file) return;
    setError("");
    setImporting(true);
    try {
      const backup: unknown = JSON.parse(await file.text());
      await api.importSettingsBackup(backup);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["settings"] }),
        queryClient.invalidateQueries({ queryKey: ["health"] }),
      ]);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("Não foi possível importar as configurações."));
    } finally {
      setImporting(false);
    }
  };

  const title = step === "preferences" ? tr("Motores de processamento") : isReview ? tr("Como você quer usar o HiAnoter?") : tr("Boas-vindas ao HiAnoter");

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center app-modal-overlay bg-black/55">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="app-modal-frame flex w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-paper shadow-depth"
      >
        <header className="flex items-start justify-between gap-2 border-b border-line px-4 py-3 sm:px-6 sm:py-5">
          <div>
            <h2 id={titleId} className="font-serif text-xl font-semibold leading-tight tracking-tight text-ink sm:text-2xl">{title}</h2>
            <p className="mt-1 text-sm leading-snug text-ink-soft">
              {step === "mode"
                ? tr("Escolha como transcrever seus áudios e usar resumos e chat.")
                : tr("Escolha separadamente como transcrever e como gerar resumos, mapas e respostas.")}
            </p>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={dismiss} disabled={busy} aria-label={tr("Fechar configuração inicial")} className="size-11 shrink-0">
            <X className="size-5" aria-hidden="true" />
          </Button>
        </header>

        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => {
          event.preventDefault();
          if (!data || busy || (mode === "sponsored" && !available)) return;
          if (step === "mode") {
            if (userName.trim()) setUserName(userName);
            setError("");
            setStep("preferences");
          }
          else void finish();
        }}>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
            {isPending && <p role="status" className="text-sm text-ink-soft">{tr("Carregando modos de uso…")}</p>}
            {settingsError && (
              <div role="alert" className="text-sm text-danger-fg">
                {tr("Não foi possível carregar as configurações.")}
                <Button type="button" variant="ghost" onClick={() => void refetch()}>{tr("Tentar novamente")}</Button>
              </div>
            )}
            {data && step === "mode" && (
              <>
                <div className="space-y-1.5 rounded-xl border border-line bg-surface p-3.5">
                  <label htmlFor={nameId} className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <User className="h-3.5 w-3.5 text-accent-ink" aria-hidden="true" />
                    {tr("Como podemos te chamar?")}
                  </label>
                  <input
                    id={nameId}
                    type="text"
                    maxLength={40}
                    autoComplete="given-name"
                    value={userName}
                    onChange={(event) => setUserNameInput(event.target.value)}
                    disabled={busy}
                    placeholder={tr("Seu nome ou apelido (ex: Marcos)")}
                    className="min-h-11 w-full rounded-lg border border-line bg-surface2 px-3 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                </div>
                <InterfaceLanguageSelect />
                <UsageModeOptions value={mode} onChange={(next) => {
                  setSelection(next);
                  setChanges((previous) => {
                    const updated = { ...previous };
                    delete updated.default_transcription_provider;
                    delete updated.default_llm_provider;
                    delete updated.auto_summarize;
                    return updated;
                  });
                }} sponsoredAvailable={available} disabled={busy} />
              </>
            )}
            {data && step === "preferences" && (
              <>
                {mode === "offline" && (
                  <p className="rounded-xl border border-accent-line bg-accent-soft px-3.5 py-2.5 text-xs leading-relaxed text-ink">
                    {tr("Modo offline ativo: o Whisper local transcreve no aparelho sem enviar o áudio para a nuvem. Resumos automáticos ficam desativados até você pedir.")}
                  </p>
                )}
                <DefaultEngineSettings
                  values={values}
                  settings={data}
                  onChange={setValue}
                  disabled={busy}
                  preset={mode === "sponsored" ? "sponsored" : "own"}
                />
                {supportsAutoCompaction && audioFormats.data?.storage_formats?.length !== 0 && <AutoCompactionControl
                  value={values.auto_compact_days} onChange={value => setValue("auto_compact_days", value)}
                  disabled={busy} onboarding />}
              </>
            )}
            {error && <p role="alert" className="text-sm text-danger-fg">{error}</p>}
          </div>

          <footer className="space-y-1 border-t border-line bg-surface px-4 py-3 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {step === "preferences" ? (
                <Button type="button" variant="ghost" size="md" className="min-h-11" disabled={busy} onClick={() => { setStep("mode"); setError(""); }}>
                  <ArrowLeft className="size-4" aria-hidden="true" />{" "}{tr("Voltar")}
                </Button>
              ) : (
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg text-xs font-medium text-accent-ink underline-offset-4 hover:underline focus-within:ring-2 focus-within:ring-accent">
                  <Upload className="size-4" aria-hidden="true" />
                  {importing ? tr("Importando…") : tr("Importar backup")}
                  <input type="file" accept=".json,application/json" disabled={busy || !data} className="sr-only"
                    onChange={event => { void importSettings(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
                </label>
              )}
              <Button type="submit" size="md" loading={updateSettings.isPending} disabled={!data || busy || (mode === "sponsored" && !available)} className="ml-auto min-h-11">
                {step === "mode" ? tr("Continuar") : tr("Salvar e começar")}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}
