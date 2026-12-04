import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, PlayCircle, RotateCcw, Settings as SettingsIcon, Sparkles, Wand2, X } from "lucide-react";
import { buildPatch, useResetSettings, useSettings, useUpdateSettings } from "@/hooks/useSettings";
import { cn } from "@/lib/utils";
import { api, CLEAR_SECRET, getAuthToken, setAuthToken } from "@/lib/api";
import { APP_VERSION } from "@/lib/platform";
import { useConfirm } from "./ui/confirm-dialog";
import { FieldHelpProvider } from "@/hooks/useFieldHelp";
import { Button } from "./ui/button";
import { Skeleton } from "./ui/skeleton";
import { NotionConfigCard } from "./NotionConfigCard";
import { AdvancedConfigCard } from "./AdvancedConfigCard";
import { SecurityConfigCard } from "./SecurityConfigCard";
import { StorageCard } from "./StorageCard";
import { NativeServerCard } from "./NativeServerCard";
import { AppearanceConfigCard } from "./AppearanceConfigCard";
import { BackupRestoreCard } from "./BackupRestoreCard";
import { OnboardingModal } from "./OnboardingModal";
import { DefaultEngineSettings } from "./DefaultEngineSettings";
import { TranscriptionNotifications } from "./TranscriptionNotifications";
import { AdPrivacyOptions } from "./AdPrivacyOptions";
import { InterfaceLanguageSelect } from "./InterfaceLanguageSelect";
import type { SettingsTestResult } from "@/types";

export function SettingsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  useUiLanguage();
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
        checks: [{ id: "error", label: tr("Falha ao testar"), ok: false, detail: err?.message || "Erro desconhecido" }],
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
        title: tr("Descartar alterações não salvas?"),
        description: tr("As mudanças feitas nesta tela serão perdidas."),
        tone: "danger",
        confirmLabel: tr("Descartar"),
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
    if (!open || onboardingOpen) return;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const closeBtn = panel?.querySelector<HTMLElement>("[data-settings-close]");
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
  }, [open, onboardingOpen]);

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
        if (typeof patch.auth_token === "string" && patch.auth_token && patch.auth_token !== CLEAR_SECRET && !getAuthToken()) {
          setAuthToken(patch.auth_token, { persist: true });
        }
        setSavedOk(true);
        setTouched(new Set());
        setNotice(res.notice || "Configurações salvas com sucesso.");
        window.setTimeout(() => setSavedOk(false), 2400);
      },
    });
  };

  const onReset = async () => {
    const ok = await confirm({
      title: tr("Restaurar os padrões?"),
      description: tr("Desfaz os ajustes feitos no menu de configurações."),
      tone: "danger",
      confirmLabel: tr("Restaurar"),
    });
    if (!ok) return;
    cancelTest();
    reset.mutate(undefined, {
      onSuccess: () => {
        setNotice(tr("Padrões restaurados."));
        setTouched(new Set());
      },
    });
  };

  return (
    <FieldHelpProvider items={data?.settings ?? []}>
      <>
      <div className="fixed inset-0 z-[60]">
        <div
          className="liquid-veil absolute inset-0"
          onClick={requestClose}
          aria-hidden="true"
        />
        <section
          ref={panelRef as React.RefObject<HTMLElement>}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={tr("Configurações")}
          className="liquid-sheet liquid-settings absolute inset-y-0 right-0 flex w-full max-w-full flex-col bg-paper outline-none sm:inset-y-3 sm:right-3 sm:max-w-[min(600px,calc(100%-1.5rem))] sm:rounded-3xl sm:border sm:border-line"
        >
          {/* Header */}
          <header className="app-header flex shrink-0 items-center justify-between gap-3 px-4">
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
                <SettingsIcon className="h-4 w-4" />
              </span>
              <div>
                <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">
                  {tr("Configurações")}
                </h2>
                {dirty && <p role="status" className="text-xs text-ink-soft">{tr("Alterações não salvas")}</p>}
              </div>
            </div>
            <button
              onClick={requestClose}
              className="flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-faint transition-colors hover:bg-subtle hover:text-ink touch-tap"
              aria-label={tr("Fechar configurações")}
              data-settings-close
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          {/* Tab switcher: Principais vs Avançado vs Backup */}
          <div className="liquid-settings-tabs grid shrink-0 grid-cols-3 gap-1">
            <button
              type="button"
              onClick={() => setActiveTab("principais")}
              aria-pressed={activeTab === "principais"}
              className={cn(
                "liquid-control min-h-11 min-w-0 px-1.5 py-2.5 text-center text-xs font-semibold sm:text-sm",
                activeTab === "principais"
                  ? "text-accent-ink"
                  : "text-ink-soft hover:bg-subtle hover:text-ink",
              )}
            >
              {tr("Geral")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("avancado")}
              aria-pressed={activeTab === "avancado"}
              className={cn(
                "liquid-control min-h-11 min-w-0 px-1.5 py-2.5 text-center text-xs font-semibold sm:text-sm",
                activeTab === "avancado"
                  ? "text-accent-ink"
                  : "text-ink-soft hover:bg-subtle hover:text-ink",
              )}
            >
              {tr("Avançado")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("backup")}
              aria-pressed={activeTab === "backup"}
              className={cn(
                "liquid-control min-h-11 min-w-0 px-1.5 py-2.5 text-center text-xs font-semibold sm:text-sm",
                activeTab === "backup"
                  ? "text-accent-ink"
                  : "text-ink-soft hover:bg-subtle hover:text-ink",
              )}
            >
              {tr("Exportações & Backups")}
            </button>
          </div>

          {/* Body */}
          <div className="settings-content min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-6 sm:py-5">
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
              <div className="space-y-4">
                <section className="rounded-xl border border-line bg-surface p-3.5">
                  <InterfaceLanguageSelect />
                </section>
                {/* Botão Abrir assistente */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface p-3.5">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
                      <Sparkles className="h-4 w-4" />
                    </span>
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-ink">{tr("Configuração Guiada")}</h4>
                      <p className="text-[11px] text-ink-soft">{tr("Revise as opções passo a passo.")}</p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="surface"
                    onClick={() => setOnboardingOpen(true)}
                    className="border border-accent/40 text-accent-ink font-semibold hover:bg-accent hover:text-white text-xs h-8 shadow-sm"
                  >
                    <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                    {tr("Abrir assistente")}
                  </Button>
                </div>

                {/* Testar configuração */}
                <section aria-labelledby="configuration-test-title" className="space-y-3 rounded-xl border border-line bg-surface p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-surface2 text-accent-ink">
                        <Wand2 className="h-4 w-4" />
                      </span>
                      <div>
                        <h4 id="configuration-test-title" className="text-xs sm:text-sm font-bold text-ink">{tr("Testar configuração")}</h4>
                        <p className="text-[11px] text-ink-soft">
                          {tr("Verifica áudio e conexão com os provedores usando os valores desta tela.")}
                        </p>
                      </div>
                    </div>
                    <Button size="sm" variant="surface" onClick={runTest} loading={testing} disabled={Boolean(settingsError) || update.isPending || reset.isPending} className="shrink-0">
                      {!testing && <PlayCircle className="mr-1.5 h-3.5 w-3.5" />}
                      {testing ? tr("Testando…") : tr("Testar")}
                    </Button>
                  </div>
                  {testing && <div className="flex flex-wrap items-center justify-between gap-2">
                    <p role="status" className="text-xs text-ink-soft">{tr("Verificando configurações e aguardando o provedor…")}</p>
                    <Button size="sm" variant="ghost" onClick={cancelTest}>{tr("Cancelar teste")}</Button>
                  </div>}

                  {testResult && (
                    <div>
                    <p role="status" className="mb-2 text-xs font-semibold text-ink">{testResult.ok ? tr("Teste concluído.") : tr("Teste concluído: confira os itens abaixo.")}</p>
                    <ul className="space-y-1.5" aria-label={tr("Resultados do teste de configurações")}>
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
                  onChange={setValue}
                />
                {data && <DefaultEngineSettings values={values} settings={data} onChange={setValue}
                  disabled={Boolean(settingsError) || update.isPending} />}
                <NotionConfigCard
                  values={values}
                  onChange={setValue}
                  settings={data}
                />
                <SecurityConfigCard
                  values={values}
                  onChange={setValue}
                  settings={data}
                  onLocked={onClose}
                />
                <TranscriptionNotifications />
                <AdPrivacyOptions />
                <div className="flex flex-wrap gap-x-5 text-sm text-accent-ink">
                  <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="./privacy.html">
                    {tr("Política de privacidade")}
                  </a>
                  <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="mailto:marcosvinicius.lucena27@gmail.com">
                    {tr("Suporte por e-mail")}
                  </a>
                </div>
              </div>
            )}

            {!isLoading && activeTab === "avancado" && (
              <div className="space-y-4">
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
              {settingsError && <Button variant="ghost" size="sm" onClick={() => void reloadSettings()}>{tr("Tentar novamente")}</Button>}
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
          <footer className="app-modal-footer flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-b-[inherit] border-t border-line bg-surface px-3 pt-2 sm:px-6">
            <Button
              variant="ghost"
              size="sm"
              onClick={onReset}
              aria-label={tr("Restaurar Padrões")}
              disabled={isLoading || update.isPending || reset.isPending}
              className="text-ink-faint hover:text-ink"
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              <span className="sm:hidden" aria-hidden="true">{tr("Restaurar")}</span>
              <span className="hidden sm:inline" aria-hidden="true">{tr("Restaurar padrões")}</span>
            </Button>

            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <Button onClick={onSave} aria-label={tr("Salvar Configurações")} loading={update.isPending} disabled={isLoading || Boolean(settingsError) || reset.isPending || !dirty}>
                <span className="sm:hidden" aria-hidden="true">{tr("Salvar")}</span>
                <span className="hidden sm:inline" aria-hidden="true">{tr("Salvar configurações")}</span>
              </Button>
            </div>
            <p className="basis-full text-center font-mono text-xs text-ink-soft">
              {tr("Versão")} {APP_VERSION}
            </p>
          </footer>
        </section>
      </div>

      {/* Modal de Onboarding / Revisão */}
      {onboardingOpen && <OnboardingModal
        open
        onClose={() => setOnboardingOpen(false)}
        isReview={true}
      />}
      </>
    </FieldHelpProvider>
  );
}
