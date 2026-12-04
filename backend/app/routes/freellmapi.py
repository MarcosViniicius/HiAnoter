"""Rotas locais compatíveis com FreeLLMAPI (/api/freellmapi/v1/*) embutidas no dispositivo."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..config import get_settings
from ..services.freellmapi_router import router_service

router = APIRouter(prefix="/api/freellmapi", tags=["freellmapi"])

_INACTIVE_DETAIL = (
    "O servidor local FreeLLMAPI está inativo. "
    "Selecione FreeLLMAPI (Embutido) como provedor de IA para ativá-lo."
)


def _require_active() -> None:
    router_service.sync_with_settings(get_settings())
    if not router_service.is_active:
        raise HTTPException(status_code=503, detail=_INACTIVE_DETAIL)


class ChatMessageIn(BaseModel):
    role: str
    content: Any


class ChatCompletionRequest(BaseModel):
    model: str = "auto"
    messages: list[ChatMessageIn] = Field(min_length=1)
    temperature: float = 0.2
    max_tokens: int = 4096
    stream: bool = False


@router.get("/status")
async def freellmapi_status() -> dict[str, Any]:
    """Estado ao vivo do roteador FreeLLMAPI embutido neste dispositivo."""
    router_service.sync_with_settings(get_settings())
    return router_service.get_status()


@router.get("/v1/models")
async def freellmapi_models(execution_status: str | None = None) -> dict[str, Any]:
    """Catálogo OpenAI/FreeLLMAPI compatível com /v1/models?execution_status=ready."""
    _ = execution_status
    _require_active()
    models = router_service.list_models()
    return {
        "object": "list",
        "data": [
            {
                "id": item["id"],
                "name": item["name"],
                "object": "model",
                "owned_by": "freellmapi-embedded",
                "context_length": item.get("context"),
                "pricing": item.get("pricing") or {},
            }
            for item in models
        ],
    }


@router.post("/v1/chat/completions")
async def freellmapi_chat_completions(body: ChatCompletionRequest) -> dict[str, Any]:
    """Endpoint OpenAI-compatível executado localmente pelo roteador embutido."""
    _require_active()
    if body.stream:
        raise HTTPException(
            status_code=400,
            detail="O roteador embutido do HiAnoter suporta apenas respostas completas (stream=false).",
        )
    try:
        return await router_service.chat_completion(
            [{"role": m.role, "content": m.content} for m in body.messages],
            model=body.model,
            temperature=body.temperature,
            max_tokens=body.max_tokens,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
