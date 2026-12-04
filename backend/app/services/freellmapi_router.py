"""Roteador local estilo FreeLLMAPI embutido no dispositivo (Desktop e Android).

Executa no próprio servidor FastAPI do HiAnoter (zero Node.js, zero Docker, zero
chave obrigatória), agregando provedores gratuitos públicos sem chave com
failover automático em 429/5xx, cooldown por rota e estratégias de roteamento
compatíveis com a API REST do FreeLLMAPI (auto, auto:smart, auto:fast,
auto:balanced, auto:reliable, fusion ou ID de modelo específico).
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from dataclasses import dataclass
from typing import Any

import httpx

logger = logging.getLogger("hinoter.freellmapi")


@dataclass(frozen=True)
class KeylessRoute:
    """Uma rota pública compatível com OpenAI que funciona sem chave de API."""

    id: str
    provider: str
    provider_label: str
    base_url: str
    model: str
    display_name: str
    api_key: str = ""
    context: int = 32768
    smart_rank: int = 50
    fast_rank: int = 50
    balanced_rank: int = 50
    default_cooldown_s: float = 65.0
    timeout_s: float = 45.0
    min_max_tokens: int = 16
    is_reasoning: bool = False
    is_community_queue: bool = False


# Rotas públicas gratuitas verificadas que aceitam requisições anônimas (sem chave).
KEYLESS_ROUTES: tuple[KeylessRoute, ...] = (
    KeylessRoute(
        id="ovh/Meta-Llama-3_3-70B-Instruct",
        provider="ovh",
        provider_label="OVH AI Endpoints",
        base_url="https://oai.endpoints.kepler.ai.cloud.ovh.net/v1",
        model="Meta-Llama-3_3-70B-Instruct",
        display_name="OVH · Llama 3.3 70B Instruct",
        context=131072,
        smart_rank=10,
        fast_rank=30,
        balanced_rank=15,
        default_cooldown_s=65.0,
        timeout_s=50.0,
    ),
    KeylessRoute(
        id="llm7/default",
        provider="llm7",
        provider_label="LLM7.io",
        base_url="https://api.llm7.io/v1",
        model="default",
        display_name="LLM7 · Default (Mistral Nemo)",
        context=32768,
        smart_rank=35,
        fast_rank=10,
        balanced_rank=10,
        default_cooldown_s=15.0,
        timeout_s=45.0,
    ),
    KeylessRoute(
        id="ovh/Mistral-Small-3.2-24B-Instruct-2506",
        provider="ovh",
        provider_label="OVH AI Endpoints",
        base_url="https://oai.endpoints.kepler.ai.cloud.ovh.net/v1",
        model="Mistral-Small-3.2-24B-Instruct-2506",
        display_name="OVH · Mistral Small 3.2 24B",
        context=131072,
        smart_rank=25,
        fast_rank=15,
        balanced_rank=20,
        default_cooldown_s=65.0,
        timeout_s=45.0,
    ),
    KeylessRoute(
        id="kilo/kilo-auto/free",
        provider="kilo",
        provider_label="Kilo Gateway",
        base_url="https://api.kilo.ai/api/gateway/v1",
        model="kilo-auto/free",
        display_name="Kilo · Auto Free",
        context=131072,
        smart_rank=15,
        fast_rank=35,
        balanced_rank=25,
        default_cooldown_s=45.0,
        timeout_s=55.0,
        min_max_tokens=1024,
        is_reasoning=True,
    ),
    KeylessRoute(
        id="ovh/gpt-oss-120b",
        provider="ovh",
        provider_label="OVH AI Endpoints",
        base_url="https://oai.endpoints.kepler.ai.cloud.ovh.net/v1",
        model="gpt-oss-120b",
        display_name="OVH · GPT-OSS 120B",
        context=131072,
        smart_rank=20,
        fast_rank=55,
        balanced_rank=40,
        default_cooldown_s=65.0,
        timeout_s=60.0,
        min_max_tokens=1024,
        is_reasoning=True,
    ),
    KeylessRoute(
        id="llm7/gpt-oss:20b",
        provider="llm7",
        provider_label="LLM7.io",
        base_url="https://api.llm7.io/v1",
        model="gpt-oss:20b",
        display_name="LLM7 · GPT-OSS 20B",
        context=32768,
        smart_rank=45,
        fast_rank=45,
        balanced_rank=45,
        default_cooldown_s=15.0,
        timeout_s=50.0,
        min_max_tokens=1024,
        is_reasoning=True,
    ),
    KeylessRoute(
        id="aihorde/auto",
        provider="aihorde",
        provider_label="AI Horde (Comunidade)",
        base_url="https://oai.aihorde.net/v1",
        model="aihorde-auto",
        display_name="AI Horde · Fila Comunitária",
        api_key="0000000000",
        context=8192,
        smart_rank=90,
        fast_rank=95,
        balanced_rank=90,
        default_cooldown_s=45.0,
        timeout_s=95.0,
        min_max_tokens=64,
        is_community_queue=True,
    ),
)

ROUTER_MODEL_ENTRIES: tuple[dict[str, Any], ...] = (
    {"id": "auto", "name": "auto (Cadeia gratuita automática)", "context": 131072, "pricing": {"prompt": "0", "completion": "0"}},
    {"id": "auto:smart", "name": "auto:smart (Mais capaz)", "context": 131072, "pricing": {"prompt": "0", "completion": "0"}},
    {"id": "auto:fast", "name": "auto:fast (Mais rápido)", "context": 131072, "pricing": {"prompt": "0", "completion": "0"}},
    {"id": "auto:balanced", "name": "auto:balanced (Equilibrado)", "context": 131072, "pricing": {"prompt": "0", "completion": "0"}},
    {"id": "auto:reliable", "name": "auto:reliable (Mais estável)", "context": 131072, "pricing": {"prompt": "0", "completion": "0"}},
    {"id": "fusion", "name": "fusion (Multi-modelo paralelo)", "context": 131072, "pricing": {"prompt": "0", "completion": "0"}},
)


@dataclass
class _RouteHealth:
    successes: int = 0
    failures: int = 0
    cooldown_until: float = 0.0
    last_error: str = ""
    avg_latency_ms: float = 0.0
    last_used_at: float = 0.0

    def in_cooldown(self, now: float) -> bool:
        return now < self.cooldown_until

    def success_rate(self) -> float:
        total = self.successes + self.failures
        if total == 0:
            return 0.75
        return (self.successes + 1.0) / (total + 2.0)


_THINK_BLOCK_RE = re.compile(r"<think>[\s\S]*?</think>", re.IGNORECASE)
_RETRY_SECONDS_RE = re.compile(r"retry\s+in\s+(\d+(?:\.\d+)?)\s*s", re.IGNORECASE)


def _strip_thinking(text: str) -> str:
    cleaned = _THINK_BLOCK_RE.sub("", text or "")
    if "</think>" in cleaned:
        cleaned = cleaned.split("</think>")[-1]
    return cleaned.strip()


def _extract_choice_content(data: dict[str, Any]) -> str:
    choices = data.get("choices")
    if not isinstance(choices, list) or not choices:
        return ""
    choice = choices[0] or {}
    msg = choice.get("message") or {}
    raw = msg.get("content")
    if isinstance(raw, list):
        text = "".join(part.get("text", "") for part in raw if isinstance(part, dict))
    elif isinstance(raw, str):
        text = raw
    else:
        text = str(choice.get("text") or "")
    return _strip_thinking(text)


def _parse_retry_after(resp: httpx.Response, default_seconds: float) -> float:
    raw = resp.headers.get("retry-after")
    if raw:
        try:
            return max(2.0, min(300.0, float(raw.strip())))
        except ValueError:
            pass
    match = _RETRY_SECONDS_RE.search(resp.text or "")
    if match:
        try:
            return max(2.0, min(300.0, float(match.group(1)) + 1.0))
        except ValueError:
            pass
    return default_seconds


class EmbeddedFreeLLMRouter:
    """Roteador local sem dependências externas para Desktop e Android."""

    def __init__(self, routes: tuple[KeylessRoute, ...] = KEYLESS_ROUTES) -> None:
        self._routes: tuple[KeylessRoute, ...] = routes
        self._by_id: dict[str, KeylessRoute] = {r.id: r for r in routes}
        self._health: dict[str, _RouteHealth] = {r.id: _RouteHealth() for r in routes}
        self._aihorde_model_cache: tuple[str, float] | None = None
        self._active: bool = False

    @property
    def is_active(self) -> bool:
        return self._active

    def activate(self) -> None:
        if not self._active:
            self._active = True
            logger.info("[freellmapi] servidor local embutido ativado (%d rotas gratuitas)", len(self._routes))

    def deactivate(self) -> None:
        if self._active:
            self._active = False
            self.reset_health()
            logger.info("[freellmapi] servidor local embutido desativado")

    @staticmethod
    def should_activate_for_settings(settings: Any) -> bool:
        mode = (getattr(settings, "freellmapi_mode", "embedded") or "embedded").strip().lower()
        if mode != "embedded":
            return False
        effective = (
            getattr(settings, "default_llm_provider", "")
            or ("hianoter" if getattr(settings, "usage_mode", "own") == "sponsored" else getattr(settings, "llm_provider", "openrouter"))
        ).strip().lower()
        return effective == "freellmapi"

    def sync_with_settings(self, settings: Any) -> bool:
        if self.should_activate_for_settings(settings):
            self.activate()
        else:
            self.deactivate()
        return self._active

    def reset_health(self) -> None:
        self._health = {r.id: _RouteHealth() for r in self._routes}
        self._aihorde_model_cache = None

    def _ordered_routes(self, strategy: str, prefer_direct: bool = False) -> list[KeylessRoute]:
        strat = (strategy or "auto").strip().lower()
        is_router_strategy = strat in {
            "auto",
            "auto:smart",
            "auto:fast",
            "auto:balanced",
            "auto:reliable",
            "fusion",
        }
        if not is_router_strategy:
            if strat in self._by_id:
                return [self._by_id[strat]]
            # Permite informar o ID de modelo sem prefixo de provedor (ex.: Meta-Llama-3_3-70B-Instruct)
            for route in self._routes:
                if route.id.lower() == strat or route.model.lower() == strat:
                    return [route]

        now = time.monotonic()

        def sort_key(route: KeylessRoute) -> tuple:
            health = self._health[route.id]
            cooled = 1 if health.in_cooldown(now) else 0
            # Em probes curtos, prioriza modelos diretos sem raciocínio oculto
            reasoning_penalty = 1 if (prefer_direct and route.is_reasoning) else 0
            queue_penalty = 1 if route.is_community_queue else 0
            if strat == "auto:smart":
                primary = (route.smart_rank, route.balanced_rank)
            elif strat == "auto:fast":
                primary = (route.fast_rank, route.balanced_rank)
            elif strat == "auto:reliable":
                latency = health.avg_latency_ms if health.avg_latency_ms > 0 else 4000.0
                primary = (-health.success_rate(), latency, route.balanced_rank)
            else:  # auto | auto:balanced | fusion | fallback
                primary = (route.balanced_rank, route.smart_rank)
            cooldown_rem = max(0.0, health.cooldown_until - now) if cooled else 0.0
            return (cooled, queue_penalty, reasoning_penalty, primary, cooldown_rem)

        return sorted(self._routes, key=sort_key)

    async def _resolve_upstream_model(self, client: httpx.AsyncClient, route: KeylessRoute) -> str:
        if route.provider != "aihorde" or route.model != "aihorde-auto":
            return route.model
        now = time.monotonic()
        if self._aihorde_model_cache and (now - self._aihorde_model_cache[1]) < 300.0:
            return self._aihorde_model_cache[0]
        headers = {"Authorization": f"Bearer {route.api_key}"} if route.api_key else {}
        resp = await client.get(f"{route.base_url}/models", headers=headers, timeout=10.0)
        resp.raise_for_status()
        payload = resp.json()
        items = payload.get("data") if isinstance(payload, dict) else payload
        if isinstance(items, list):
            for item in items:
                mid = item.get("id") if isinstance(item, dict) else None
                if mid:
                    self._aihorde_model_cache = (str(mid), now)
                    return str(mid)
        raise RuntimeError("AI Horde não retornou nenhum worker disponível no momento.")

    async def _call_single_route(
        self,
        route: KeylessRoute,
        messages: list[dict[str, Any]],
        *,
        temperature: float = 0.2,
        max_tokens: int = 4096,
        timeout: float | None = None,
    ) -> dict[str, Any]:
        health = self._health[route.id]
        started = time.monotonic()
        effective_timeout = min(timeout, route.timeout_s) if timeout else route.timeout_s
        effective_max_tokens = max(max_tokens, route.min_max_tokens)
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if route.api_key:
            headers["Authorization"] = f"Bearer {route.api_key}"

        async with httpx.AsyncClient(timeout=effective_timeout, follow_redirects=True) as client:
            upstream_model = await self._resolve_upstream_model(client, route)
            payload: dict[str, Any] = {
                "model": upstream_model,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": effective_max_tokens,
                "stream": False,
            }
            resp = await client.post(
                f"{route.base_url.rstrip('/')}/chat/completions",
                headers=headers,
                json=payload,
            )

        elapsed_ms = (time.monotonic() - started) * 1000.0
        now = time.monotonic()
        health.last_used_at = now

        if resp.status_code == 429:
            cooldown = _parse_retry_after(resp, route.default_cooldown_s)
            health.failures += 1
            health.cooldown_until = now + cooldown
            health.last_error = f"HTTP 429 (cooldown {int(cooldown)}s)"
            raise httpx.HTTPStatusError(
                f"HTTP 429 em {route.id}", request=resp.request, response=resp
            )

        if resp.status_code >= 400:
            health.failures += 1
            health.cooldown_until = now + (30.0 if resp.status_code >= 500 else 120.0)
            health.last_error = f"HTTP {resp.status_code}"
            raise httpx.HTTPStatusError(
                f"HTTP {resp.status_code} em {route.id}", request=resp.request, response=resp
            )

        data = resp.json()
        content = _extract_choice_content(data)
        if not content:
            health.failures += 1
            health.cooldown_until = now + 20.0
            health.last_error = "Resposta vazia do modelo"
            raise RuntimeError(f"Resposta vazia em {route.id}")

        health.successes += 1
        health.cooldown_until = 0.0
        health.last_error = ""
        health.avg_latency_ms = (
            elapsed_ms
            if health.avg_latency_ms <= 0
            else (health.avg_latency_ms * 0.7 + elapsed_ms * 0.3)
        )

        usage = data.get("usage") if isinstance(data.get("usage"), dict) else {}
        return {
            "id": str(data.get("id") or f"freellmapi-{uuid.uuid4().hex[:16]}"),
            "object": "chat.completion",
            "created": int(data.get("created") or time.time()),
            "model": str(data.get("model") or upstream_model),
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": content},
                    "finish_reason": ((data.get("choices") or [{}])[0] or {}).get("finish_reason") or "stop",
                }
            ],
            "usage": {
                "prompt_tokens": int(usage.get("prompt_tokens") or 0),
                "completion_tokens": int(usage.get("completion_tokens") or 0),
                "total_tokens": int(usage.get("total_tokens") or 0),
            },
            "freellmapi": {
                "route_id": route.id,
                "provider": route.provider,
                "provider_label": route.provider_label,
                "upstream_model": str(data.get("model") or upstream_model),
                "latency_ms": round(elapsed_ms, 1),
            },
        }

    async def _run_fusion(
        self,
        candidates: list[KeylessRoute],
        messages: list[dict[str, Any]],
        *,
        temperature: float,
        max_tokens: int,
        timeout: float | None,
    ) -> dict[str, Any]:
        """Consulta 2 provedores distintos em paralelo e escolhe/consolida a melhor resposta."""
        selected: list[KeylessRoute] = []
        seen_providers: set[str] = set()
        now = time.monotonic()
        for route in candidates:
            if route.is_community_queue or self._health[route.id].in_cooldown(now):
                continue
            if route.provider not in seen_providers:
                selected.append(route)
                seen_providers.add(route.provider)
            if len(selected) == 2:
                break
        if len(selected) < 2:
            return await self.chat_completion(
                messages, model="auto:smart", temperature=temperature, max_tokens=max_tokens, timeout=timeout
            )

        results = await asyncio.gather(
            *(
                self._call_single_route(
                    r, messages, temperature=temperature, max_tokens=max_tokens, timeout=timeout
                )
                for r in selected
            ),
            return_exceptions=True,
        )
        ok_responses = [res for res in results if isinstance(res, dict)]
        if not ok_responses:
            return await self.chat_completion(
                messages, model="auto:smart", temperature=temperature, max_tokens=max_tokens, timeout=timeout
            )
        # Escolhe a resposta mais completa entre as bem-sucedidas
        best = max(
            ok_responses,
            key=lambda item: len(item["choices"][0]["message"]["content"]),
        )
        best["freellmapi"]["strategy"] = "fusion"
        best["freellmapi"]["candidates_succeeded"] = len(ok_responses)
        return best

    async def chat_completion(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str = "auto",
        temperature: float = 0.2,
        max_tokens: int = 4096,
        timeout: float | None = None,
        prefer_direct: bool = False,
        include_community: bool = True,
    ) -> dict[str, Any]:
        """Executa chat completion com failover automático entre rotas gratuitas sem chave."""
        strategy = (model or "auto").strip()
        candidates = self._ordered_routes(strategy, prefer_direct=prefer_direct)
        if not include_community:
            candidates = [r for r in candidates if not r.is_community_queue] or candidates

        if strategy.lower() == "fusion":
            return await self._run_fusion(
                candidates, messages, temperature=temperature, max_tokens=max_tokens, timeout=timeout
            )

        errors: list[str] = []
        attempts = 0
        for route in candidates:
            attempts += 1
            try:
                result = await self._call_single_route(
                    route,
                    messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    timeout=timeout,
                )
                result["freellmapi"]["strategy"] = strategy
                result["freellmapi"]["attempts"] = attempts
                return result
            except Exception as exc:  # noqa: BLE001
                logger.warning("[freellmapi] falha em %s: %s", route.id, exc)
                errors.append(f"{route.id}: {exc}")

        summary = "; ".join(errors[:3])
        raise RuntimeError(
            "Todas as rotas gratuitas do roteador FreeLLMAPI local estão temporariamente ocupadas ou sem resposta. "
            f"Aguarde alguns segundos e tente novamente. ({summary})"
        )

    async def probe(self, model: str = "auto") -> tuple[bool, str]:
        """Valida o roteador local embutido com uma chamada curta sem exigir chave."""
        try:
            res = await self.chat_completion(
                [{"role": "user", "content": "Responda apenas OK."}],
                model=model or "auto",
                temperature=0.0,
                max_tokens=64,
                timeout=14.0,
                prefer_direct=True,
                include_community=False,
            )
            meta = res.get("freellmapi") or {}
            provider_label = meta.get("provider_label") or meta.get("provider") or "FreeLLMAPI"
            upstream_model = meta.get("upstream_model") or res.get("model") or model
            latency_ms = float(meta.get("latency_ms") or 0.0)
            return (
                True,
                f"Roteador FreeLLMAPI local ativo ({provider_label} · {upstream_model} em {latency_ms / 1000.0:.1f}s).",
            )
        except Exception as exc:  # noqa: BLE001
            return False, str(exc)

    def list_models(self) -> list[dict[str, Any]]:
        """Lista estratégias de roteamento e rotas gratuitas embutidas no formato OpenAI/FreeLLMAPI."""
        models: list[dict[str, Any]] = [dict(item) for item in ROUTER_MODEL_ENTRIES]
        for route in self._routes:
            models.append(
                {
                    "id": route.id,
                    "name": route.display_name,
                    "context": route.context,
                    "pricing": {"prompt": "0", "completion": "0"},
                }
            )
        return models

    def get_status(self) -> dict[str, Any]:
        """Retorna estado atual do roteador embutido (rotas prontas, cooldown e latência)."""
        now = time.monotonic()
        routes_info: list[dict[str, Any]] = []
        healthy_count = 0
        for route in self._routes:
            health = self._health[route.id]
            cooldown_s = max(0, int(round(health.cooldown_until - now))) if health.in_cooldown(now) else 0
            healthy = cooldown_s == 0
            if healthy:
                healthy_count += 1
            routes_info.append(
                {
                    "id": route.id,
                    "provider": route.provider,
                    "provider_label": route.provider_label,
                    "display_name": route.display_name,
                    "healthy": healthy,
                    "cooldown_seconds": cooldown_s,
                    "successes": health.successes,
                    "failures": health.failures,
                    "avg_latency_ms": round(health.avg_latency_ms, 1) if health.avg_latency_ms > 0 else None,
                    "last_error": health.last_error or None,
                    "keyless": True,
                }
            )
        return {
            "active": self._active,
            "mode": "embedded",
            "local_endpoint": "/api/freellmapi/v1",
            "healthy_routes": healthy_count,
            "total_routes": len(self._routes),
            "providers": sorted({r.provider_label for r in self._routes}),
            "routes": routes_info if self._active else [],
        }


router_service = EmbeddedFreeLLMRouter()
