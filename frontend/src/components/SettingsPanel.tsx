import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, PlayCircle, RotateCcw, Settings as SettingsIcon, Sparkles, Wand2, X } from "lucide-react";
import { buildPatch, useResetSettings, useSettings, useUpdateSettings } from "@/hooks/useSettings";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { useConfirm } from "./ui/confirm-dialog";
import { FieldHelpProvider } from "@/hooks/useFieldHelp";
import { Button } from "./ui/button";
import { Skeleton } from "./ui/skeleton";
import { LLMConfigCard } from "./LLMConfigCard";
import { TranscriptionConfigCard } from "./TranscriptionConfigCard";
import { NotionConfigCard } from "./NotionConfigCard";
import { AdvancedConfigCard } from "./AdvancedConfigCard";
import { SecurityConfigCard } from "./SecurityConfigCard";
import { StorageCard } from "./StorageCard";
import { NativeServerCard } from "./NativeServerCard";
import { AppearanceConfigCard } from "./AppearanceConfigCard";
import { BackupRestoreCard } from "./BackupRestoreCard";
import { OnboardingModal } from "./OnboardingModal";
import type { SettingsTestResult } from "@/types";

export function SettingsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, isLoading, error: settingsError, refetch: reloadSettings } = useSettings();
  const update = useUpdateSettings();
  const reset = useResetSettings();
  const confirm = useConfirm();

  const [activeTab, setActiveTab] = useState<"principais" | "avancado" | "backup">("principais");
  const [values, setValues] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [savedOk, setSavedOk] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<SettingsTestResult | null>(null);
  const testRequestRef = useRef<AbortController | null>(null);

  const cancelTest = () => {
    testRequestRef.current?.abort();
    testRequestRef.current = null;
    setTesting(false);
    setTestResult(null);
  };

  const runTest = async () => {
    if (testRequestRef.current) return;
    const controller = new AbortController();
    testRequestRef.current = controller;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await api.testSettings(buildPatch(data?.settings ?? [], values, touched), controller.signal);
      if (testRequestRef.current === controller && !controller.signal.aborted) setTestResult(result);
    } catch (err: any) {
      if (testRequestRef.current !== controller || controller.signal.aborted) return;
      setTestResult({
        ok: false,
        checks: [{ id: "error", label: "Falha ao testar", ok: false, detail: err?.message || "Erro desconhecido" }],
      });
    } finally {
      if (testRequestRef.current === controller) {
        testRequestRef.current = null;
        setTesting(false);
      }
    }
  };

  useEffect(() => {
    if (!open) { setTestResult(null); setTesting(false); }
    return () => { testRequestRef.current?.abort(); testRequestRef.current = null; };
  }, [open]);

  const dirty = touched.size > 0;

  // Saída segura: nunca descarta alterações silenciosamente.
  const requestClose = () => {
    if (!dirty) {
      onClose();
      return;
    }
    void (async () => {
      const ok = await confirm({
        title: "Descartar alterações não salvas?",
        description: "As mudanças feitas nesta tela serão perdidas.",
        tone: "danger",
        confirmLabel: "Descartar",
      });
      if (ok) onClose();
    })();
  };

  const items = data?.settings ?? [];
  const panelRef = useRef<HTMLElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = requestClose;

  useEffect(() => {
    if (open && items.length > 0) {
      setValues((current) => Object.fromEntries(items.map((item) => [
        item.key,
        touched.has(item.key) ? current[item.key] : item.secret ? "" : String(item.value ?? ""),
      ])));
    }
  }, [open, items, touched]);

  // Focus trap + Escape + retorno de foco (acessibilidade)
  useEffect(() => {
    if (!open) return;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const closeBtn = panel?.querySelector<HTMLElement>('button[aria-label="Fechar configurações"]');
    (closeBtn ?? panel)?.focus?.();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const focusables = Array.from(
        panel.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      ).filter((el) => !el.hasAttribute("disabled") && el.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      prevFocusRef.current?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setTouched(new Set());
      setNotice(null);
      setValues({});
      update.reset();
      reset.reset();
    }
  }, [open, update.reset, reset.reset]);

  if (!open) return null;

  const setValue = (key: string, val: string) => {
    cancelTest();
    setValues((p) => ({ ...p, [key]: val }));
    setTouched((p) => new Set(p).add(key));
  };

  const onSave = () => {
    setNotice(null);
    const patch = buildPatch(items, values, touched);
    update.mutate(patch, {
      onSuccess: (res) => {
        setSavedOk(true);
        setTouched(new Set());
        setNotice(res.notice || "Configurações salvas com sucesso.");
        window.setTimeout(() => setSavedOk(false), 2400);
      },
    });
  };

  const onReset = async () => {
    const ok = await confirm({
      title: "Restaurar os padrões?",
      description: "Desfaz os ajustes feitos no menu de configurações.",
      tone: "danger",
      confirmLabel: "Restaurar",
    });
    if (!ok) return;
    cancelTest();
    reset.mutate(undefined, {
      onSuccess: () => {
        setNotice("Padrões restaurados.");
        setTouched(new Set());
      },
    });
  };

  return (
    <FieldHelpProvider items={data?.settings ?? []}>
      <>
      <div className="fixed inset-0 z-[60]">
        <div
          className="absolute inset-0 bg-night/40 backdrop-blur-[2px]"
          onClick={requestClose}
          aria-hidden="true"
        />
        <section
          ref={panelRef as React.RefObject<HTMLElement>}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="Configurações"
          className="absolute inset-y-0 right-0 flex w-full max-w-full sm:max-w-[540px] flex-col bg-surface shadow-depth animate-fade-in outline-none"
        >
          {/* Header */}
          <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-6 sm:py-4 pt-safe sm:pt-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-white shadow-sm">
                <SettingsIcon className="h-4 w-4" />
              </span>
              <div>
                <h2 className="font-serif text-base sm:text-lg font-semibold tracking-tight text-ink">
                  Configurações
                </h2>
                <p className="text-[11px] text-ink-faint">
                  {dirty ? "alterações não salvas — clique em Salvar" : "nada pendente"}
                </p>
              </div>
            </div>
            <button
              onClick={requestClose}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-faint transition-colors hover:bg-subtle hover:text-ink touch-tap"
              aria-label="Fechar configurações"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          {/* Tab switcher: Principais vs Avançado vs Backup */}
          <div className="flex border-b border-line bg-surface2/50 px-4 sm:px-6 pt-2 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab("principais")}
              className={cn(
                "flex items-center gap-2 border-b-2 px-3 sm:px-4 py-2.5 text-xs font-semibold whitespace-nowrap transition-all",
                activeTab === "principais"
                  ? "border-accent text-accent-deep bg-surface rounded-t-lg shadow-sm"
                  : "border-transparent text-ink-soft hover:text-ink",
              )}
            >
              Configurações
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("avancado")}
              className={cn(
                "flex items-center gap-2 border-b-2 px-3 sm:px-4 py-2.5 text-xs font-semibold whitespace-nowrap transition-all",
                activeTab === "avancado"
                  ? "border-accent text-accent-deep bg-surface rounded-t-lg shadow-sm"
                  : "border-transparent text-ink-soft hover:text-ink",
              )}
            >
              Avançado
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("backup")}
              className={cn(
                "flex items-center gap-2 border-b-2 px-3 sm:px-4 py-2.5 text-xs font-semibold whitespace-nowrap transition-all",
                activeTab === "backup"
                  ? "border-accent text-accent-deep bg-surface rounded-t-lg shadow-sm"
                  : "border-transparent text-ink-soft hover:text-ink",
              )}
            >
              Exportações & Backups
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
            {isLoading && (
              <div className="space-y-6">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="space-y-2">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-9 w-full" />
                  </div>
                ))}
              </div>
            )}

            {!isLoading && activeTab === "principais" && (
              <div className="space-y-6 animate-fade-in">
                {/* Botão Refazer Onboarding */}
                <div className="flex items-center justify-between rounded-2xl border border-accent/30 bg-accent/5 p-3.5 shadow-soft">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
                      <Sparkles className="h-4 w-4" />
                    </span>
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-ink">Configuração Guiada</h4>
                      <p className="text-[11px] text-ink-soft">Revise ou altere suas opções passo a passo</p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="surface"
                    onClick={() => setOnboardingOpen(true)}
                    className="border border-accent/40 text-accent font-semibold hover:bg-accent hover:text-white text-xs h-8 shadow-sm"
                  >
                    <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                    Refazer Onboarding
                  </Button>
                </div>

                {/* Testar configuração */}
                <section aria-labelledby="configuration-test-title" className="rounded-2xl border border-line bg-surface p-3.5 shadow-soft space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-surface2 text-accent">
                        <Wand2 className="h-4 w-4" />
                      </span>
                      <div>
                        <h4 id="configuration-test-title" className="text-xs sm:text-sm font-bold text-ink">Testar configuração</h4>
                        <p className="text-[11px] text-ink-soft">
                          Testa os valores desta tela sem salvar. Verifica áudio, configuração da transcrição e conexão com a IA.
                        </p>
                      </div>
                    </div>
                    <Button size="sm" variant="surface" onClick={runTest} loading={testing} disabled={Boolean(settingsError) || update.isPending || reset.isPending} className="shrink-0">
                      {!testing && <PlayCircle className="mr-1.5 h-3.5 w-3.5" />}
                      {testing ? "Testando…" : "Testar"}
                    </Button>
                  </div>
                  {testing && <div className="flex flex-wrap items-center justify-between gap-2">
                    <p role="status" className="text-xs text-ink-soft">Verificando configurações e aguardando o provedor…</p>
                    <Button size="sm" variant="ghost" onClick={cancelTest}>Cancelar teste</Button>
                  </div>}

                  {testResult && (
                    <div>
                    <p role="status" className="mb-2 text-xs font-semibold text-ink">{testResult.ok ? "Teste concluído." : "Teste concluído: confira os itens abaixo."}</p>
                    <ul className="space-y-1.5" aria-label="Resultados do teste de configurações">
                      {testResult.checks.map((c) => (
                        <li key={c.id} className="flex items-start gap-2 text-[11.5px]">
                          {c.ok ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                          ) : (
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger-fg" />
                          )}
                          <span className="min-w-0">
                            <span className="font-semibold text-ink">{c.label}:</span>{" "}
                            <span className={cn("break-words", c.ok ? "text-ink-soft" : "text-danger-fg")}>{c.detail}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                    </div>
                  )}
                </section>

                <AppearanceConfigCard
                  values={values}
                  onChange={setValue}
                />
                <LLMConfigCard
                  values={values}
                  onChange={setValue}
                  settings={data}
                />
                <TranscriptionConfigCard
                  values={values}
                  onChange={setValue}
                  settings={data}
                />
                <NotionConfigCard
                  values={values}
                  onChange={setValue}
                  settings={data}
                />
                <SecurityConfigCard
                  values={values}
                  onChange={setValue}
                  settings={data}
                />
                <div className="flex flex-wrap gap-x-5 text-sm text-accent">
                  <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="./privacy.html">
                    Política de privacidade
                  </a>
                  <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="mailto:marcosvinicius.lucena27@gmail.com">
                    Suporte por e-mail
                  </a>
                </div>
              </div>
            )}

            {!isLoading && activeTab === "avancado" && (
              <div className="space-y-6 animate-fade-in">
                <NativeServerCard />
                <AdvancedConfigCard
                  values={values}
                  onChange={setValue}
                />
                <StorageCard
                  values={values}
                  onChange={setValue}
                />
              </div>
            )}

            {!isLoading && activeTab === "backup" && (
              <div className="animate-fade-in">
                <BackupRestoreCard />
              </div>
            )}
          </div>

          {/* Feedback / Aviso */}
          {(settingsError || update.error || reset.error) && (
            <div role="alert" className="px-4 py-3 text-sm text-danger-fg">
              {(settingsError || update.error || reset.error)?.message}
              {settingsError && <Button variant="ghost" size="sm" onClick={() => void reloadSettings()}>Tentar novamente</Button>}
            </div>
          )}
          {notice && (
            <div className="border-t border-line bg-surface2 px-4 py-2.5 sm:px-6 text-xs text-ink">
              {savedOk && (
                <span className="inline-flex items-center gap-1.5 font-medium text-success-fg">
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                  {notice}
                </span>
              )}
              {!savedOk && <span className="text-ink-soft">{notice}</span>}
            </div>
          )}

          {/* Footer */}
          <footer className="flex items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3 sm:px-6 pb-safe sm:pb-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={onReset}
              disabled={isLoading || update.isPending || reset.isPending}
              className="text-ink-faint hover:text-ink"
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              Restaurar Padrões
            </Button>

            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <span className="hidden sm:inline truncate font-mono text-[10px] text-ink-faint" title={data?.file}>
                {data?.file}
              </span>
              <Button onClick={onSave} loading={update.isPending} disabled={isLoading || Boolean(settingsError) || reset.isPending || !dirty}>
                Salvar Configurações
              </Button>
            </div>
          </footer>
        </section>
      </div>

      {/* Modal de Onboarding / Revisão */}
      <OnboardingModal
        open={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        isReview={true}
      />
      </>
    </FieldHelpProvider>
  );
}
