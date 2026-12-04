import { tr, useUiLanguage } from "@/lib/ui-language";
import { useEffect, useId, useState, useMemo, useCallback, useRef } from "react";
import {
  AlertCircle,
  Bot,
  ChevronDown,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Select } from "./ui/select";
import { FieldHelp } from "./ui/field-help";
import { api } from "@/lib/api";
import { hasSavedKey, TEXT_ENGINES, type PersonalAiProvider } from "@/lib/engine-choices";
import { cn } from "@/lib/utils";
import type { ModelInfo, SettingsResponse } from "@/types";

const BASE_PROVIDER_OPTIONS = [
  {
    value: "openrouter",
    label: "OpenRouter (Multi-Modelos)",
    defaultBadge: "Recomendado",
    description: "Claude 3.5, Llama 3, DeepSeek, GPT-4o e centenas de modelos em uma única chave.",
  },
  {
    value: "openai",
    label: "OpenAI Oficial",
    defaultBadge: "Oficial",
    description: "Modelos GPT-4o, GPT-4o-mini, o3-mini e o1 direto da OpenAI.",
  },
  {
    value: "gemini",
    label: "Google Gemini",
    defaultBadge: "Alta Velocidade",
    description: "Gemini 2.0 Flash e Gemini 1.5 Pro com até 2M tokens de contexto.",
  },
  {
    value: "freellmapi",
    label: "FreeLLMAPI (Roteamento Gratuito)",
    defaultBadge: "Auto / Fallback",
    description: "Proxy OpenAI-compatível com roteamento inteligente (auto, auto:smart, auto:fast, fusion) em modelos gratuitos.",
  },
  {
    value: "custom",
    label: "Endpoint Personalizado / Local",
    defaultBadge: "Ollama / LM Studio",
    description: "Conecte a instâncias locais do Ollama, LM Studio, Groq, DeepSeek ou vLLM.",
  },
];

const PRESET_MODELS: Record<string, { value: string; label: string; badge?: string; description?: string }[]> = {
  openrouter: [
    { value: "anthropic/claude-3.5-sonnet", label: "Claude 3.5 Sonnet", badge: "Melhor Síntese", description: "Qualidade textual e clareza excepcionais" },
    { value: "google/gemini-2.0-flash-001", label: "Gemini 2.0 Flash", badge: "Ultrarrápido", description: "Velocidade e economia extremas" },
    { value: "deepseek/deepseek-chat", label: "DeepSeek V3", badge: "Econômico", description: "Alta capacidade de raciocínio a baixo custo" },
    { value: "meta-llama/llama-3.3-70b-instruct", label: "Llama 3.3 70B", badge: "Open-Source", description: "Excelente para resumos e instruções complexas" },
    { value: "openai/gpt-4o-mini", label: "GPT-4o Mini", badge: "Ágil", description: "Equilíbrio padrão da OpenAI" },
    { value: "openai/gpt-4o", label: "GPT-4o", badge: "Avançado", description: "Alta fidelidade analítica" },
  ],
  openai: [
    { value: "gpt-4o-mini", label: "gpt-4o-mini", badge: "Recomendado", description: "Rápido, econômico e de alta precisão" },
    { value: "gpt-4o", label: "gpt-4o", badge: "Mais Capaz", description: "Modelo flagship para raciocínio complexo" },
    { value: "o3-mini", label: "o3-mini", badge: "Raciocínio", description: "Otimizado para lógica, matemática e codificação" },
    { value: "o1-mini", label: "o1-mini", badge: "Raciocínio Rápido", description: "Resolução estruturada de problemas" },
    { value: "gpt-4-turbo", label: "gpt-4-turbo", badge: "Precisão", description: "Alta fidelidade para textos longos" },
  ],
  gemini: [
    { value: "gemini-2.0-flash", label: "gemini-2.0-flash", badge: "Recomendado", description: "Nova geração do Gemini, latência mínima" },
    { value: "gemini-1.5-pro", label: "gemini-1.5-pro", badge: "Contexto 2M", description: "Lida com livros e documentos inteiros" },
    { value: "gemini-1.5-flash", label: "gemini-1.5-flash", badge: "Econômico", description: "Ideal para resumos frequentes" },
    { value: "gemini-2.0-pro-exp-02-05", label: "gemini-2.0-pro-exp", badge: "Experimental", description: "Máxima capacidade analítica do Google" },
  ],
  freellmapi: [
    { value: "auto", label: "auto", badge: "Recomendado", description: "Cadeia de fallback automática do FreeLLMAPI" },
    { value: "auto:smart", label: "auto:smart", badge: "Inteligência", description: "Prioriza os modelos gratuitos mais capazes" },
    { value: "auto:fast", label: "auto:fast", badge: "Velocidade", description: "Prioriza menor latência e resposta mais rápida" },
    { value: "auto:balanced", label: "auto:balanced", badge: "Equilibrado", description: "Equilíbrio entre confiabilidade, velocidade e qualidade" },
    { value: "auto:reliable", label: "auto:reliable", badge: "Estável", description: "Prioriza a maior taxa recente de sucesso" },
    { value: "fusion", label: "fusion", badge: "Multi-Modelo", description: "Combina múltiplos modelos em paralelo com síntese final" },
  ],
  custom: [
    { value: "llama3.2:latest", label: "llama3.2:latest", badge: "Local", description: "Modelo leve e veloz para Ollama" },
    { value: "deepseek-r1:latest", label: "deepseek-r1:latest", badge: "Raciocínio Local", description: "Capacidade de cadeia de pensamento" },
    { value: "qwen2.5:latest", label: "qwen2.5:latest", badge: "Multilíngue", description: "Forte desempenho em português" },
    { value: "mistral:latest", label: "mistral:latest", badge: "Geral", description: "Equilibrado para tarefas gerais" },
  ],
};

const DEFAULT_BASE_URLS: Record<string, string> = {
  openrouter: "https://openrouter.ai/api/v1",
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  freellmapi: "http://localhost:3001/v1",
  custom: "http://localhost:11434/v1",
};

const KEY_LINKS: Record<string, { label: string; url: string }> = {
  openrouter: { label: "Obter chave no OpenRouter", url: "https://openrouter.ai/keys" },
  openai: { label: "Obter chave na OpenAI", url: "https://platform.openai.com/api-keys" },
  gemini: { label: "Obter chave no Google AI Studio", url: "https://aistudio.google.com/app/apikey" },
  freellmapi: { label: "Documentação do FreeLLMAPI", url: "https://github.com/tashfeenahmed/freellmapi/blob/main/docs/en/api/01-rest-api.md" },
  custom: { label: "Documentação do Ollama / LM Studio", url: "https://ollama.ai" },
};

export function LLMConfigCard({
  values,
  onChange,
  settings,
  provider,
  onProviderChange,
}: {
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  settings?: SettingsResponse;
  provider: PersonalAiProvider;
  onProviderChange?: (provider: PersonalAiProvider) => void;
}) {
  useUiLanguage();
  const providerId = useId();
  const currentProvider = provider;
  const engine = TEXT_ENGINES[currentProvider];
  const legacy = values.llm_provider === currentProvider;
  const [revealKey, setRevealKey] = useState(false);
  const [showAdvancedUrl, setShowAdvancedUrl] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<ModelInfo[]>([]);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const [modelSource, setModelSource] = useState("");

  const keyStatus = settings?.keys_status?.[engine.key]?.configured
    ? settings.keys_status[engine.key]
    : legacy ? settings?.keys_status?.llm_api_key : undefined;
  const isFreellmapiEmbedded = currentProvider === "freellmapi" && (values.freellmapi_mode || "embedded") === "embedded";
  const currentApiKey = values[engine.key] || (legacy ? values.llm_api_key : "") || "";
  const isCurrentlyConfigured = Boolean(isFreellmapiEmbedded || currentApiKey || keyStatus?.configured || hasSavedKey(settings, engine.key));
  const legacyModel = legacy ? values.llm_model : "";
  const legacyUrl = legacy ? values.llm_base_url : "";
  const currentModel = (currentProvider === "openrouter"
    ? legacyModel || values[engine.model] : values[engine.model] || legacyModel) || engine.defaultModel;
  const currentBaseUrl = isFreellmapiEmbedded
    ? "embedded://freellmapi/v1"
    : ((currentProvider === "openrouter"
      ? legacyUrl || values[engine.endpoint] : values[engine.endpoint] || legacyUrl) || DEFAULT_BASE_URLS[currentProvider]);
  const [embeddedStatus, setEmbeddedStatus] = useState<{
    active: boolean;
    healthy_routes: number;
    total_routes: number;
    providers: string[];
  } | null>(null);

  useEffect(() => {
    if (!isFreellmapiEmbedded) {
      setEmbeddedStatus(null);
      return;
    }
    const controller = new AbortController();
    api.freellmapiStatus(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setEmbeddedStatus({
            active: res.active,
            healthy_routes: res.healthy_routes,
            total_routes: res.total_routes,
            providers: res.providers,
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setEmbeddedStatus(null);
      });
    return () => controller.abort();
  }, [isFreellmapiEmbedded, settings]);

  // Função para buscar modelos ao vivo da API do provedor
  const handleFetchLiveModels = useCallback(async (force = false) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setIsFetchingModels(true);
    setFetchError(null);
    try {
      const res = await api.models({
        provider: currentProvider,
        apiKey: isFreellmapiEmbedded ? "" : currentApiKey,
        baseUrl: currentBaseUrl,
        force,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setModelSource(res.source);
      if (res.error) {
        setFetchError(res.error);
      }
      setFetchedModels(res.models ?? []);
    } catch (err: any) {
      if (controller.signal.aborted) return;
      setFetchError(err?.message || "Falha ao sincronizar modelos com a API.");
    } finally {
      if (!controller.signal.aborted) setIsFetchingModels(false);
    }
  }, [currentProvider, currentApiKey, currentBaseUrl, isFreellmapiEmbedded]);

  // Auto-busca inicial de modelos quando o provedor ou chave existirem
  useEffect(() => {
    setFetchedModels([]);
    setFetchError(null);
    setModelSource("");
    const timer = window.setTimeout(() => void handleFetchLiveModels(false), 400);
    return () => { window.clearTimeout(timer); requestRef.current?.abort(); };
  }, [currentProvider, currentApiKey, isCurrentlyConfigured, handleFetchLiveModels]);

  const handleModelChange = (newModel: string) => {
    onChange(engine.model, newModel);
    if (legacy && currentProvider === "openrouter") onChange("llm_model", newModel);
  };

  const handleBaseUrlChange = (newUrl: string) => {
    onChange(engine.endpoint, newUrl);
    if (legacy && currentProvider === "openrouter") onChange("llm_base_url", newUrl);
  };

  // Combina modelos pré-definidos com modelos buscados via API
  const modelOptions = useMemo(() => {
    const presets = PRESET_MODELS[currentProvider] || [];
    const map = new Map<string, { value: string; label: string; badge?: string; description?: string }>();
    if (fetchedModels.length === 0 || currentProvider === "freellmapi") {
      presets.forEach((preset) => map.set(preset.value, preset));
    }
    for (const m of fetchedModels) {
      if (!map.has(m.id)) {
        map.set(m.id, {
          value: m.id,
          label: m.name || m.id,
          badge: m.context ? `${Math.round(m.context / 1000)}k ctx` : undefined,
          description: m.id,
        });
      }
    }
    if (currentModel && !map.has(currentModel)) {
      map.set(currentModel, { value: currentModel, label: currentModel, badge: tr("Atual"), description: presets.find((item) => item.value === currentModel)?.description });
    }
    return Array.from(map.values());
  }, [currentProvider, fetchedModels, currentModel]);

  const keyLink = KEY_LINKS[currentProvider];

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5 relative focus-within:z-30">
      {/* Header do Card */}
      <div className="flex items-center gap-2.5 pb-2 border-b border-line">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-soft text-accent-ink">
          <Bot className="h-4 w-4" />
        </div>
        <div>
          <h3 className="text-xs sm:text-sm font-bold text-ink flex items-center gap-1.5">
            {tr("Resumos e chat")}
          </h3>
          <p className="text-[11px] text-ink-soft">
            {tr("Escolha o provedor e o modelo usados para gerar conteúdo.")}
          </p>
        </div>
      </div>

      {onProviderChange && (
        <div className="space-y-1.5">
          <label htmlFor={providerId} className="text-xs font-semibold text-ink">{tr("Provedor")}</label>
          <Select id={providerId} value={currentProvider}
            onChange={(value) => onProviderChange(value as PersonalAiProvider)}
            options={BASE_PROVIDER_OPTIONS.map((option) => ({ ...option, label: tr(option.label) }))} />
        </div>
      )}

      {currentProvider === "freellmapi" && (
        <div className="space-y-2.5 animate-fade-in">
          <label className="text-xs font-bold uppercase tracking-wider text-ink-soft block">
            {tr("Modo de execução:")}
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onChange("freellmapi_mode", "embedded")}
              className={cn(
                "flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors",
                isFreellmapiEmbedded
                  ? "border-accent bg-accent-soft/60 text-ink"
                  : "border-line bg-surface2 text-ink-soft hover:text-ink",
              )}
            >
              <Cpu className="h-4 w-4 shrink-0 text-accent-ink" />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{tr("Embutido no dispositivo")}</div>
                <div className="text-[10.5px] text-ink-soft truncate">{tr("Grátis sem chave")}</div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onChange("freellmapi_mode", "external")}
              className={cn(
                "flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors",
                !isFreellmapiEmbedded
                  ? "border-accent bg-accent-soft/60 text-ink"
                  : "border-line bg-surface2 text-ink-soft hover:text-ink",
              )}
            >
              <Globe className="h-4 w-4 shrink-0 text-accent-ink" />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{tr("Servidor externo")}</div>
                <div className="text-[10.5px] text-ink-soft truncate">{tr("URL e chave próprias")}</div>
              </div>
            </button>
          </div>

          {isFreellmapiEmbedded && (
            <div className="rounded-xl border border-success-line bg-success-bg/50 px-3.5 py-2.5 space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-success-fg">
                <ShieldCheck className="h-4 w-4 text-success shrink-0" />
                <span>
                  {embeddedStatus?.active
                    ? tr("Roteador local ativo neste dispositivo · {0}/{1} rotas gratuitas prontas", {
                        0: embeddedStatus.healthy_routes,
                        1: embeddedStatus.total_routes,
                      })
                    : embeddedStatus
                    ? tr("Roteador local em espera · será ativado ao selecionar ou salvar ({0} rotas gratuitas)", {
                        0: embeddedStatus.total_routes,
                      })
                    : tr("Roteador local ativado sob demanda (sem chave de API)")}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-ink-soft">
                {tr("Só é ativado no Desktop e no Android quando você escolhe FreeLLMAPI para usar, com alternância automática entre provedores gratuitos sem chaves.")}
                {embeddedStatus?.providers?.length ? ` (${embeddedStatus.providers.join(", ")})` : ""}
              </p>
            </div>
          )}
        </div>
      )}

      {/* 2. Chave de API */}
      {!isFreellmapiEmbedded && <div className="space-y-1.5 animate-fade-in">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold uppercase tracking-wider text-ink-soft flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-accent-ink" />
            <span>{tr("2. Chave de API (")}{BASE_PROVIDER_OPTIONS.find((p) => p.value === currentProvider)?.label.split(" ")[0]}):</span>
          </label>
          {keyLink && (
            <a
              href={keyLink.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-accent-ink hover:underline"
            >
              <span>{tr(keyLink.label)}</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>

        {/* Banner de status criptografado da chave */}
        {isCurrentlyConfigured && (
          <div className="flex items-center justify-between rounded-xl bg-success-bg/60 border border-success-line px-3 py-1.5 text-[11px] text-success-fg">
            <div className="flex items-center gap-1.5 font-medium truncate">
              <ShieldCheck className="h-3.5 w-3.5 text-success shrink-0" />
              <span className="truncate">
                {tr("Chave salva no banco (Criptografada)")}
                {keyStatus?.masked && <span className="ml-1 font-mono font-bold text-[10.5px]">[{keyStatus.masked}]</span>}
              </span>
            </div>
            {keyStatus?.sha256 && (
              <span className="font-mono text-[9px] text-success-fg/80 hidden sm:inline" title={`Hash SHA-256: ${keyStatus.sha256}`}>
                SHA-256: {keyStatus.sha256.slice(0, 8)}…
              </span>
            )}
          </div>
        )}

        <div className="relative">
          <input
            type={revealKey ? "text" : "password"}
            value={currentApiKey}
            aria-label={tr("Chave de API")}
            autoComplete="new-password"
            onChange={(e) => onChange(engine.key, e.target.value)}
            placeholder={
              isCurrentlyConfigured
                ? tr("•••••••• (Chave salva e ativa — digite para alterar)")
                : currentProvider === "openrouter"
                ? "sk-or-v1-..."
                : currentProvider === "openai"
                ? "sk-proj-..."
                : currentProvider === "gemini"
                ? "AIzaSy..."
                : currentProvider === "freellmapi"
                ? "freellmapi-..."
                : tr("Chave de autenticação (opcional para Ollama local)")
            }
            className="w-full rounded-xl border border-line bg-surface2 px-3.5 pr-10 py-2.5 text-xs font-mono text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
          />
          <button
            type="button"
            onClick={() => setRevealKey((v) => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-ink-faint hover:text-ink transition-colors"
            title={revealKey ? tr("Ocultar chave") : tr("Mostrar chave")}
          >
            {revealKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>}

      {/* 3. Seleção do Modelo com Busca e Digitação Direta */}
      <div className="relative z-10 space-y-1.5 animate-fade-in">
        <div className="flex items-center justify-between">
          <label htmlFor={`${providerId}-model`} className="text-xs font-bold uppercase tracking-wider text-ink-soft">
            {tr("3. Modelo de Linguagem (LLM):")}{" "}<FieldHelp k="llm_model" />
          </label>
          <button type="button" onClick={() => void handleFetchLiveModels(true)} disabled={isFetchingModels} className="inline-flex items-center gap-1 rounded-lg p-2 text-xs text-accent-ink disabled:opacity-50">
            <RefreshCw className={cn("h-3.5 w-3.5", isFetchingModels && "animate-spin")} />
            {tr("Atualizar modelos")}
          </button>
        </div>

        <Select
          id={`${providerId}-model`}
          value={currentModel}
          onChange={handleModelChange}
          options={modelOptions}
          searchable={true}
          allowCustom={true}
          searchPlaceholder={tr("Buscar ou adicionar modelo…")}
          loading={isFetchingModels}
          onOpenChange={(isOpen) => {
            if (isOpen && fetchedModels.length === 0 && !isFetchingModels) {
              void handleFetchLiveModels(false);
            }
          }}
        />

        {modelSource && <p role="status" className="mt-1 text-xs text-ink-soft">{modelSource === "live" ? tr("Lista atualizada pela API") : modelSource === "cache" ? tr("Última lista salva deste endpoint") : tr("Informe o ID do modelo ou tente atualizar a lista")}</p>}
        {fetchError && (
          <p role="alert" className="text-[11px] text-danger-fg mt-1 flex items-center gap-1">
            <AlertCircle className="h-3 w-3 shrink-0" />
            <span>{fetchError}</span>
          </p>
        )}
      </div>

      {/* 4. Endpoint Base (URL da API) */}
      {!isFreellmapiEmbedded && <div className="pt-2 border-t border-line/60">
        {currentProvider !== "custom" && currentProvider !== "freellmapi" && <button
          type="button"
          onClick={() => setShowAdvancedUrl((v) => !v)}
          className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-soft hover:text-ink transition-colors"
        >
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", showAdvancedUrl && "rotate-180")} />
          <span>{tr("Endpoint Base da API (")}{currentBaseUrl})</span>
        </button>}

        {(currentProvider === "custom" || currentProvider === "freellmapi" || showAdvancedUrl) && (
          <div className="mt-2 space-y-1.5 animate-fade-in">
            <input
              type="url"
              aria-label={tr("URL da API")}
              value={values[engine.endpoint] ?? ""}
              onChange={(e) => handleBaseUrlChange(e.target.value)}
              placeholder={currentBaseUrl}
              className="w-full rounded-xl border border-line bg-surface2 px-3.5 py-2 text-xs font-mono text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <p className="text-[10px] text-ink-faint">
              {tr("Padrão para")}{" "}{currentProvider}: <code className="font-mono text-accent-ink">{DEFAULT_BASE_URLS[currentProvider]}</code>
            </p>
          </div>
        )}
      </div>}
    </div>
  );
}
