"""Rotas de gestão de armazenamento."""

from __future__ import annotations

import logging

from fastapi import APIRouter
from pydantic import BaseModel

from ..config import get_settings
from ..services import storage

logger = logging.getLogger("hinoter.storage.routes")

router = APIRouter(prefix="/api/storage", tags=["storage"])


class CompactRequest(BaseModel):
    target_format: str | None = None  # flac | opus | wav
    remove_orphan_docs: bool = True
    clean_temp: bool = True


@router.get("/usage")
async def storage_usage() -> dict:
    return storage.usage()


@router.post("/compact")
async def storage_compact(payload: CompactRequest | None = None) -> dict:
    return await storage.compact(
        target_format=(payload.target_format if payload else None),
        remove_orphan_docs=(payload.remove_orphan_docs if payload else True),
        clean_temp=(payload.clean_temp if payload else True),
    )


@router.post("/evict-models")
async def storage_evict_models(retention_days: int | None = None) -> dict:
    from ..services import model_cache

    return await model_cache.evict_unused(retention_days=retention_days)


@router.get("/models")
async def storage_models() -> dict:
    """Modelos presentes em disco com uso/última utilização."""
    from ..services import model_cache

    usage = model_cache.load_usage()
    items = []
    for key, path in model_cache.discover().items():
        size = path.stat().st_size if path.is_file() else None
        if size is None:
            size = sum(
                (p.stat().st_size for p in path.rglob("*") if p.is_file()),
            )
        items.append(
            {
                "key": key,
                "bytes": size,
                "last_used": usage.get(key),
            }
        )
    return {"models": items, "retention_days": get_settings().model_retention_days}
