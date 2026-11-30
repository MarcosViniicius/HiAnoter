"""Webhooks de integração — POST JSON assinado ao concluir/falhar jobs.

Desligado por padrão (basta `webhook_url` vazio). Nunca derruba o pipeline:
na falha de entrega apenas registra em log.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json
import logging
from typing import Any

import httpx

from ..config import get_settings

logger = logging.getLogger("hinoter.webhooks")

# Eventos que disparam webhook (progress é ruidoso demais e fica de fora).
WEBHOOK_EVENTS = frozenset({"done", "error", "notion_updated", "deleted"})

DEFAULT_TIMEOUT = 10.0


def build_payload(recording_id: str, event: str, data: dict[str, Any] | None = None) -> dict[str, Any]:
    body = dict(data or {})
    body.pop("id", None)  # o id vai em campo próprio
    return {
        "source": "hianoter-lite",
        "event": event,
        "recording_id": recording_id,
        "timestamp": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "data": body,
    }


def sign_body(body_bytes: bytes, secret: str) -> str:
    """Assinatura HMAC-SHA256 no padrão `sha256=<hex>`."""
    digest = hmac.new(secret.encode("utf-8"), body_bytes, hashlib.sha256).hexdigest()
    return f"sha256={digest}"


async def send_webhook(
    url: str,
    payload: dict[str, Any],
    secret: str | None = None,
    *,
    client: httpx.AsyncClient | None = None,
) -> bool:
    """Envia o webhook. Retorna True em 2xx. `client` é injetável nos testes."""
    if not url:
        return False
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "HiAnoter-Lite/webhook",
        "X-HiAnoter-Event": str(payload.get("event", "")),
    }
    if secret:
        headers["X-HiAnoter-Signature"] = sign_body(body, secret)

    owns_client = client is None
    http = client or httpx.AsyncClient(timeout=DEFAULT_TIMEOUT)
    try:
        resp = await http.post(url, content=body, headers=headers)
        ok = 200 <= resp.status_code < 300
        if not ok:
            logger.warning("[webhook] %s respondeu HTTP %s", url, resp.status_code)
        return ok
    except Exception as exc:  # noqa: BLE001
        logger.warning("[webhook] falha ao entregar em %s: %s", url, exc)
        return False
    finally:
        if owns_client:
            await http.aclose()


def schedule_webhook(recording_id: str, event: str, data: dict[str, Any] | None = None) -> None:
    """Agenda (fire-and-forget) o webhook do evento, se configurado. Requer loop ativo."""
    if event not in WEBHOOK_EVENTS:
        return
    try:
        s = get_settings()
        url = (s.webhook_url or "").strip()
        if not url:
            return
        secret = (s.webhook_secret or "").strip() or None
        payload = build_payload(recording_id, event, data)

        import asyncio

        asyncio.create_task(send_webhook(url, payload, secret))
    except Exception:  # noqa: BLE001
        logger.debug("[webhook] não foi possível agendar para %s/%s", recording_id, event, exc_info=True)
