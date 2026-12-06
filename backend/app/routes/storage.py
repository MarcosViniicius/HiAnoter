"""Rotas de gestão de armazenamento."""

from __future__ import annotations

import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from ..config import get_settings
from ..services import audio_files, storage

logger = logging.getLogger("hinoter.storage.routes")

router = APIRouter(prefix="/api/storage", tags=["storage"])


class CompactRequest(BaseModel):
    target_format: str | None = None  # flac | opus | wav | m4a
    remove_orphan_docs: bool = True
    clean_temp: bool = True


@router.get("/usage")
def storage_usage() -> dict:
    return storage.usage()


@router.get("/audio-formats")
def storage_audio_formats() -> dict:
    return {"download_formats": audio_files.download_formats(), "storage_formats": audio_files.storage_formats()}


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

    return {"models": await model_cache.list_models(), "retention_days": get_settings().model_retention_days}


@router.delete("/models/{key}")
async def remove_storage_model(key: str) -> dict:
    from ..services import model_cache

    try:
        return await model_cache.remove_model(key)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Modelo local não encontrado.") from exc
    except model_cache.ModelInUse as exc:
        raise HTTPException(status_code=409, detail="Este modelo está sendo usado. Altere o modelo ativo ou aguarde as transcrições.") from exc
    except OSError as exc:
        logger.warning("Falha ao remover o modelo local %s: %s", key, exc)
        raise HTTPException(status_code=500, detail="Não foi possível remover o modelo local.") from exc
