import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, Archive, CheckCircle2, HardDrive, PlayCircle, RotateCcw, Settings2, Sparkles, Wand2 } from "lucide-react";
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

export function SettingsPage({
  onExit,
  onDirtyChange,
  initialFocusSection = null,
}: {
  onExit: () => void;
  onDirtyChange: (dirty: boolean) => void;
  initialFocusSection?: "engines" | "notion" | null;
}) {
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
  const pageRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pendingFocusSection = useRef(initialFocusSection);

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

  useEffect(() => () => { testRequestRef.current?.abort(); testRequestRef.current = null; }, []);

  useEffect(() => {
    pendingFocusSection.current = initialFocusSection;
    if (initialFocusSection) {
      setActiveTab("principais");
      return;
    }
    const frame = requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [initialFocusSection]);

  useEffect(() => {
    if (isLoading || !pendingFocusSection.current || activeTab !== "principais") return;
    const targetId = initialFocusSection === "notion" ? "settings-notion-section" : "settings-engines-section";
    const frame = requestAnimationFrame(() => {
      const section = pageRef.current?.querySelector<HTMLElement>(`#${targetId}`);
      if (!section) return;
      pendingFocusSection.current = null;
      section.scrollIntoView({ block: "start" });
      const focusable = section.querySelector<HTMLElement>(
        "button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex='0']",
      );
      focusable?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [isLoading, initialFocusSection, activeTab]);

  const dirty = touched.size > 0;

  useLayoutEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);

  const items = data?.settings ?? [];

  useEffect(() => {
    if (items.length > 0) {
      setValues((current) => Object.fromEntries(items.map((item) => [
        item.key,
        touched.has(item.key) ? current[item.key] : item.secret ? "" : String(item.value ?? ""),
      ])));
    }
  }, [items, touched]);

  const selectTab = (tab: typeof activeTab) => {
    setActiveTab(tab);
    contentRef.current?.scrollIntoView({ block: "start" });
  };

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
      <section
        ref={pageRef}
        aria-labelledby="settings-title"
        className="settings-page liquid-container liquid-page space-y-5 sm:space-y-6"
      >
        <header>
          <h1 id="settings-title" ref={headingRef} tabIndex={-1} className="liquid-page-title rounded-sm font-serif font-semibold tracking-tight text-ink">
            {tr("Configurações")}
          </h1>
        </header>

        <nav aria-label={tr("Seções das configurações")} className="liquid-settings-tabs sticky top-0 z-20 flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => selectTab("principais")}
            aria-pressed={activeTab === "principais"}
            className={cn(
              "liquid-control inline-flex min-h-11 max-w-full items-center gap-2 px-3 py-2 text-start text-sm font-semibold",
              activeTab === "principais"
                ? "text-accent-ink"
                : "text-ink-soft hover:bg-subtle hover:text-ink",
            )}
          >
            <Settings2 className="size-4 shrink-0" aria-hidden="true" />
            {tr("Geral")}
          </button>
          <button
            type="button"
            onClick={() => selectTab("avancado")}
            aria-pressed={activeTab === "avancado"}
            className={cn(
              "liquid-control inline-flex min-h-11 max-w-full items-center gap-2 px-3 py-2 text-start text-sm font-semibold",
              activeTab === "avancado"
                ? "text-accent-ink"
                : "text-ink-soft hover:bg-subtle hover:text-ink",
            )}
          >
            <HardDrive className="size-4 shrink-0" aria-hidden="true" />
            {tr("Avançado")}
          </button>
          <button
            type="button"
            onClick={() => selectTab("backup")}
            aria-pressed={activeTab === "backup"}
            className={cn(
              "liquid-control inline-flex min-h-11 max-w-full items-center gap-2 px-3 py-2 text-start text-sm font-semibold",
              activeTab === "backup"
                ? "text-accent-ink"
                : "text-ink-soft hover:bg-subtle hover:text-ink",
            )}
          >
            <Archive className="size-4 shrink-0" aria-hidden="true" />
            {tr("Exportações & Backups")}
          </button>
        </nav>

        <div ref={contentRef} className="settings-content isolate">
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
            <div className="settings-columns">
              <div className="settings-stack">
                {data && (
                  <div id="settings-engines-section" className="scroll-mt-3 space-y-2">
                    <DefaultEngineSettings
                      values={values}
                      settings={data}
                      onChange={setValue}
                      disabled={Boolean(settingsError) || update.isPending}
                    />
                  </div>
                )}

                {/* Testar configuração */}
                <section aria-labelledby="configuration-test-title" className="liquid-surface space-y-4 rounded-3xl border border-line bg-surface p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="liquid-icon flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
                        <Wand2 className="size-5" aria-hidden="true" />
                      </span>
                      <div>
                        <h3 id="configuration-test-title" className="font-semibold text-ink">{tr("Testar configuração")}</h3>
                        <p className="text-sm leading-relaxed text-ink-soft">
                          {tr("Verifica áudio e conexão com os provedores usando os valores desta tela.")}
                        </p>
                      </div>
                    </div>
                    <Button size="sm" variant="surface" onClick={runTest} loading={testing} disabled={Boolean(settingsError) || update.isPending || reset.isPending} className="min-h-11 shrink-0">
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
              </div>

              <div className="settings-stack">
                {/* Botão Abrir assistente */}
                <div className="liquid-surface flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-line bg-surface p-4 sm:p-5">
                  <div className="flex items-center gap-2.5">
                    <span className="liquid-icon flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
                      <Sparkles className="size-5" aria-hidden="true" />
                    </span>
                    <div>
                      <h3 className="font-semibold text-ink">{tr("Configuração Guiada")}</h3>
                      <p className="text-sm leading-relaxed text-ink-soft">{tr("Revise as opções passo a passo.")}</p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="surface"
                    onClick={() => setOnboardingOpen(true)}
                    className="min-h-11 border border-accent/40 font-semibold text-accent-ink hover:bg-accent hover:text-white"
                  >
                    <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                    {tr("Abrir assistente")}
                  </Button>
                </div>

                <AppearanceConfigCard
                  onChange={setValue}
                />
                <section className="rounded-3xl border border-line bg-surface p-4 sm:p-5">
                  <InterfaceLanguageSelect />
                </section>
                <div id="settings-notion-section" className="scroll-mt-3">
                  <NotionConfigCard
                    values={values}
                    onChange={setValue}
                    settings={data}
                  />
                </div>
                <SecurityConfigCard
                  values={values}
                  onChange={setValue}
                  settings={data}
                  onLocked={onExit}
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
            </div>
          )}

          {!isLoading && activeTab === "avancado" && (
            <div className="settings-columns">
              <AdvancedConfigCard
                values={values}
                onChange={setValue}
              />
              <div className="settings-stack">
                <NativeServerCard />
                <StorageCard values={values} onChange={setValue} />
              </div>
            </div>
          )}

          {!isLoading && activeTab === "backup" && (
            <div className="mx-auto max-w-3xl animate-fade-in">
              <BackupRestoreCard />
            </div>
          )}
        </div>

        <footer className="settings-actions liquid-surface sticky bottom-2 z-20 overflow-hidden rounded-3xl border border-line bg-surface">
          {(settingsError || update.error || reset.error) && (
            <div role="alert" className="px-4 py-3 text-sm text-danger-fg">
              {(settingsError || update.error || reset.error)?.message}
              {settingsError && <Button variant="ghost" size="sm" onClick={() => void reloadSettings()}>{tr("Tentar novamente")}</Button>}
            </div>
          )}
          {notice && (
            <div role="status" className="border-b border-line bg-surface2 px-4 py-2.5 text-xs text-ink sm:px-5">
              {savedOk && (
                <span className="inline-flex items-center gap-1.5 font-medium text-success-fg">
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                  {notice}
                </span>
              )}
              {!savedOk && <span className="text-ink-soft">{notice}</span>}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-5">
            <Button
              variant="ghost"
              size="sm"
              onClick={onReset}
              aria-label={tr("Restaurar Padrões")}
              disabled={isLoading || update.isPending || reset.isPending}
              className="min-h-11 text-ink-soft hover:text-ink"
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              <span className="sm:hidden" aria-hidden="true">{tr("Restaurar")}</span>
              <span className="hidden sm:inline" aria-hidden="true">{tr("Restaurar padrões")}</span>
            </Button>

            <div className="flex min-w-0 items-center gap-2 sm:order-last sm:gap-3">
              <Button className="min-h-11" onClick={onSave} aria-label={tr("Salvar Configurações")} loading={update.isPending} disabled={isLoading || Boolean(settingsError) || reset.isPending || !dirty}>
                <span className="sm:hidden" aria-hidden="true">{tr("Salvar")}</span>
                <span className="hidden sm:inline" aria-hidden="true">{tr("Salvar configurações")}</span>
              </Button>
            </div>
            <div className="flex basis-full flex-wrap justify-center gap-x-3 gap-y-1 text-center text-xs text-ink-soft sm:basis-auto">
              {dirty && <p role="status">{tr("Alterações não salvas")}</p>}
              <p className="font-mono">{tr("Versão")} {APP_VERSION}</p>
            </div>
          </div>
        </footer>
      </section>

      {onboardingOpen && <OnboardingModal
        open
        onClose={() => setOnboardingOpen(false)}
        isReview={true}
      />}
    </FieldHelpProvider>
  );
}
