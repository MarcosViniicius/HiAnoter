"""Bounded, independent checks of audio, transcription settings and the LLM connection."""
from __future__ import annotations

import asyncio
import logging
import os
from urllib.parse import urlparse

import httpx

from ..config import Settings, get_settings, is_real_secret
from .ffmpeg import ffmpeg_available

logger = logging.getLogger("hinoter.diagnostics")
CHECK_TIMEOUT = 20.0


def _http_detail(response: httpx.Response, api_key: str) -> str:
    reasons = {400: "Requisição rejeitada pelo modelo.", 401: "Chave inválida ou expirada.",
               402: "Verifique o saldo ou limite de gastos do provedor.", 403: "Sem permissão para acessar este modelo.",
               404: "Modelo ou endpoint não encontrado. Confira o ID e a URL base.",
               429: "Limite de requisições atingido. Aguarde e tente novamente."}
    detail = reasons.get(response.status_code, "O provedor não conseguiu concluir o teste. Tente novamente.")
    try:
        data = response.json()
        error = (data.get("error") or data.get("detail")) if isinstance(data, dict) else None
        message = error.get("message") if isinstance(error, dict) else error
        if isinstance(message, str) and message.strip():
            detail += " " + message.strip()
    except ValueError:
        pass
    if api_key:
        detail = detail.replace(api_key, "[oculto]")
    return f"HTTP {response.status_code}: {detail[:300]}"


async def _ping_llm(base_url: str, api_key: str, model: str, timeout: float = 12.0) -> tuple[bool, str]:
    """A small chat request checks credentials and model; the caller bounds total elapsed time."""
    token_field = "max_completion_tokens" if urlparse(base_url).hostname == "api.openai.com" else "max_tokens"
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    payload = {"model": model, "messages": [{"role": "user", "content": "Responda apenas OK."}], token_field: 64, "stream": False}
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(f"{base_url.rstrip('/')}/chat/completions", headers=headers, json=payload)
            alternative = "max_tokens" if token_field == "max_completion_tokens" else "max_completion_tokens"
            if response.status_code in (400, 422) and token_field in response.text and alternative in response.text:
                payload[alternative] = payload.pop(token_field)
                response = await client.post(f"{base_url.rstrip('/')}/chat/completions", headers=headers, json=payload)
        if not 200 <= response.status_code < 300:
            return False, _http_detail(response, api_key)
        data = response.json()
        if not isinstance(data, dict) or not isinstance(data.get("choices"), list) or not data["choices"]:
            return False, "O endpoint não retornou uma resposta de chat válida. Confira a URL base."
        return True, f"O modelo {model} aceitou a chamada de teste."
    except httpx.TimeoutException:
        return False, "A IA demorou para responder. Tente novamente ou confira o provedor e o modelo."
    except httpx.ConnectError:
        return False, "Não foi possível conectar ao provedor. Confira a URL base e a conexão."
    except (httpx.HTTPError, ValueError):
        return False, "A API retornou uma resposta inválida ou houve falha de comunicação. Confira o endpoint."


async def _check_audio(_settings: Settings) -> tuple[bool, str]:
    from .. import platform

    available = await asyncio.to_thread(ffmpeg_available)
    return platform.media_backend_diagnostic(available)


async def _check_transcription(settings: Settings) -> tuple[bool, str]:
    try:
        cfg = settings.get_effective_transcription_config()
    except ValueError as exc:
        return False, str(exc)
    provider = cfg["provider"]
    if provider != "local":
        if not cfg["base_url"] or not cfg["model"]:
            return False, "Configure a URL base e o modelo da API de transcrição."
        if provider not in ("custom", "hianoter") and not is_real_secret(cfg["api_key"]):
            return False, f"Configure uma chave válida para {provider}."
        if provider == "hianoter":
            return True, "API do HiAnoter configurada para transcrição. Este teste não envia áudio."
        return True, f"Configuração presente: {provider} · {cfg['model']}. Este teste não envia áudio."
    from .. import device as device_mod
    info = await asyncio.to_thread(device_mod.get_current)
    return True, f"Motor {info.engine} · modelo {settings.whisper_model}. O download, se necessário, ocorre na primeira transcrição."


async def _check_llm(settings: Settings) -> tuple[bool, str]:
    try:
        cfg = settings.get_effective_llm_config()
    except ValueError as exc:
        return False, str(exc)
    if cfg["provider"] == "freellmapi" and cfg.get("mode") == "embedded":
        from .freellmapi_router import router_service

        return await router_service.probe(cfg["model"])
    if cfg["provider"] not in ("custom", "hianoter") and not is_real_secret(cfg["api_key"]):
        return False, f"Configure a chave da IA de resumo/chat ({cfg['provider']})."
    ok, detail = await _ping_llm(cfg["base_url"], cfg["api_key"], cfg["model"])
    if cfg["provider"] == "hianoter":
        detail = "A API do HiAnoter aceitou a chamada de teste." if ok else "A API do HiAnoter não concluiu o teste. Tente novamente mais tarde."
    return ok, detail


async def run_diagnostics(settings: Settings | None = None) -> dict:
    snapshot = settings if settings is not None else await asyncio.to_thread(get_settings)

    async def check(check_id: str, label: str, operation) -> dict:
        try:
            ok, detail = await asyncio.wait_for(operation(snapshot), timeout=CHECK_TIMEOUT)
        except asyncio.TimeoutError:
            ok, detail = False, "Tempo limite atingido nesta verificação. Confira a conexão e tente novamente."
        except Exception as exc:
            logger.warning("[diagnostics] falha na verificação %s (%s)", check_id, type(exc).__name__)
            ok, detail = False, "Não foi possível concluir esta verificação. Revise as configurações e tente novamente."
        for key in (snapshot.llm_api_key, snapshot.openrouter_api_key, snapshot.openai_api_key, snapshot.groq_api_key, snapshot.gemini_api_key, snapshot.freellmapi_api_key, snapshot.custom_transcription_api_key, snapshot.custom_llm_api_key):
            if key:
                detail = detail.replace(key, "[oculto]")
        return {"id": check_id, "label": label, "ok": ok, "detail": detail}

    checks = await asyncio.gather(
        check("ffmpeg", "Conversão de áudio", _check_audio),
        check("transcription", "Configuração da transcrição", _check_transcription),
        check("llm", "Conexão com a IA de resumo/chat", _check_llm),
    )
    return {"ok": all(item["ok"] for item in checks), "checks": checks}
