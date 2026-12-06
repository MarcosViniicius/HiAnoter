"""Configuração viva (runtime) do HiNoter-Lite.

Fontes, em ordem de precedência:
  1. `.env` / variáveis de ambiente (lidas a cada snapshot);
  2. overrides persistidos em `<DATA_DIR>/settings.json` (alterados pelo menu).

`get_settings()` SEMPRE retorna o snapshot atual (sem cache): o menu pode mudar
QUASE tudo em runtime. Campos que só valem após restart (ex.: `data_dir`,
`database_url`) são marcados com `requires_restart=True` e a UI avisa.
"""

from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit

from pydantic import Field, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger("hinoter.config")

_CONFIG_FILENAME = "settings.json"
_DEFAULT_DATA_DIR = "~/.hinoter-lite/data"
SPONSORED_AUDIO_MODEL = "openai/whisper-large-v3-turbo"
SPONSORED_TEXT_MODEL = "~deepseek/deepseek-flash-latest"
OPENROUTER_API_URL = "https://openrouter.ai/api/v1"

# Sentinela usada no PATCH para "campo secreto não alterado".
UNCHANGED_SECRET = "__unchanged__"
# Sentinela usada no PATCH para REMOVER um segredo já salvo.
UNSET_SECRET = "__clear__"


def _expand_path(value: str) -> Path:
    return Path(os.path.expanduser(os.path.expandvars(value))).resolve()


class Settings(BaseSettings):
    """Snapshot de configuração efetiva (env + overrides persistidos)."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    data_dir: str = _DEFAULT_DATA_DIR
    database_url: str = ""  # vazio => <data_dir>/hinoter.db
    max_upload_mb: int = 300
    theme: str = "system"  # "system" | "dark" | "light"
    usage_mode: Literal["own", "sponsored"] = "own"
    sponsored_api_url: str = ""
    default_transcription_provider: Literal["", "hianoter", "local", "openrouter", "openai", "groq", "custom"] = ""
    default_llm_provider: Literal["", "hianoter", "openrouter", "openai", "gemini", "freellmapi", "custom"] = ""

    # Armazenamento do áudio normalizado e do original enviado
    audio_format: str = "flac"  # "flac" (lossless) | "opus" (voz, ~10x menor) | "wav"
    keep_original_upload: bool = True  # False = apaga o upload após normalizar
    auto_compact_days: int = Field(default=0, ge=0, le=365)

    # Modelos de IA: remove do disco os que ficarem sem uso por N dias (0 = nunca)
    model_retention_days: int = 30

    transcription_provider: Literal["local", "openrouter", "openai", "groq", "custom"] = "openrouter"
    openrouter_whisper_model: str = "openai/whisper-large-v3-turbo"
    openai_transcription_model: str = "gpt-transcribe"
    groq_api_key: str = ""
    groq_transcription_model: str = "whisper-large-v3-turbo"
    custom_transcription_base_url: str = ""
    custom_transcription_api_key: str = ""
    custom_transcription_model: str = ""

    whisper_model: str = "large-v3-turbo-q5_0"
    whisper_device: str = "auto"
    whisper_engine: str = "auto"
    whisper_language: str | None = None

    # Preset de velocidade (Rápido/Equilibrado/Máxima fidelidade/Custom) que
    # sobrepõe os knobs individuais abaixo; "custom" usa os knobs.
    whisper_mode: str = "fast"

    # → desempenho da transcrição (usados quando whisper_mode=custom)
    whisper_beam_size: int = 1        # faster-whisper: 1 = greedy (rápido); >=2 = beam search (qualidade)
    whisper_temperature_fallback: bool = False  # False = única passagem (mais rápido); True = múltiplas
    whisper_cpu_threads: int = 0      # 0 = automático (todos os núcleos); >0 fixa otimizações

    llm_chunk_token_limit: int = 12000
    llm_max_retries: int = 3
    llm_retry_base_delay: float = 2.0
    auto_summarize: bool = True  # gera o resumo automaticamente ao fim da transcrição

    # Concorrência do pipeline (nº de transcrições simultâneas). Vale após reiniciar.
    pipeline_concurrency: int = 1

    # Token de acesso opcional (vazio = app aberto, uso pessoal/local).
    auth_token: str = ""

    # Webhooks de integração (vazio = desligado).
    webhook_url: str = ""
    webhook_secret: str = ""

    # Multi-provedor LLM (OpenRouter, OpenAI, Google Gemini, FreeLLMAPI, Custom / Local / Ollama)
    llm_provider: str = "openrouter"  # "openrouter" | "openai" | "gemini" | "freellmapi" | "custom"
    llm_api_key: str = ""
    llm_model: str = ""
    llm_base_url: str = ""

    openrouter_api_key: str = ""
    openrouter_model: str = "anthropic/claude-3.5-sonnet"
    openrouter_base_url: str = "https://openrouter.ai/api/v1"

    openai_api_key: str = ""
    openai_llm_model: str = ""
    openai_llm_base_url: str = ""
    gemini_api_key: str = ""
    gemini_llm_model: str = ""
    gemini_llm_base_url: str = ""
    freellmapi_mode: Literal["embedded", "external"] = "embedded"
    freellmapi_api_key: str = ""
    freellmapi_model: str = ""
    freellmapi_base_url: str = ""
    custom_llm_api_key: str = ""
    custom_llm_model: str = ""
    custom_llm_base_url: str = ""

    notion_api_key: str = ""
    notion_database_id: str = ""

    @property
    def sponsored_available(self) -> bool:
        if self._embedded_sponsored_key():
            return True
        try:
            url = urlsplit(self.sponsored_api_url.strip())
            return url.scheme == "https" and bool(url.hostname) and not (
                url.username or url.password or url.query or url.fragment
            )
        except ValueError:
            return False

    @staticmethod
    def _embedded_sponsored_key() -> str:
        from . import platform

        return platform.embedded_sponsored_api_key()

    def _sponsored_config(self, model: str) -> dict[str, str]:
        if not self.sponsored_available:
            raise ValueError("A API do HiAnoter está indisponível. Confira seu modo de uso nas Configurações.")
        from . import platform

        ads_ok, reason = platform.sponsored_ads_ready()
        if not ads_ok:
            if reason == "loading":
                raise ValueError(
                    "Aguarde os anúncios carregarem para usar a API do HiAnoter. "
                    "Se continuar bloqueado, desative bloqueadores de anúncios/DNS ou escolha um motor próprio para esta operação."
                )
            if reason == "consent_required":
                raise ValueError(
                    "Autorize os anúncios em Configurações → Opções de publicidade para usar a API do HiAnoter, "
                    "ou escolha um motor próprio para esta operação."
                )
            raise ValueError(
                "Os anúncios não estão funcionando neste aplicativo. A API do HiAnoter só libera transcrição e IA "
                "com os anúncios ativos; verifique sua conexão, desative bloqueadores de anúncios/DNS ou escolha um motor próprio para esta operação."
            )
        key = self._embedded_sponsored_key()
        return {
            "provider": "hianoter",
            "base_url": OPENROUTER_API_URL if key else self.sponsored_api_url.strip().rstrip("/"),
            "api_key": key,
            "model": model,
        }

    def get_effective_llm_config(self, provider: str | None = None) -> dict[str, str]:
        prov_override = (provider or self.default_llm_provider).strip().lower()
        if prov_override == "hianoter" or (not prov_override and self.usage_mode == "sponsored"):
            return self._sponsored_config(SPONSORED_TEXT_MODEL)
        return self.get_personal_llm_config(prov_override or None)

    def get_personal_llm_config(self, provider: str | None = None) -> dict[str, str]:
        configured_prov = (self.llm_provider or "openrouter").lower().strip()
        prov = (provider or configured_prov).lower().strip()
        if provider and prov not in {"openrouter", "openai", "gemini", "freellmapi", "custom"}:
            raise ValueError(f"Provedor de IA não reconhecido: {prov}")
        same_as_default = prov == configured_prov
        base_url = (self.llm_base_url or "").strip() if same_as_default else ""
        api_key = (self.llm_api_key or "").strip() if same_as_default else ""
        model = (self.llm_model or "").strip() if same_as_default else ""

        if prov == "openai":
            base_url = self.openai_llm_base_url.strip() or base_url or "https://api.openai.com/v1"
            api_key = self.openai_api_key or api_key
            model = self.openai_llm_model.strip() or model or "gpt-4o-mini"
        elif prov == "gemini":
            base_url = self.gemini_llm_base_url.strip() or base_url or "https://generativelanguage.googleapis.com/v1beta/openai"
            api_key = self.gemini_api_key or api_key
            model = self.gemini_llm_model.strip() or model or "gemini-2.0-flash"
        elif prov == "freellmapi":
            mode = (self.freellmapi_mode or "embedded").strip().lower()
            model = self.freellmapi_model.strip() or model or "auto"
            if mode == "embedded":
                return {
                    "provider": "freellmapi",
                    "mode": "embedded",
                    "base_url": "embedded://freellmapi/v1",
                    "api_key": "",
                    "model": model,
                }
            base_url = self.freellmapi_base_url.strip() or base_url or "http://localhost:3001/v1"
            api_key = self.freellmapi_api_key or api_key
            return {
                "provider": "freellmapi",
                "mode": "external",
                "base_url": base_url.rstrip("/"),
                "api_key": api_key,
                "model": model,
            }
        elif prov == "custom":
            base_url = self.custom_llm_base_url.strip() or base_url or "http://localhost:11434/v1"
            api_key = self.custom_llm_api_key.strip() or api_key or "local"
            model = self.custom_llm_model.strip() or model or "llama3.2"
        else:  # openrouter
            prov = "openrouter"
            base_url = base_url or self.openrouter_base_url or "https://openrouter.ai/api/v1"
            api_key = api_key or self.openrouter_api_key
            model = model or self.openrouter_model or "anthropic/claude-3.5-sonnet"

        return {
            "provider": prov,
            "base_url": base_url.rstrip("/"),
            "api_key": api_key,
            "model": model,
        }

    def effective_transcription_provider(self, provider: str | None = None) -> str:
        return (provider or self.default_transcription_provider or (
            "hianoter" if self.usage_mode == "sponsored" else self.transcription_provider
        )).strip().lower()

    def get_effective_transcription_config(self, provider: str | None = None, model: str | None = None) -> dict[str, str]:
        prov = self.effective_transcription_provider(provider)
        if prov == "hianoter":
            return self._sponsored_config(SPONSORED_AUDIO_MODEL)
        choices = {
            "local": ("", "", self.whisper_model),
            "openrouter": (self.openrouter_base_url, self.openrouter_api_key or (self.llm_api_key if self.llm_provider == "openrouter" else ""), self.openrouter_whisper_model),
            "openai": ("https://api.openai.com/v1", self.openai_api_key, self.openai_transcription_model),
            "groq": ("https://api.groq.com/openai/v1", self.groq_api_key, self.groq_transcription_model),
            "custom": (self.custom_transcription_base_url, self.custom_transcription_api_key, self.custom_transcription_model),
        }
        if prov not in choices:
            raise ValueError(f"Provedor de transcrição não reconhecido: {prov}")
        base_url, api_key, default_model = choices[prov]
        return {"provider": prov, "base_url": (base_url or "").strip().rstrip("/"), "api_key": (api_key or "").strip(), "model": (model or default_model or "").strip()}

    def get_new_transcription_config(self, provider: str | None, model: str | None) -> dict[str, str]:
        return self.get_effective_transcription_config(provider, model)

    # ------------------------------------------------------------ derived

    @property
    def data_path(self) -> Path:
        return _expand_path(self.data_dir)

    @property
    def uploads_path(self) -> Path:
        return self.data_path / "uploads"

    @property
    def audio_path(self) -> Path:
        return self.data_path / "audio"

    @property
    def documents_path(self) -> Path:
        return self.data_path / "documents"

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def resolved_database_url(self) -> str:
        url = (self.database_url or "").strip()
        if not url:
            # Sem DATABASE_URL explícita, o banco vive dentro do DATA_DIR.
            return f"sqlite+aiosqlite:///{self.data_path / 'hinoter.db'}"
        if url.startswith("sqlite+aiosqlite:///"):
            raw = url[len("sqlite+aiosqlite:///"):]
            return f"sqlite+aiosqlite:///{_expand_path(raw)}"
        if url.startswith("sqlite:///"):
            raw = url[len("sqlite:///"):]
            return f"sqlite:///{_expand_path(raw)}"
        return url

    def ensure_dirs(self) -> None:
        self.data_path.mkdir(parents=True, exist_ok=True)
        self.uploads_path.mkdir(parents=True, exist_ok=True)
        self.audio_path.mkdir(parents=True, exist_ok=True)
        self.documents_path.mkdir(parents=True, exist_ok=True)

    def is_real_secret(self, value: str | None) -> bool:
        return is_real_secret(value)


# ---------------------------------------------------------------- descritores

class FieldSpec:
    def __init__(
        self,
        key: str,
        group: str,
        label: str,
        ftype: str = "str",
        options: list[str] | None = None,
        secret: bool = False,
        requires_restart: bool = False,
        help: str = "",
    ) -> None:
        self.key = key
        self.group = group
        self.label = label
        self.ftype = "enum" if options is not None else ftype  # str | int | float | bool | enum | secret
        self.options = options
        self.secret = secret
        self.requires_restart = requires_restart
        self.help = help

    @property
    def is_secret(self) -> bool:
        return self.secret or self.ftype == "secret"

    def to_dict(self) -> dict:
        return {
            "key": self.key,
            "group": self.group,
            "label": self.label,
            "type": self.ftype,
            "options": self.options,
            "secret": self.is_secret,
            "requires_restart": self.requires_restart,
            "help": self.help,
        }


FIELDS: dict[str, FieldSpec] = {
    "usage_mode": FieldSpec("usage_mode", "Modo de uso", "Modo de uso", options=["own", "sponsored"]),
    "default_transcription_provider": FieldSpec(
        "default_transcription_provider", "Transcrição", "Motor padrão de transcrição",
        options=["", "hianoter", "local", "openrouter", "openai", "groq", "custom"],
    ),
    "default_llm_provider": FieldSpec(
        "default_llm_provider", "Inteligência Artificial (LLM)", "Motor padrão de geração",
        options=["", "hianoter", "openrouter", "openai", "gemini", "freellmapi", "custom"],
    ),
    # --- aparência ---
    "theme": FieldSpec(
        "theme", "Aparência", "Tema da Interface",
        options=["system", "dark", "light"],
        help="system = segue o tema do dispositivo; dark = modo escuro; light = modo claro.",
    ),
    # --- armazenamento ---
    "data_dir": FieldSpec(
        "data_dir", "Armazenamento", "Pasta de dados (uploads, modelos, banco)",
        requires_restart=True,
        help="Onde o HiAnoter guarda uploads, áudios normalizados, modelos e o SQLite.",
    ),
    "database_url": FieldSpec(
        "database_url", "Armazenamento", "URL do banco (SQLite)",
        requires_restart=True,
        help="Ex.: sqlite+aiosqlite:///~/.hinoter-lite/data/hinoter.db. Só vale após reinício.",
    ),
    "max_upload_mb": FieldSpec(
        "max_upload_mb", "Armazenamento", "Limite de upload (MB)",
        ftype="int", help="Arquivos acima deste tamanho são recusados (HTTP 413).",
    ),
    "pipeline_concurrency": FieldSpec(
        "pipeline_concurrency", "Armazenamento", "Transcrições simultâneas",
        ftype="int",
        requires_restart=True,
        help="Quantos jobs processar em paralelo (1–4). Acima de 1 ajuda em CPU/rede; na GPU, mantenha 1. Vale após reiniciar.",
    ),
    "audio_format": FieldSpec(
        "audio_format", "Armazenamento", "Formato do áudio normalizado",
        options=["flac", "opus", "wav", "m4a"],
        help="flac = lossless, ~50% menor que WAV (recomendado). opus = voz ~10x menor (lossy leve, transcrição praticamente igual). wav = PCM sem compressão (maior).",
    ),
    "keep_original_upload": FieldSpec(
        "keep_original_upload", "Armazenamento", "Manter o áudio original após normalizar",
        ftype="bool",
        help="Desligue para apagar o arquivo enviado depois de normalizar (economiza mais espaço; o áudio da gravação passa a ser o arquivo normalizado).",
    ),
    "auto_compact_days": FieldSpec(
        "auto_compact_days", "Armazenamento", "Intervalo da compactação automática em dias",
        ftype="int",
        help="0 desativa a compactação automática. Use de 1 a 365 dias para compactar áudios concluídos enquanto o HiAnoter está ativo.",
    ),
    "model_retention_days": FieldSpec(
        "model_retention_days", "Armazenamento", "Dias antes de remover modelos de IA não usados",
        ftype="int",
        help="Modelos Whisper que ficarem sem uso por este período são apagados do disco e baixados de novo quando necessário. 0 = nunca remover. O modelo do motor ativo é sempre preservado.",
    ),
    # --- transcrição ---
    "transcription_provider": FieldSpec(
        "transcription_provider", "Transcrição", "Provedor de Transcrição",
        options=["openrouter", "openai", "groq", "custom", "local"],
        help="OpenRouter é o padrão. Também aceita OpenAI, Groq, endpoint de áudio compatível com OpenAI ou Whisper local offline.",
    ),
    "openrouter_whisper_model": FieldSpec(
        "openrouter_whisper_model", "Transcrição", "Modelo na Nuvem (OpenRouter)",
        help="Modelo de áudio no OpenRouter (padrão: openai/whisper-large-v3-turbo).",
    ),
    "openai_transcription_model": FieldSpec("openai_transcription_model", "Transcrição", "Modelo de transcrição OpenAI"),
    "groq_transcription_model": FieldSpec("groq_transcription_model", "Transcrição", "Modelo de transcrição Groq"),
    "groq_api_key": FieldSpec("groq_api_key", "Transcrição", "Chave Groq", ftype="secret", help="Chave usada somente para a API Groq."),
    "custom_transcription_base_url": FieldSpec("custom_transcription_base_url", "Transcrição", "URL base da API de áudio", help="Endpoint compatível com OpenAI, incluindo /v1 quando necessário. Deve oferecer /audio/transcriptions."),
    "custom_transcription_api_key": FieldSpec("custom_transcription_api_key", "Transcrição", "Chave da API de áudio personalizada", ftype="secret"),
    "custom_transcription_model": FieldSpec("custom_transcription_model", "Transcrição", "Modelo de áudio personalizado"),
    "whisper_model": FieldSpec(
        "whisper_model", "Transcrição", "Modelo Whisper Local",
        options=[
            "large-v3-turbo-q5_0",
            "large-v3-turbo-q8_0",
            "small-q5_1",
            "base-q5_1",
            "tiny-q5_1",
            "medium-q5_0",
            "large-v3-q5_0",
            "large-v3-turbo",
            "large-v3",
            "medium",
            "small",
            "base",
            "tiny",
        ],
        help="Modelos GGML quantizados para mobile e desktop: large-v3-turbo-q5_0 (~574 MB, recomendado), small-q5_1 (~190 MB, leve), base-q5_1 (~60 MB) e large-v3-turbo-q8_0 (~874 MB, alta fidelidade).",
    ),
    "whisper_device": FieldSpec(
        "whisper_device", "Transcrição", "Dispositivo de Aceleração",
        options=["auto", "cuda", "rocm", "vulkan", "cpu"],
        help="auto = detecta GPU automaticamente. cuda = NVIDIA. rocm = AMD ROCm/HIP. vulkan = AMD/Intel Vulkan. cpu = Processador.",
    ),
    "whisper_engine": FieldSpec(
        "whisper_engine", "Transcrição", "Motor de transcrição",
        options=["auto", "faster-whisper", "whisper-cpp"],
        help="faster-whisper (NVIDIA CUDA, AMD ROCm ou CPU) ou whisper.cpp (AMD/Intel Vulkan, Apple Metal).",
    ),
    "whisper_language": FieldSpec(
        "whisper_language", "Transcrição", "Idioma (ISO-639-1)",
        help="Ex.: pt (fixa português). Vazio = detecção automática.",
    ),
    "whisper_mode": FieldSpec(
        "whisper_mode", "Transcrição", "Velocidade",
        options=["fast", "balanced", "quality", "custom"],
        help="fast = transcreve o mais rápido possível (padrão). balanced = equilíbrio. quality = máxima fidelidade. custom = usa os campos Beam/Fallback/Threads abaixo.",
    ),
    "whisper_beam_size": FieldSpec(
        "whisper_beam_size", "Transcrição", "Beam size (qualidade × velocidade)",
        ftype="int", help="1 = greedy (mais rápido, recomendado p/ CPU); 5 = melhor fidelidade. Acima de 1 só no faster-whisper. Usado quando a velocidade é 'custom'.",
    ),
    "whisper_temperature_fallback": FieldSpec(
        "whisper_temperature_fallback", "Transcrição", "Fallback de temperatura (múltiplas passadas)",
        ftype="bool", help="Desligado = uma única passada (rápido). Ligado = re-tenta com mais temperatura em trechos de baixa confiança (mais lento). Aplicado no modo 'custom'.",
    ),
    "whisper_cpu_threads": FieldSpec(
        "whisper_cpu_threads", "Transcrição", "Threads na CPU (0 = automático)",
        ftype="int", help="0 usa todos os núcleos. Definir um valor fixo ajuda a estabilizar o uso de CPU. Irrelevante na GPU. Aplicado no modo 'custom' (demais presets usam automático).",
    ),
    # --- LLM (Inteligência Artificial Universal) ---
    "llm_provider": FieldSpec(
        "llm_provider", "Inteligência Artificial (LLM)", "Provedor de IA",
        options=["openrouter", "openai", "gemini", "freellmapi", "custom"],
        help="Escolha o provedor de IA: OpenRouter (+100 modelos), OpenAI (GPT-4o/o3), Google Gemini, FreeLLMAPI ou Endpoint Personalizado (Ollama, LM Studio, Groq, DeepSeek).",
    ),
    "llm_model": FieldSpec(
        "llm_model", "Inteligência Artificial (LLM)", "Nome do Modelo",
        help="Ex: gpt-4o-mini, gemini-2.0-flash, anthropic/claude-3.5-sonnet, deepseek-chat, llama3.2.",
    ),
    "llm_api_key": FieldSpec(
        "llm_api_key", "Inteligência Artificial (LLM)", "Chave da API Universal",
        ftype="secret", help="Chave de API do provedor selecionado (OpenRouter, OpenAI sk-..., Gemini ou Custom).",
    ),
    "llm_base_url": FieldSpec(
        "llm_base_url", "Inteligência Artificial (LLM)", "Endpoint Base URL (Personalizado)",
        help="URL base da API (padrão OpenAI). Ex: http://localhost:11434/v1 para Ollama ou https://api.openai.com/v1.",
    ),
    "openrouter_api_key": FieldSpec(
        "openrouter_api_key", "Inteligência Artificial (LLM)", "Chave OpenRouter (Legado)",
        ftype="secret", help="sk-or-v1-… — chave do OpenRouter.",
    ),
    "openrouter_model": FieldSpec(
        "openrouter_model", "Inteligência Artificial (LLM)", "Modelo OpenRouter",
        help="Modelo padrão quando OpenRouter estiver ativo.",
    ),
    "openrouter_base_url": FieldSpec(
        "openrouter_base_url", "Inteligência Artificial (LLM)", "Base URL OpenRouter",
        help="Base URL para requisições do OpenRouter.",
    ),
    "openai_api_key": FieldSpec(
        "openai_api_key", "Inteligência Artificial (LLM)", "Chave OpenAI",
        ftype="secret", help="sk-... — chave da OpenAI para GPT e Whisper.",
    ),
    "gemini_api_key": FieldSpec(
        "gemini_api_key", "Inteligência Artificial (LLM)", "Chave Google Gemini",
        ftype="secret", help="Chave de API do Google AI Studio (Gemini).",
    ),
    "openai_llm_model": FieldSpec("openai_llm_model", "Inteligência Artificial (LLM)", "Modelo de geração OpenAI"),
    "openai_llm_base_url": FieldSpec("openai_llm_base_url", "Inteligência Artificial (LLM)", "Base URL OpenAI"),
    "gemini_llm_model": FieldSpec("gemini_llm_model", "Inteligência Artificial (LLM)", "Modelo de geração Gemini"),
    "gemini_llm_base_url": FieldSpec("gemini_llm_base_url", "Inteligência Artificial (LLM)", "Base URL Gemini"),
    "freellmapi_mode": FieldSpec(
        "freellmapi_mode", "Inteligência Artificial (LLM)", "Modo FreeLLMAPI",
        options=["embedded", "external"],
        help="embedded = roda o roteador gratuito local no próprio dispositivo (sem chave); external = conecta a um servidor FreeLLMAPI próprio.",
    ),
    "freellmapi_api_key": FieldSpec(
        "freellmapi_api_key", "Inteligência Artificial (LLM)", "Chave FreeLLMAPI",
        ftype="secret", help="freellmapi-... — chave unificada gerada na página Keys do FreeLLMAPI.",
    ),
    "freellmapi_model": FieldSpec(
        "freellmapi_model", "Inteligência Artificial (LLM)", "Modelo FreeLLMAPI",
        help="Use auto, auto:smart, auto:fast, auto:balanced, auto:reliable, fusion ou o ID de um modelo pronto.",
    ),
    "freellmapi_base_url": FieldSpec(
        "freellmapi_base_url", "Inteligência Artificial (LLM)", "Base URL FreeLLMAPI",
        help="Padrão: http://localhost:3001/v1 (ou endereço da sua instância FreeLLMAPI na rede).",
    ),
    "custom_llm_model": FieldSpec("custom_llm_model", "Inteligência Artificial (LLM)", "Modelo de geração personalizado"),
    "custom_llm_base_url": FieldSpec("custom_llm_base_url", "Inteligência Artificial (LLM)", "Base URL da IA personalizada"),
    "custom_llm_api_key": FieldSpec("custom_llm_api_key", "Inteligência Artificial (LLM)", "Chave da IA personalizada", ftype="secret"),
    "llm_chunk_token_limit": FieldSpec(
        "llm_chunk_token_limit", "Inteligência Artificial (LLM)", "Limite de tokens por trecho",
        ftype="int", help="Transcrições maiores são divididas e consolidadas (evita truncar contexto).",
    ),
    "llm_max_retries": FieldSpec(
        "llm_max_retries", "Inteligência Artificial (LLM)", "Tentativas (retry)",
        ftype="int", help="Tentativas com backoff exponencial em timeout/429/5xx.",
    ),
    "llm_retry_base_delay": FieldSpec(
        "llm_retry_base_delay", "Inteligência Artificial (LLM)", "Atraso inicial do retry (s)",
        ftype="float", help="Base do backoff exponencial (2^tentativa × este valor).",
    ),
    "auto_summarize": FieldSpec(
        "auto_summarize", "Inteligência Artificial (LLM)", "Gerar resumo automaticamente após transcrever",
        ftype="bool",
        help="Ao terminar a transcrição, gera o resumo no estilo salvo sem precisar clicar. Requer um provedor de IA configurado.",
    ),
    # --- notion ---
    "notion_api_key": FieldSpec(
        "notion_api_key", "Export (Notion)", "Integration Token",
        ftype="secret", help="secret_… de notion.so/my-integrations.",
    ),
    "notion_database_id": FieldSpec(
        "notion_database_id", "Export (Notion)", "ID da database",
        help="ID do banco Notion compartilhado com a integration.",
    ),
    # --- segurança ---
    "auth_token": FieldSpec(
        "auth_token", "Segurança", "Token de acesso (opcional)",
        ftype="secret",
        help="Se definido, todas as rotas /api exigem este token (header X-Auth-Token, Bearer ou ?token=). Deixe vazio para uso aberto em localhost.",
    ),
    # --- integrações ---
    "webhook_url": FieldSpec(
        "webhook_url", "Integrações", "Webhook URL (opcional)",
        help="Se definido, o HiAnoter envia um POST JSON ao concluir/falhar um job (ideal para n8n, Zapier, bots). Vazio = desligado.",
    ),
    "webhook_secret": FieldSpec(
        "webhook_secret", "Integrações", "Webhook secret (assinatura HMAC)",
        ftype="secret",
        help="Se definido, cada POST inclui o header X-HiAnoter-Signature: sha256=<hmac do corpo>.",
    ),
}

_FIELDS = frozenset(FIELDS)
_INT_KEYS = frozenset(k for k, s in FIELDS.items() if s.ftype == "int")
_FLOAT_KEYS = frozenset(k for k, s in FIELDS.items() if s.ftype == "float")
_SECRET_KEYS = frozenset(k for k, s in FIELDS.items() if s.is_secret)


# ---------------------------------------------------------------- store

_lock = threading.RLock()
_overrides: dict[str, Any] | None = None
_overrides_file_read: bool = False


def _overrides_path() -> Path:
    raw = os.getenv("DATA_DIR") or _DEFAULT_DATA_DIR
    return _expand_path(raw) / _CONFIG_FILENAME


def settings_file_path() -> Path:
    """Caminho do arquivo de configurações do menu (settings.json)."""
    return _overrides_path()


def _decrypt_overrides(data: dict[str, Any]) -> dict[str, Any]:
    """Descriptografa segredos persistidos (prefixo 'v2:') mantendo legado em texto puro."""
    if not data:
        return data
    from .services.crypto import decrypt_secret

    out = dict(data)
    for key in _SECRET_KEYS & set(out):
        val = out.get(key)
        if isinstance(val, str) and val.startswith("v2:"):
            out[key] = decrypt_secret(val)
    return out


def _encrypt_overrides(data: dict[str, Any]) -> dict[str, Any]:
    """Criptografa segredos antes de gravar; valores já criptografados passam intactos."""
    if not data:
        return data
    from .services.crypto import encrypt_secret

    out = dict(data)
    for key in _SECRET_KEYS & set(out):
        val = out.get(key)
        if isinstance(val, str) and val and not val.startswith("v2:"):
            out[key] = encrypt_secret(val)
    return out


def _read_overrides() -> dict[str, Any]:
    global _overrides
    with _lock:
        if _overrides is not None:
            return dict(_overrides)
        path = _overrides_path()
        data: dict[str, Any] = {}
        if path.exists():
            try:
                raw = path.read_text(encoding="utf-8")
                if raw.strip():
                    parsed = json.loads(raw)
                    if isinstance(parsed, dict):
                        data = parsed
            except (json.JSONDecodeError, OSError) as exc:
                logger.warning("[config] settings.json inválido em %s: %s", path, exc)
        _overrides = _decrypt_overrides(data)
        return dict(_overrides)


def _write_overrides(new_data: dict[str, Any]) -> None:
    global _overrides
    path = _overrides_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    to_store = _encrypt_overrides(new_data)
    fd, tmp = tempfile.mkstemp(prefix="settings", suffix=".json", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(to_store, fh, ensure_ascii=False, indent=2)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, str(path))
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass
    with _lock:
        _overrides = dict(new_data)


# ---------------------------------------------------------------- principal

def get_settings() -> Settings:
    """Snapshot atual: env/.env + overrides do settings.json."""
    base = Settings()
    overrides = _read_overrides()
    keep = {k: v for k, v in overrides.items() if k in _FIELDS}
    if not keep:
        return base
    return Settings(**{**base.model_dump(), **keep})


def get_settings_ui(settings: Settings | None = None) -> list[dict]:
    """Descritores + valor atual (secret mascarado com hash SHA-256 e status)."""
    current = settings or get_settings()
    items: list[dict] = []
    for spec in FIELDS.values():
        value = getattr(current, spec.key)
        base = spec.to_dict()
        if spec.is_secret:
            is_set = _is_real_secret(value)
            sha = ""
            masked = ""
            if is_set and value:
                import hashlib
                sha = hashlib.sha256(value.strip().encode("utf-8")).hexdigest()
                val_str = value.strip()
                if len(val_str) > 8:
                    masked = f"{val_str[:5]}••••••••{val_str[-4:]}"
                else:
                    masked = "••••••••"
            items.append({
                **base,
                "value": None,
                "set": is_set,
                "sha256": sha if is_set else None,
                "masked": masked if is_set else None,
            })
        else:
            items.append({**base, "value": value, "set": True, "sha256": None, "masked": None})
    return items


def _is_real_secret(value: str | None) -> bool:
    return is_real_secret(value)


def is_real_secret(value: str | None) -> bool:
    """Considera placeholders (.env.example) como 'não configurado'."""
    if not value:
        return False
    val = value.strip()
    placeholders = {
        "sk-or-v1-xxxxxxxxxxxxxxxxxxxx",
        "secret_xxxxxxxxxxxxxxxxxxxx",
        "xxxxxxxxxxxxxxxxxxxx",
    }
    if val in placeholders:
        return False
    # placeholders com sufixos curtos tipo 'sk-or-v1-xxxx'
    if val.lower().count("x") >= len(val) * 0.25:
        return False
    return True


def _merge_settings_patch(overrides: dict[str, Any], patch: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    unknown = [key for key in patch if key not in FIELDS]
    if unknown:
        raise ValueError(f"Configuração desconhecida: {', '.join(sorted(unknown))}")
    merged = dict(overrides)
    touched: list[str] = []
    for key, value in patch.items():
        spec = FIELDS[key]
        if spec.is_secret:
            if value is None or value == UNCHANGED_SECRET:
                continue
            if value == UNSET_SECRET:
                # remoção explícita do segredo (ex.: desligar autenticação)
                merged.pop(key, None)
                touched.append(key)
                continue
            if value == "":
                continue  # vazio = manter o valor atual
            value = str(value).strip()
            if value:
                merged[key] = value
                touched.append(key)
            continue
        if value is None or (value == "" and key != "whisper_language"):
            merged.pop(key, None)
        else:
            merged[key] = value
        touched.append(key)
    return merged, touched


def preview_settings(patch: dict[str, Any]) -> Settings:
    """Validate an unsaved form using the same merge rules, without runtime or disk changes."""
    with _lock:
        merged, _ = _merge_settings_patch(_read_overrides(), patch)
        try:
            snapshot = Settings(**{**Settings().model_dump(), **merged})
        except ValidationError as exc:
            raise ValueError(_validation_msg(exc)) from exc
        if patch.get("usage_mode") == "sponsored":
            snapshot._sponsored_config(SPONSORED_TEXT_MODEL)
        return snapshot


def update_settings(patch: dict[str, Any]) -> dict:
    """Aplica patch e persiste. Erros de validação sobem ValueError.

    Retorna: {ok, updated, requires_restart, notice}.
    """
    with _lock:
        previous = _read_overrides()
        merged, touched = _merge_settings_patch(previous, patch)

        base = Settings().model_dump()
        try:
            snapshot = Settings(**{**base, **merged})
        except ValidationError as exc:
            raise ValueError(_validation_msg(exc)) from exc
        if patch.get("usage_mode") == "sponsored":
            snapshot._sponsored_config(SPONSORED_TEXT_MODEL)

        # aplica efeito runtime (device/modelo) antes de commit — com rollback
        try:
            if _WHISPER_KEYS & set(touched):
                _write_overrides(merged)
                _reset_runtime()
            else:
                _write_overrides(merged)
        except RuntimeError as exc:
            _write_overrides(previous)
            raise ValueError(f"Não foi possível aplicar as configurações: {exc}") from exc
        except Exception as exc:  # noqa: BLE001
            _write_overrides(previous)
            logger.exception("[config] falha ao aplicar patch")
            raise ValueError(f"Falha ao aplicar as configurações: {exc}") from exc

    from .services.freellmapi_router import router_service as _freellmapi_router
    _freellmapi_router.sync_with_settings(snapshot)

    requires = [k for k in touched if FIELDS[k].requires_restart]
    notice = (
        "Alguns campos exigem reiniciar o servidor para ter efeito." if requires else ""
    )
    return {"ok": True, "updated": touched, "requires_restart": requires, "notice": notice}


def reset_settings() -> dict:
    with _lock:
        _write_overrides({})
        try:
            _reset_runtime()
        except Exception:  # noqa: BLE001
            logger.warning("[config] reset: device não pode ser re-resolvido; uso médio do .env")
        snapshot = get_settings()
    from .services.freellmapi_router import router_service as _freellmapi_router
    _freellmapi_router.sync_with_settings(snapshot)
    return {"ok": True, "updated": [], "requires_restart": [], "notice": "Padrões restaurados."}


_WHISPER_KEYS = frozenset(
    {
        "whisper_model",
        "whisper_device",
        "whisper_engine",
        "whisper_language",
        "whisper_cpu_threads",
        "whisper_mode",
        "whisper_beam_size",
        "whisper_temperature_fallback",
    }
)


def _reset_runtime() -> None:
    """Reaplica device/modelo em runtime (imports locais evitam ciclo)."""
    from . import device as device_mod
    from .services.transcription import reset_models

    reset_models()
    device_mod.resolve_device(get_settings())


def _validation_msg(exc: ValidationError) -> str:
    errs = exc.errors()
    if errs:
        first = errs[0]
        loc = first.get("loc")
        msg = first.get("msg", "")
        key = str(loc[0]) if loc else "?"
        spec = FIELDS.get(key)
        label = spec.label if spec else key
        return f"Valor inválido para '{label}': {msg}"
    return "Configuração inválida."
