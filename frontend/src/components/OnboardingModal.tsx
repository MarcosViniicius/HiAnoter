import { CloudTranscriptionSettings } from "./CloudTranscriptionSettings";
import { TRANSCRIPTION_PROVIDERS, transcriptionChoice } from "@/lib/transcription";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Briefcase,
  Check,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe2,
  KeyRound,
  Lock,
  Mic,
  RefreshCw,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { Select } from "./ui/select";
import { Button } from "./ui/button";
import { useSettings, useUpdateSettings, buildPatch } from "@/hooks/useSettings";
import { useHealth } from "@/hooks/queries";
import { LLMConfigCard } from "./LLMConfigCard";
import { languageOptions } from "@/lib/languages";
import { cn } from "@/lib/utils";
import { api, setAuthToken } from "@/lib/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { FieldHelpProvider } from "@/hooks/useFieldHelp";

// Presets por caso de uso: aplicam padrões sensatos sem exigir que o usuário
// entenda "beam size", "modo de velocidade", etc.
const USECASE_PRESETS: Array<{
  id: string;
  icon: typeof Sparkles;
  title: string;
  detail: string;
  apply: Record<string, string>;
}> = [
  {
    id: "aulas",
    icon: BookOpen,
    title: "Aulas & Estudos",
    detail: "Equilíbrio entre precisão e velocidade · resumo automático",
    apply: { whisper_mode: "balanced", auto_summarize: "true" },
  },
  {
    id: "reunioes",
    icon: Briefcase,
    title: "Reuniões & Trabalho",
    detail: "Mais rápido · resumo automático com tarefas",
    apply: { whisper_mode: "fast", auto_summarize: "true" },
  },
  {
    id: "entrevistas",
    icon: Mic,
    title: "Entrevistas & Podcasts",
    detail: "Máxima fidelidade na fala",
    apply: { whisper_mode: "quality", auto_summarize: "true" },
  },
];

const LOCAL_WHISPER_MODELS = [  { value: "large-v3", label: "large-v3 (Recomendado)", badge: "Máxima Fidelidade", description: "Padrão oficial do HiAnoter para máxima precisão na fala" },
  { value: "large-v3-turbo", label: "large-v3-turbo", badge: "Rápido & Fiel", description: "Versão otimizada e mais veloz do modelo large" },
  { value: "medium", label: "medium", badge: "Equilibrado", description: "Excelente para PCs com 6GB a 8GB de RAM" },
  { value: "small", label: "small", badge: "Leve", description: "Rápido em CPUs ou placas integradas" },
  { value: "base", label: "base", badge: "Ágil", description: "Baixo consumo de recursos" },
  { value: "tiny", label: "tiny", badge: "Ultraleve", description: "Ideal para testes instantâneos" },
];

export function OnboardingModal({
  open,
  onClose,
  isReview = false,
}: {
  open: boolean;
  onClose: () => void;
  isReview?: boolean;
}) {
  const { data: settingsData } = useSettings();
  const updateSettings = useUpdateSettings();
  const health = useHealth();
  const device = health.data?.device;
  const authStatusQuery = useQuery({
    queryKey: ["auth-status"],
    queryFn: api.authStatus,
    staleTime: 10_000,
  });

  const queryClient = useQueryClient();
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [values, setValues] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [revealNotionKey, setRevealNotionKey] = useState(false);
  const [revealAuthToken, setRevealAuthToken] = useState(false);
  const [authMode, setAuthMode] = useState<"off" | "on">("off");
  const [authPassword, setAuthPassword] = useState("");
  const [authPasswordConfirm, setAuthPasswordConfirm] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(open, panelRef, onClose);

  const handleImportSettingsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImporting(true);
    setImportError(null);
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      await api.validateSettingsBackup(json);
      await api.importSettingsBackup(json);
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      localStorage.setItem("hinoter_onboarding_completed", "true");
      setStep(5);
    } catch (err: any) {
      setImportError(err.message || "Arquivo JSON de configurações inválido.");
    } finally {
      setIsImporting(false);
    }
  };

  // Inicializa com configurações atuais do backend
  useEffect(() => {
    if (open && settingsData?.settings) {
      const init: Record<string, string> = {};
      for (const item of settingsData.settings) {
        init[item.key] = item.secret ? "" : String(item.value ?? "");
      }
      setValues((prev) => ({ ...init, ...prev }));
    }
  }, [open, settingsData]);

  // Estado inicial da autenticação (senha definida ou não)
  useEffect(() => {
    if (open && authStatusQuery.data) {
      setAuthMode(authStatusQuery.data.password_set ? "on" : "off");
    }
  }, [open, authStatusQuery.data]);

  if (!open) return null;

  const setValue = (key: string, val: string) => {
    setValues((p) => ({ ...p, [key]: val }));
    setTouched((p) => new Set(p).add(key));
  };

  const applyPreset = (preset: (typeof USECASE_PRESETS)[number]) => {
    setActivePreset(preset.id);
    for (const [k, v] of Object.entries(preset.apply)) setValue(k, v);
  };

  const isAuthConfigured = Boolean(authStatusQuery.data?.password_set);

  const chooseAuth = (mode: "off" | "on") => {
    setAuthMode(mode);
    setAuthError(null);
    if (mode === "off") {
      setAuthPassword("");
      setAuthPasswordConfirm("");
    }
  };

  const generateAuthPassword = () => {
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    const pwd = Array.from(buf, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 16);
    setAuthMode("on");
    setAuthPassword(pwd);
    setAuthPasswordConfirm(pwd);
    setRevealAuthToken(true);
  };

  // Valores atuais
  const currentProvider = values["llm_provider"] || "openrouter";
  const currentModel = values["llm_model"] || values["openrouter_model"] || "anthropic/claude-3.5-sonnet";

  const { provider: currentTransProvider, engineLabel } = transcriptionChoice(values);
  const currentWhisperModel = values["whisper_model"] || "large-v3";
  const currentLanguage = values["whisper_language"] || "";

  const currentNotionKey = values["notion_api_key"] || "";
  const currentNotionDb = values["notion_database_id"] || "";

  const isNotionConfigured = Boolean(
    settingsData?.keys_status?.["notion_api_key"]?.configured ||
    currentNotionKey
  );

  const handleFinish = async () => {
    setAuthError(null);
    if (authMode === "on" && (authPassword || authPasswordConfirm)) {
      if (authPassword.length < 8) {
        setAuthError("A senha deve ter pelo menos 8 caracteres.");
        return;
      }
      if (authPassword !== authPasswordConfirm) {
        setAuthError("As senhas não coincidem.");
        return;
      }
    }
    setIsSaving(true);
    try {
      const items = settingsData?.settings ?? [];
      const patch = buildPatch(items, values, touched);
      if (Object.keys(patch).length > 0) {
        await updateSettings.mutateAsync(patch);
      }
      // Senha de acesso (banco) — independente do token de API
      if (authMode === "on" && authPassword) {
        await api.setPassword(authPassword);
        const { token } = await api.login(authPassword);
        setAuthToken(token);
      } else if (authMode === "off" && isAuthConfigured) {
        await api.clearPassword();
        setAuthToken("");
      }
      await queryClient.invalidateQueries({ queryKey: ["auth-status"] });
      localStorage.setItem("hinoter_onboarding_completed", "true");
      setStep(5);
    } catch (err: any) {
      setAuthError(err?.message || "Não foi possível salvar a autenticação.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleCompleteAndClose = () => {
    localStorage.setItem("hinoter_onboarding_completed", "true");
    onClose();
  };

  const languageSelectOptions = [
    { value: "", label: "Detecção Automática (Auto-detect)" },
    ...languageOptions.map((opt) => ({
      value: opt.value,
      label: opt.label,
    })),
  ];

  return createPortal(
    <FieldHelpProvider items={settingsData?.settings ?? []}>
    <div
      role="dialog"
      aria-modal="true"
      ref={panelRef}
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-md p-3 sm:p-4 animate-fade-in"
    >
      <div className="relative w-full max-w-xl max-h-[94vh] flex flex-col overflow-hidden rounded-3xl border border-line bg-paper shadow-2xl animate-scale-in">
        {/* Header com Stepper */}
        <div className="border-b border-line bg-surface px-5 py-4 shrink-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-accent text-white shadow-soft">
                <Sparkles className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-base sm:text-lg font-serif font-bold text-ink flex items-center gap-2">
                  <span>{isReview ? "Revisão de Configurações" : "Configuração Inicial"}</span>
                  <span className="rounded-md bg-accent/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-accent">
                    {step === 5 ? "Concluído" : `Passo ${step} de 4`}
                  </span>
                </h2>
                <p className="text-xs text-ink-soft">
                  {step === 1 && "Configure o provedor de inteligência artificial para resumos e chat."}
                  {step === 2 && "Defina o motor padrão de reconhecimento de voz e transcrição."}
                  {step === 3 && "Integre com seu workspace do Notion para exportações com 1 clique."}
                  {step === 4 && "Proteja o acesso ao HiAnoter com uma senha (recomendado ao usar na rede)."}
                  {step === 5 && "Tudo pronto! Suas configurações foram salvas com sucesso."}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCompleteAndClose}
              className="rounded-xl p-1.5 text-ink-faint hover:bg-subtle hover:text-ink transition-colors touch-tap"
              title="Fechar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Stepper visual */}
          {step !== 5 && (
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className={cn(
                  "flex items-center gap-2 rounded-xl border p-2 text-left transition-all",
                  step === 1
                    ? "border-accent bg-accent/10 shadow-soft"
                    : "border-line bg-surface2/50 opacity-70 hover:opacity-100",
                )}
              >
                <div
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
                    step > 1 ? "bg-success text-white" : step === 1 ? "bg-accent text-white" : "bg-ink/10 text-ink-soft",
                  )}
                >
                  {step > 1 ? <Check className="h-3 w-3" /> : "1"}
                </div>
                <div className="truncate text-xs font-semibold text-ink">1. IA & Texto</div>
              </button>

              <button
                type="button"
                onClick={() => setStep(2)}
                className={cn(
                  "flex items-center gap-2 rounded-xl border p-2 text-left transition-all",
                  step === 2
                    ? "border-accent bg-accent/10 shadow-soft"
                    : "border-line bg-surface2/50 opacity-70 hover:opacity-100",
                )}
              >
                <div
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
                    step > 2 ? "bg-success text-white" : step === 2 ? "bg-accent text-white" : "bg-ink/10 text-ink-soft",
                  )}
                >
                  {step > 2 ? <Check className="h-3 w-3" /> : "2"}
                </div>
                <div className="truncate text-xs font-semibold text-ink">2. Transcrição</div>
              </button>

              <button
                type="button"
                onClick={() => setStep(3)}
                className={cn(
                  "flex items-center gap-2 rounded-xl border p-2 text-left transition-all",
                  step === 3
                    ? "border-accent bg-accent/10 shadow-soft"
                    : "border-line bg-surface2/50 opacity-70 hover:opacity-100",
                )}
              >
                <div
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
                    step > 3 ? "bg-success text-white" : step === 3 ? "bg-accent text-white" : "bg-ink/10 text-ink-soft",
                  )}
                >
                  {step > 3 ? <Check className="h-3 w-3" /> : "3"}
                </div>
                <div className="truncate text-xs font-semibold text-ink">3. Notion</div>
              </button>

              <button
                type="button"
                onClick={() => setStep(4)}
                className={cn(
                  "flex items-center gap-2 rounded-xl border p-2 text-left transition-all",
                  step === 4
                    ? "border-accent bg-accent/10 shadow-soft"
                    : "border-line bg-surface2/50 opacity-70 hover:opacity-100",
                )}
              >
                <div
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
                    step > 4 ? "bg-success text-white" : step === 4 ? "bg-accent text-white" : "bg-ink/10 text-ink-soft",
                  )}
                >
                  {step > 4 ? <Check className="h-3 w-3" /> : "4"}
                </div>
                <div className="truncate text-xs font-semibold text-ink">4. Segurança</div>
              </button>
            </div>
          )}
        </div>

        {/* Conteúdo dos Passos */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {/* PASSO 1: IA & Texto */}
          {step === 1 && (
            <div className="space-y-4 animate-fade-in">
              {/* Presets por caso de uso */}
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-ink-soft">
                  O que você mais vai fazer?
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {USECASE_PRESETS.map((preset) => {
                    const Icon = preset.icon;
                    const active = activePreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset)}
                        className={cn(
                          "flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition-all touch-tap",
                          active
                            ? "border-accent bg-accent-soft/50 ring-1 ring-accent shadow-sm"
                            : "border-line bg-surface2/50 hover:bg-surface2 hover:text-ink",
                        )}
                      >
                        <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-ink">
                          <Icon className="h-3.5 w-3.5 text-accent" />
                          {preset.title}
                        </span>
                        <span className="text-[10.5px] leading-snug text-ink-faint">{preset.detail}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10.5px] text-ink-faint">
                  Aplica padrões recomendados de velocidade e resumo automático. Dá para ajustar depois.
                </p>
              </div>

              {/* Import Shortcut Card */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-2xl border border-line bg-surface2/60 p-3.5 shadow-sm">
                <div>
                  <div className="text-xs font-bold text-ink">Já possui configurações exportadas?</div>
                  <div className="text-[11px] text-ink-soft">Importe seu arquivo JSON para configurar tudo com 1 clique.</div>
                </div>
                <div>
                  <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-accent hover:bg-subtle transition-all shadow-sm">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{isImporting ? "Importando..." : "Importar JSON"}</span>
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleImportSettingsFile}
                      disabled={isImporting}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {importError && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-400">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>{importError}</span>
                </div>
              )}

              <LLMConfigCard
                values={values}
                onChange={setValue}
                settings={settingsData}
              />
            </div>
          )}

          {/* PASSO 2: Transcrição */}
          {step === 2 && (
            <div className="space-y-4 animate-fade-in">
              <label className="text-xs font-bold uppercase tracking-wider text-ink-soft block">
                Escolha o Motor Padrão de Transcrição:
              </label>

              <Select value={currentTransProvider} onChange={value => setValue("transcription_provider", value)} options={[...TRANSCRIPTION_PROVIDERS]} />
              {currentTransProvider !== "local" && <CloudTranscriptionSettings values={values} onChange={setValue} settings={settingsData} />}

              {/* Hardware detectado se for Local */}
              {currentTransProvider === "local" && device && (
                <div className="flex items-center justify-between rounded-xl bg-surface2 border border-line px-3.5 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Zap className="h-3.5 w-3.5 text-accent" />
                    <span className="font-medium text-ink">
                      Aceleração detectada: {device.gpu_name ?? device.device}
                    </span>
                  </div>
                  <span className="text-[10.5px] font-semibold text-success-fg">● Pronto</span>
                </div>
              )}

              {/* Modelo Whisper Local */}
              {currentTransProvider === "local" && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold uppercase tracking-wider text-ink-soft">
                      Tamanho do Modelo Whisper Local:
                    </label>
                    <span className="text-[10.5px] text-accent font-semibold">Padrão: large-v3</span>
                  </div>
                  <Select
                    value={currentWhisperModel}
                    onChange={(val) => setValue("whisper_model", val)}
                    options={LOCAL_WHISPER_MODELS}
                  />
                </div>
              )}

              {/* Idioma Principal */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-ink-soft flex items-center gap-1.5">
                  <Globe2 className="h-3.5 w-3.5 text-accent" />
                  <span>Idioma Principal da Fala:</span>
                </label>
                <Select
                  value={currentLanguage}
                  onChange={(val) => setValue("whisper_language", val)}
                  options={languageSelectOptions}
                  searchable={true}
                  searchPlaceholder="Buscar idioma..."
                />
              </div>
            </div>
          )}

          {/* PASSO 3: Notion */}
          {step === 3 && (
            <div className="space-y-4 animate-fade-in">
              <div className="rounded-2xl border border-line bg-surface p-4 space-y-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
                    <FileText className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-ink">Exportação Direta para o Notion</h3>
                    <p className="text-xs text-ink-soft">
                      Opcional. Permite exportar resumos e tarefas direto para seu workspace.
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold uppercase tracking-wider text-ink-soft flex items-center gap-1">
                      <Lock className="h-3.5 w-3.5 text-accent" />
                      <span>Token Secreto de Integração:</span>
                    </label>
                    <a
                      href="https://www.notion.so/my-integrations"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                    >
                      <span>Criar integração no Notion</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>

                  {isNotionConfigured && (
                    <div className="flex items-center gap-1.5 rounded-xl bg-success-bg border border-success-line px-3 py-1.5 text-xs text-success-fg font-medium">
                      <ShieldCheck className="h-4 w-4 text-success shrink-0" />
                      <span>Token salvo no banco</span>
                    </div>
                  )}

                  <div className="relative">
                    <input
                      type={revealNotionKey ? "text" : "password"}
                      value={currentNotionKey}
                      onChange={(e) => setValue("notion_api_key", e.target.value)}
                      placeholder={isNotionConfigured ? "•••••••• (Token salvo)" : "secret_..."}
                      className="w-full rounded-xl border border-line bg-surface2 px-3.5 pr-10 py-2.5 text-xs font-mono text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                    />
                    <button
                      type="button"
                      onClick={() => setRevealNotionKey((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-ink-faint hover:text-ink transition-colors"
                    >
                      {revealNotionKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-ink-soft">
                    ID da Database (Banco de Dados do Notion):
                  </label>
                  <input
                    type="text"
                    value={currentNotionDb}
                    onChange={(e) => setValue("notion_database_id", e.target.value)}
                    placeholder="Ex: 32 caracteres da URL da sua tabela do Notion"
                    className="w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs font-mono text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                  />
                </div>
              </div>
            </div>
          )}

          {/* PASSO 4: Segurança (senha de acesso) */}
          {step === 4 && (
            <div className="space-y-4 animate-fade-in">
              <div className="rounded-2xl border border-line bg-surface p-4 space-y-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-soft">
                    <KeyRound className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-ink">Senha de acesso</h3>
                    <p className="text-xs text-ink-soft">
                      Opcional. Recomendado se você acessa o HiAnoter pela rede local (celular, outro PC).
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => chooseAuth("off")}
                    className={cn(
                      "flex flex-col items-start gap-1.5 rounded-2xl border p-4 text-left transition-all",
                      authMode === "off"
                        ? "border-accent bg-accent-soft/40 shadow-soft"
                        : "border-line bg-surface hover:border-accent/40",
                    )}
                  >
                    <div className="flex items-center gap-2 font-bold text-sm text-ink">
                      <Globe2 className="h-4 w-4 text-accent" />
                      <span>Sem proteção</span>
                    </div>
                    <p className="text-xs text-ink-soft leading-relaxed">
                      Acesso livre em <span className="font-mono">localhost</span>. Ideal para uso pessoal no próprio PC.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => chooseAuth("on")}
                    className={cn(
                      "flex flex-col items-start gap-1.5 rounded-2xl border p-4 text-left transition-all",
                      authMode === "on"
                        ? "border-accent bg-accent-soft/40 shadow-soft"
                        : "border-line bg-surface hover:border-accent/40",
                    )}
                  >
                    <div className="flex items-center gap-2 font-bold text-sm text-ink">
                      <ShieldCheck className="h-4 w-4 text-accent" />
                      <span>Proteger com senha</span>
                    </div>
                    <p className="text-xs text-ink-soft leading-relaxed">
                      Pede a senha ao abrir o app. Guardada como hash no banco (nunca em texto puro).
                    </p>
                  </button>
                </div>

                {authMode === "on" && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold uppercase tracking-wider text-ink-soft flex items-center gap-1">
                        <Lock className="h-3.5 w-3.5 text-accent" />
                        <span>Senha de acesso:</span>
                      </label>
                      <button
                        type="button"
                        onClick={generateAuthPassword}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Gerar senha forte</span>
                      </button>
                    </div>

                    {isAuthConfigured && !authPassword && (
                      <div className="flex items-center gap-1.5 rounded-xl bg-success-bg border border-success-line px-3 py-1.5 text-xs text-success-fg font-medium">
                        <ShieldCheck className="h-4 w-4 text-success shrink-0" />
                        <span>Senha já configurada — deixe em branco para mantê-la.</span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="relative">
                        <input
                          type={revealAuthToken ? "text" : "password"}
                          value={authPassword}
                          onChange={(e) => setAuthPassword(e.target.value)}
                          placeholder={isAuthConfigured ? "Nova senha (opcional)" : "Senha (mín. 8)"}
                          autoComplete="new-password"
                          className="w-full rounded-xl border border-line bg-surface2 px-3.5 pr-10 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                        />
                        <button
                          type="button"
                          onClick={() => setRevealAuthToken((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-ink-faint hover:text-ink transition-colors"
                          aria-label={revealAuthToken ? "Ocultar senha" : "Mostrar senha"}
                        >
                          {revealAuthToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                      <input
                        type={revealAuthToken ? "text" : "password"}
                        value={authPasswordConfirm}
                        onChange={(e) => setAuthPasswordConfirm(e.target.value)}
                        placeholder="Confirmar senha"
                        autoComplete="new-password"
                        className="w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                      />
                    </div>

                    {authError && <p className="text-[11px] text-danger-fg">{authError}</p>}

                    <p className="text-[10px] text-ink-faint">
                      Guarde a senha: ela será pedida em qualquer dispositivo. Depois você pode alterá-la
                      em <span className="font-mono">Configurações → Segurança</span>.
                    </p>
                  </div>
                )}

                {authMode === "off" && isAuthConfigured && (
                  <div className="flex items-center gap-1.5 rounded-xl border border-warn-line bg-warn-bg px-3 py-1.5 text-xs text-warn-fg font-medium">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>Ao concluir, a senha atual será removida e o acesso ficará livre.</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* PASSO 5: Concluído */}
          {step === 5 && (
            <div className="py-6 text-center space-y-4 animate-scale-in">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-success text-white shadow-lg">
                <CheckCircle2 className="h-9 w-9" />
              </div>
              <div className="space-y-1">
                <h3 className="font-serif text-xl font-bold text-ink">
                  Configurações Salvas com Sucesso!
                </h3>
                <p className="text-xs sm:text-sm text-ink-soft max-w-md mx-auto">
                  Sua aplicação está pronta para uso. Todos os fluxos de gravação e importação utilizarão suas preferências automaticamente.
                </p>
              </div>

              <div className="rounded-2xl border border-line bg-surface p-4 text-left text-xs space-y-2 max-w-md mx-auto">
                <div className="flex items-center justify-between">
                  <span className="text-ink-soft">Provedor IA:</span>
                  <span className="font-semibold text-ink uppercase">{currentProvider} ({currentModel})</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-soft">Motor de Transcrição:</span>
                  <span className="font-semibold text-ink">
                    {engineLabel}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-soft">Idioma Padrão:</span>
                  <span className="font-semibold text-ink">
                    {currentLanguage ? languageOptions.find((l) => l.value === currentLanguage)?.label : "Auto-detect"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-soft">Acesso:</span>
                  <span className="font-semibold text-ink">
                    {authMode === "on" ? "Protegido por senha" : "Livre (sem senha)"}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer com Botões de Navegação e Pular */}
        <div className="flex items-center justify-between border-t border-line bg-surface px-5 py-3.5 shrink-0">
          {step === 5 ? (
            <Button onClick={handleCompleteAndClose} className="w-full">
              <Rocket className="mr-2 h-4 w-4" />
              Começar a Usar o HiAnoter
            </Button>
          ) : (
            <>
              <div>
                {step > 1 ? (
                  <Button
                    variant="surface"
                    size="sm"
                    onClick={() => setStep((s) => (s - 1) as any)}
                    disabled={isSaving}
                  >
                    <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
                    Voltar
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleCompleteAndClose}
                    className="text-ink-faint hover:text-ink"
                  >
                    Pular Tudo
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {step < 4 ? (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setStep((s) => (s + 1) as any)}
                      className="text-ink-soft hover:text-ink"
                    >
                      Pular etapa
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => setStep((s) => (s + 1) as any)}
                    >
                      <span>Avançar</span>
                      <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleFinish}
                      disabled={isSaving}
                      className="text-ink-soft hover:text-ink"
                    >
                      Pular etapa
                    </Button>
                    <Button
                      size="sm"
                      onClick={handleFinish}
                      loading={isSaving}
                    >
                      <Check className="mr-1.5 h-3.5 w-3.5" />
                      <span>Concluir Configuração</span>
                    </Button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
    </FieldHelpProvider>,
    document.body,
  );
}
