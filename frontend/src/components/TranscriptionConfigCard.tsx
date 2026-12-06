import { tr, useUiLanguage } from "@/lib/ui-language";
import { useState, useMemo } from "react";
import {
  ChevronDown,
  Cpu,
  Globe2,
  Mic,
  Sliders,
  Zap,
} from "lucide-react";
import { Select } from "./ui/select";
import { FieldHelp } from "./ui/field-help";
import { languageOptions } from "@/lib/languages";
import { useHealth } from "@/hooks/queries";
import { cn } from "@/lib/utils";
import { TRANSCRIPTION_PROVIDERS } from "@/lib/transcription";
import type { SettingsResponse } from "@/types";
import { CloudTranscriptionSettings } from "./CloudTranscriptionSettings";
import { ApiKeyHelp } from "./ApiKeyHelp";

const LEGACY_LOCAL_MODEL_MAP: Record<string, string> = {
  tiny: "tiny-q5_1",
  base: "base-q5_1",
  small: "small-q5_1",
  medium: "medium-q5_0",
  "large-v3-turbo": "large-v3-turbo-q5_0",
  "large-v3": "large-v3-q5_0",
};

const LOCAL_WHISPER_MODELS = [
  {
    value: "large-v3-turbo-q5_0",
    label: "large-v3-turbo-q5_0 (~574 MB · Melhor custo-benefício)",
    badge: "Recomendado",
    description: "Qualidade de large-v3-turbo com ~65% menos peso. Roda em celulares intermediários/avançados e PCs.",
  },
  {
    value: "small-q5_1",
    label: "small-q5_1 (~190 MB · Equilibrado e leve)",
    badge: "Leve",
    description: "Ótimo padrão para celulares e notebooks sem GPU. Boa precisão em português e download compacto.",
  },
  {
    value: "large-v3-turbo-q8_0",
    label: "large-v3-turbo-q8_0 (~874 MB · Alta fidelidade)",
    badge: "Alta precisão",
    description: "Quantização de 8 bits praticamente idêntica ao FP16 (1,6 GB) pela metade do espaço.",
  },
  {
    value: "base-q5_1",
    label: "base-q5_1 (~60 MB · Rápido e compacto)",
    badge: "Básico",
    description: "Muito leve e rápido para celulares básicos, notas curtas ou áudios limpos.",
  },
  {
    value: "tiny-q5_1",
    label: "tiny-q5_1 (~32 MB · Ultraleve)",
    badge: "Mínimo",
    description: "Menor consumo possível de RAM e armazenamento para aparelhos bem modestos.",
  },
  {
    value: "medium-q5_0",
    label: "medium-q5_0 (~539 MB · Intermediário)",
    badge: "Clássico",
    description: "Alternativa quantizada do medium para compatibilidade em CPUs e GPUs com pouca VRAM.",
  },
  {
    value: "large-v3-q5_0",
    label: "large-v3-q5_0 (~1,08 GB · Máxima fidelidade)",
    badge: "Máxima",
    description: "Versão completa large-v3 quantizada em 5 bits (vs. 3,1 GB original). Ideal para PCs e GPUs.",
  },
];

const DEVICE_OPTIONS = [
  {
    value: "auto",
    label: "Detecção Automática (GPU-First)",
    badge: "Recomendado",
    description: "Detecta NVIDIA CUDA, AMD ROCm/Vulkan, Apple Metal ou CPU automaticamente.",
  },
  {
    value: "cuda",
    label: "NVIDIA CUDA (RTX / GTX)",
    badge: "NVIDIA",
    description: "Aceleração em placas de vídeo NVIDIA via CUDA / Tensor Cores.",
  },
  {
    value: "rocm",
    label: "AMD Radeon ROCm / HIP",
    badge: "AMD ROCm",
    description: "Aceleração nativa em placas AMD Radeon RX 6000/7000/8000 via ROCm.",
  },
  {
    value: "vulkan",
    label: "AMD / Intel Vulkan Universal",
    badge: "Vulkan",
    description: "Aceleração gráfica universal para placas AMD, Intel Arc e iGPUs.",
  },
  {
    value: "cpu",
    label: "Processador CPU (Multi-thread)",
    badge: "CPU",
    description: "Executa nos núcleos do processador com quantização INT8.",
  },
];

const SPEED_PRESET_OPTIONS = [
  {
    value: "fast",
    label: "Rápido (Greedy / 1 Passagem)",
    badge: "Padrão",
    description: "Processamento direto em tempo recorde.",
  },
  {
    value: "balanced",
    label: "Equilibrado (Beam Search 2)",
    badge: "Equilibrado",
    description: "Duas hipóteses simultâneas para maior coerência.",
  },
  {
    value: "quality",
    label: "Qualidade Máxima (Beam 5 + Fallback)",
    badge: "Máxima Fidelidade",
    description: "Busca exaustiva e re-tentativas em áudios com ruído.",
  },
  {
    value: "custom",
    label: "Ajuste Personalizado Manual",
    badge: "Avançado",
    description: "Permite configurar Beam Size, Fallback de Temperatura e Threads.",
  },
];

export function TranscriptionConfigCard({
  values,
  onChange,
  settings,
  provider,
  onProviderChange,
}: {
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  settings?: SettingsResponse;
  provider: string;
  onProviderChange?: (provider: string) => void;
}) {
  useUiLanguage();
  const currentProvider = provider;
  const rawModel = values["whisper_model"] || "large-v3-turbo-q5_0";
  const currentModel = LEGACY_LOCAL_MODEL_MAP[rawModel] ?? rawModel;
  const currentLanguage = values["whisper_language"] || "";
  const currentDevice = values["whisper_device"] || "auto";
  const currentSpeedMode = values["whisper_mode"] || "fast";

  const health = useHealth();
  const device = health.data?.device;
  const androidEngine = device?.engine === "whisper-android";

  const [showAdvanced, setShowAdvanced] = useState(false);

  // Formata opções de idioma para o seletor com pesquisa
  const languageSelectOptions = useMemo(() => {
    return [
      {
        value: "",
        label: tr("Detecção Automática (Auto-detect)"),
        badge: "Auto",
        description: tr("O modelo detectará automaticamente o idioma falado."),
      },
      ...languageOptions.map((lang) => ({
        value: lang.value,
        label: `${lang.label} (${lang.value})`,
        description: tr("Fixar reconhecimento em {0}", { 0: lang.label }),
      })),
    ];
  }, []);

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5 relative focus-within:z-30">
      {/* Header do Card */}
      <div className="flex items-center gap-2.5 pb-2 border-b border-line">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-soft text-accent-ink">
          <Mic className="h-4 w-4" />
        </div>
        <div>
          <h3 className="text-xs sm:text-sm font-bold text-ink flex items-center gap-1.5">
            {tr("Transcrição")}
          </h3>
          <p className="text-[11px] text-ink-soft">
            {tr("Escolha o provedor e o modelo para transcrever arquivos e gravações.")}
          </p>
        </div>
      </div>

      {onProviderChange && <div className="space-y-1.5">
        <label htmlFor="transcription-provider" className="text-xs font-bold uppercase tracking-wider text-ink-soft">
            {tr("Provedor")}
        </label>
        <FieldHelp k="transcription_provider" />
        <Select
          id="transcription-provider"
          value={currentProvider}
          onChange={onProviderChange}
          options={[...TRANSCRIPTION_PROVIDERS]}
        />
      </div>}

      {/* 2. Modelo Whisper */}
      {currentProvider === "local" ? (
        <div className="space-y-1.5 animate-fade-in">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold uppercase tracking-wider text-ink-soft">
              {tr("Modelo Whisper")}
            </label>
            <FieldHelp k="whisper_model" />
            <span className="text-[10px] text-accent-ink font-semibold">
              {androidEngine ? tr("Padrão no app: small-q5_1") : tr("Padrão: large-v3-turbo-q5_0")}
            </span>
          </div>
          <Select
            value={currentModel}
            onChange={(val) => onChange("whisper_model", val)}
            options={LOCAL_WHISPER_MODELS}
          />
          <ApiKeyHelp provider="local" />
          {androidEngine && (
            <p className="text-[10px] leading-relaxed text-ink-faint">
              {tr("O whisper.cpp usa a CPU do aparelho com modelos quantizados leves. O primeiro uso exige download; depois funciona offline. Sugestões: base-q5_1 (~60 MB), small-q5_1 (~190 MB) ou large-v3-turbo-q5_0 (~574 MB) para máxima qualidade.")}
            </p>
          )}
        </div>
      ) : (
        <CloudTranscriptionSettings values={{ ...values, transcription_provider: provider }} onChange={onChange} settings={settings} />
      )}

      {/* 3. Idioma de Transcrição */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex min-w-0 items-center gap-1">
            <label className="text-xs font-bold uppercase tracking-wider text-ink-soft flex items-center gap-1">
              <Globe2 className="h-3.5 w-3.5 text-accent-ink" />
              <span>{tr("Idioma do áudio")}</span>
            </label>
            <FieldHelp k="whisper_language" />
          </span>
        </div>
        <Select
          value={currentLanguage}
          onChange={(val) => onChange("whisper_language", val)}
          options={languageSelectOptions}
          searchable={true}
          searchPlaceholder="Digite o idioma (ex: Português, English, Español)..."
        />
      </div>

      {/* 4. Aceleração de Hardware & Desempenho (Colapsável) */}
      {currentProvider === "local" && !androidEngine && <div className="pt-2 border-t border-line/60">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex items-center justify-between w-full text-[11px] font-semibold text-ink-soft hover:text-ink transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5 text-accent-ink" />
            <span>{tr("Hardware, Aceleração (NVIDIA / AMD / Vulkan) & Velocidade")}</span>
          </span>
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", showAdvanced && "rotate-180")} />
        </button>

        {showAdvanced && (
          <div className="mt-3.5 space-y-4 rounded-xl border border-line/60 bg-surface2/40 p-3.5 animate-fade-in">
            {/* Status do Hardware Detectado */}
            {device && (
              <div className="flex items-center justify-between rounded-xl bg-surface border border-line px-3 py-2 text-xs shadow-soft">
                <div className="flex items-center gap-2 [overflow-wrap:anywhere]">
                  {device.device === "cuda" || device.device === "rocm" ? (
                    <Zap className="h-3.5 w-3.5 text-accent-ink shrink-0" />
                  ) : device.device === "vulkan" || device.device === "metal" ? (
                    <Zap className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                  ) : (
                    <Cpu className="h-3.5 w-3.5 text-ink-soft shrink-0" />
                  )}
                  <span className="font-medium text-ink [overflow-wrap:anywhere]">
                    {device.device !== "cpu"
                      ? `${device.engine === "whisper-cpp" ? "whisper.cpp" : "faster-whisper"} · ${device.gpu_name ?? device.device}`
                      : `CPU · ${device.compute_type}`}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-success-fg shrink-0">
                  <span className="h-1.5 w-1.5 rounded-full bg-success" />
                  {tr("Detectado")}
                </span>
              </div>
            )}

            {/* Dispositivo */}
            <div className="space-y-1.5">
              <span className="inline-flex min-w-0 items-center gap-1">
                <label className="text-[11px] font-bold text-ink flex items-center gap-1.5">
                  <Zap className="h-3.5 w-3.5 text-accent-ink" />
                  <span>{tr("Dispositivo de Aceleração:")}</span>
                </label>
                <FieldHelp k="whisper_device" />
              </span>
              <Select
                value={currentDevice}
                onChange={(val) => onChange("whisper_device", val)}
                options={DEVICE_OPTIONS}
              />
            </div>

            {/* Modo de Velocidade */}
            <div className="space-y-1.5">
              <span className="inline-flex min-w-0 items-center gap-1">
                <label className="text-[11px] font-bold text-ink flex items-center gap-1.5">
                  <Sliders className="h-3.5 w-3.5 text-accent-ink" />
                  <span>{tr("Preset de Velocidade & Fidelidade:")}</span>
                </label>
                <FieldHelp k="whisper_mode" />
              </span>
              <Select
                value={currentSpeedMode}
                onChange={(val) => onChange("whisper_mode", val)}
                options={SPEED_PRESET_OPTIONS}
              />
            </div>

            {/* Se Modo for custom, mostra os knobs manuais */}
            {currentSpeedMode === "custom" && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-line">
                <div className="space-y-1">
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <label className="text-[10px] font-semibold text-ink-soft">Beam Size (1..5):</label>
                    <FieldHelp k="whisper_beam_size" />
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={values["whisper_beam_size"] || "1"}
                    onChange={(e) => onChange("whisper_beam_size", e.target.value)}
                    className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink"
                  />
                </div>
                <div className="space-y-1">
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <label className="text-[10px] font-semibold text-ink-soft">{tr("Threads CPU (0=Auto):")}</label>
                    <FieldHelp k="whisper_cpu_threads" />
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={32}
                    value={values["whisper_cpu_threads"] || "0"}
                    onChange={(e) => onChange("whisper_cpu_threads", e.target.value)}
                    className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink"
                  />
                </div>
                <div className="space-y-1">
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <label className="text-[10px] font-semibold text-ink-soft">Multi-pass Fallback:</label>
                    <FieldHelp k="whisper_temperature_fallback" />
                  </span>
                  <Select
                    value={values["whisper_temperature_fallback"] === "true" || values["whisper_temperature_fallback"] === "1" ? "true" : "false"}
                    onChange={(val) => onChange("whisper_temperature_fallback", val)}
                    options={[
                      { value: "false", label: tr("Desligado (Rápido)") },
                      { value: "true", label: tr("Ligado (Multi-pass)") },
                    ]}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>}
    </div>
  );
}
