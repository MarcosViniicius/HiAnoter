"""Serviço unificado de listagem de modelos para múltiplos provedores de IA.

Suporta:
- OpenRouter (https://openrouter.ai/api/v1/models)
- OpenAI (https://api.openai.com/v1/models)
- Google Gemini (https://generativelanguage.googleapis.com/v1beta/openai/models)
- FreeLLMAPI (http://localhost:3001/v1/models?execution_status=ready)
- Custom / Local / Ollama / LM Studio / Groq (<base_url>/models)
"""

from __future__ import annotations

import json
import hashlib
import logging
import os
import tempfile
import time
from pathlib import Path
from typing import Any

import httpx

from ..config import get_settings, is_real_secret

logger = logging.getLogger("hinoter.models")

MODELS_CACHE_TTL = 8 * 3600  # 8 horas

def _cache_path(provider: str) -> Path:
    return get_settings().data_path / f"{provider}_models_cache.json"


def _read_cache(provider: str, stale_ok: bool = False) -> dict[str, Any] | None:
    path = _cache_path(provider)
    if not path.exists():
        return None
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict) or not isinstance(raw.get("models"), list):
            return None
        cached_at = raw.get("cached_at", 0)
        if not stale_ok and (time.time() - cached_at) > MODELS_CACHE_TTL:
            return None
        return raw
    except (ValueError, TypeError, OSError) as exc:
        logger.warning("[models] cache inválido para %s: %s", provider, exc)
        return None


def _write_cache(provider: str, models: list[dict]) -> None:
    path = _cache_path(provider)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"cached_at": time.time(), "models": models}
    fd, tmp = tempfile.mkstemp(prefix=f"{provider}_models", suffix=".json", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, str(path))
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass


def _normalize_model(item: dict) -> dict | None:
    if not isinstance(item, dict):
        return None
    mid = item.get("id") or item.get("name") or item.get("model")
    if not mid:
        return None
    name = item.get("name") or item.get("id") or mid
    context = item.get("context_length") or item.get("context_window") or item.get("inputTokenLimit") or None
    try:
        context = int(context) if context is not None else None
    except (TypeError, ValueError):
        context = None

    pricing = item.get("pricing") if isinstance(item.get("pricing"), dict) else {}
    kep: dict[str, str] = {}
    for k in ("prompt", "completion", "request", "image", "input", "output", "web_search"):
        if k in pricing and isinstance(pricing[k], (str, int, float)):
            kep[k] = str(pricing[k])

    return {
        "id": str(mid).strip(),
        "name": str(name).strip(),
        "context": context,
        "pricing": kep,
    }


def _is_transcription_model(item: dict) -> bool:
    architecture = item.get("architecture") or {}
    if isinstance(architecture, dict):
        outputs = architecture.get("output_modalities") or []
        if "transcription" in outputs or str(architecture.get("modality", "")).endswith("->transcription"):
            return True
        if outputs:
            return False
    endpoints = item.get("endpoints") or []
    if any(str(endpoint).endswith("/audio/transcriptions") for endpoint in endpoints):
        return True
    mid = str(item.get("id") or item.get("name") or item.get("model") or "").lower()
    return not any(part in mid for part in ("tts", "realtime", "live-transcribe")) and any(part in mid for part in ("whisper", "transcrib", "speech-to-text", "asr", "parakeet", "sensevoice", "voxtral"))


async def fetch_models(
    provider: str | None = None,
    api_key: str | None = None,
    base_url: str | None = None,
    force: bool = False,
    purpose: str = "text",
) -> dict[str, Any]:
    """Busca a lista de modelos de forma inteligente para o provedor selecionado."""
    s = get_settings()
    llm_cfg = s.get_personal_llm_config()

    default_provider = (s.transcription_provider if s.transcription_provider != "local" else "openrouter") if purpose == "transcription" else llm_cfg["provider"]
    prov = (provider or default_provider or "openrouter").lower().strip()
    defaults = {
        "openrouter": (s.openrouter_api_key, s.openrouter_base_url or "https://openrouter.ai/api/v1"),
        "openai": (s.openai_api_key, "https://api.openai.com/v1"),
        "gemini": (s.gemini_api_key, "https://generativelanguage.googleapis.com/v1beta/openai"),
        "freellmapi": (s.freellmapi_api_key, s.freellmapi_base_url or "http://localhost:3001/v1"),
        "custom": ("", "http://localhost:11434/v1"),
        "groq": (s.groq_api_key, "https://api.groq.com/openai/v1"),
    }
    saved_key, saved_url = defaults.get(prov, ("", ""))
    if purpose == "transcription" and prov in ("openrouter", "openai", "groq", "custom"):
        cfg = s.get_effective_transcription_config(prov)
        saved_key, saved_url = cfg["api_key"], cfg["base_url"]
    elif purpose == "text" and prov in ("openrouter", "openai", "gemini", "freellmapi", "custom"):
        cfg = s.get_personal_llm_config(prov)
        saved_key, saved_url = cfg["api_key"], cfg["base_url"]
        if prov == "freellmapi":
            explicit_url = (base_url or "").strip()
            use_embedded = (
                explicit_url == "embedded://freellmapi/v1"
                or (not explicit_url and cfg.get("mode") == "embedded")
            )
            if use_embedded:
                from .freellmapi_router import router_service

                return {
                    "models": router_service.list_models(),
                    "source": "live",
                    "error": None,
                    "cached_at": time.time(),
                }
            if saved_url == "embedded://freellmapi/v1":
                saved_url = s.freellmapi_base_url or "http://localhost:3001/v1"
    key = (api_key or saved_key or "").strip()
    endpoint = (base_url or saved_url).strip().rstrip("/")
    if prov not in defaults:
        return {"models": [], "source": "none", "error": "Provedor não reconhecido.", "cached_at": None}
    if not endpoint:
        return {"models": [], "source": "none", "error": "Configure a URL base da API de áudio para listar seus modelos.", "cached_at": None}
    cache_key = prov + "_" + purpose + "_" + hashlib.sha256(f"{endpoint}\0{key}".encode()).hexdigest()[:24]

    # Se a chave não foi configurada ou for placeholder
    if not is_real_secret(key) and prov not in ("custom", "openrouter"):
        return {
            "models": [],
            "source": "none",
            "error": "Configure a chave deste provedor para listar os modelos disponíveis.",
            "cached_at": None,
        }

    # Se não forçar, checa cache
    if not force:
        cached = _read_cache(cache_key)
        if cached and cached.get("models"):
            return {
                "models": cached["models"],
                "source": "cache",
                "error": None,
                "cached_at": cached.get("cached_at"),
            }

    # Define URL de busca
    if prov == "openrouter":
        target_url = f"{endpoint or 'https://openrouter.ai/api/v1'}/models"
        headers = {"Authorization": f"Bearer {key}"} if is_real_secret(key) else {}
    elif prov == "openai":
        target_url = f"{endpoint or 'https://api.openai.com/v1'}/models"
        headers = {"Authorization": f"Bearer {key}"}
    elif prov == "gemini":
        target_url = f"{endpoint or 'https://generativelanguage.googleapis.com/v1beta/openai'}/models"
        headers = {"Authorization": f"Bearer {key}"}
    elif prov == "freellmapi":
        target_url = f"{endpoint or 'http://localhost:3001/v1'}/models?execution_status=ready"
        headers = {"Authorization": f"Bearer {key}"}
    else:  # custom / ollama / lm studio
        target_url = f"{endpoint or 'http://localhost:11434/v1'}/models"
        headers = {"Authorization": f"Bearer {key}"} if key else {}
    if purpose == "transcription" and prov == "openrouter":
        target_url += "?output_modalities=transcription"

    seen: dict[str, dict] = {}
    error = f"A API não retornou modelos de {'transcrição' if purpose == 'transcription' else 'texto'}. Confira o endpoint ou informe o ID do modelo manualmente."
    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            resp = await client.get(target_url, headers=headers)
            if resp.status_code == 200:
                data = resp.json()
                raw_list = (data.get("data") or data.get("models") or []) if isinstance(data, dict) else data
                if not isinstance(raw_list, list):
                    raise ValueError("Resposta da API não contém uma lista de modelos.")
                for item in raw_list:
                    norm = _normalize_model(item)
                    if norm:
                        if purpose == "transcription":
                            if not _is_transcription_model(item):
                                continue
                            seen[norm["id"]] = norm
                            continue
                        # Filtra modelos de embedding ou whisper se for listagem geral da OpenAI
                        mid_lower = norm["id"].lower()
                        if _is_transcription_model(item) or any(x in mid_lower for x in ("whisper", "transcrib", "realtime", "tts", "embedding", "dall-e", "moderation")):
                            continue
                        seen[norm["id"]] = norm
            else:
                logger.warning("[models] endpoint %s retornou status %d", target_url, resp.status_code)
                error = {
                    401: "Chave de API inválida ou expirada para este provedor.",
                    403: "A chave não tem permissão para listar modelos neste endpoint.",
                    404: "Endpoint de modelos não encontrado. Confira a URL base da API.",
                    429: "Limite de consultas da API atingido. Aguarde e tente novamente.",
                }.get(resp.status_code, f"A API de modelos respondeu HTTP {resp.status_code}. Tente novamente.")
    except httpx.TimeoutException:
        error = "A API demorou para responder. Confira a conexão e tente novamente."
    except Exception as exc:
        logger.warning("[models] falha ao buscar modelos ao vivo de %s: %s", target_url, exc)
        error = "Não foi possível consultar a API de modelos. Confira o endpoint e a conexão."

    if seen:
        models = sorted(seen.values(), key=lambda item: item["name"].casefold())
        try:
            _write_cache(cache_key, models)
        except OSError:
            logger.warning("[models] não foi possível persistir o cache")
        return {"models": models, "source": "live", "error": None, "cached_at": time.time()}

    # Se a busca falhar mas tivermos cache antigo ou presets
    stale = _read_cache(cache_key, stale_ok=True)
    if stale and stale.get("models"):
        return {
            "models": stale["models"],
            "source": "cache",
            "error": f"{error} Exibindo a última lista salva deste endpoint.",
            "cached_at": stale.get("cached_at"),
        }

    return {
        "models": [],
        "source": "none",
        "error": error,
        "cached_at": None,
    }
