"""Jobs de resumo e mapa mental em segundo plano.

Centraliza a lógica usada tanto pelas rotas HTTP quanto pelo pipeline
(auto-resumo ao terminar a transcrição), evitando duplicação.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from sqlalchemy import select

from ..config import get_settings
from ..database import async_session
from ..events import hub
from ..models import Recording, RecordingStatus, SummaryVersion, new_id
from .document_processors.vision import snapshot_document
from .summarize import (
    generate_standalone_mindmap,
    summarize_materials,
    summarize_transcript,
)

logger = logging.getLogger("hinoter.summary_job")

# Tarefas de resumo em andamento (permite cancelar)
_running: dict[str, asyncio.Task] = {}
_mindmaps: dict[str, asyncio.Task] = {}


def is_mindmap_running(recording_id: str) -> bool:
    task = _mindmaps.get(recording_id)
    return bool(task and not task.done())


def start_mindmap_job(recording_id: str, **kwargs: Any) -> asyncio.Task:
    if is_mindmap_running(recording_id):
        return _mindmaps[recording_id]
    task = asyncio.create_task(run_mindmap_job(recording_id, **kwargs))
    _mindmaps[recording_id] = task
    task.add_done_callback(lambda done, rid=recording_id: _mindmaps.pop(rid, None) if _mindmaps.get(rid) is done else None)
    return task


def start_summary_job(recording_id: str, **kwargs: Any) -> asyncio.Task:
    """Agenda o resumo em background e registra a tarefa (cancelável)."""
    if is_running(recording_id):
        return _running[recording_id]
    task = asyncio.create_task(run_summary_job(recording_id, **kwargs))
    _running[recording_id] = task
    task.add_done_callback(lambda done, rid=recording_id: _running.pop(rid, None) if _running.get(rid) is done else None)
    return task


def is_running(recording_id: str) -> bool:
    task = _running.get(recording_id)
    return bool(task and not task.done())


async def _publish(recording_id: str, event: str, data: dict | None = None) -> None:
    payload: dict[str, Any] = {"id": recording_id}
    if data:
        payload.update(data)
    await hub.publish(recording_id, event, payload)


async def cancel_summary(recording_id: str) -> bool:
    """Cancela o resumo em andamento (se houver) e devolve ao estado concluído."""
    task = _running.get(recording_id)
    if not task or task.done():
        return False
    task.cancel()
    async with async_session() as db:
        rec = await db.get(Recording, recording_id)
        if rec is not None:
            rec.status = RecordingStatus.COMPLETED.value
            rec.summary_error_message = "Geração do resumo cancelada."
            await db.commit()
            await _publish(recording_id, "error", {
                "title": rec.title,
                "status": RecordingStatus.COMPLETED.value,
                "summary_error_message": "Geração do resumo cancelada.",
            })
    logger.info("[summary_job] resumo cancelado pelo usuário: %s", recording_id)
    return True


async def run_summary_job(
    recording_id: str,
    *,
    style: str,
    transcription_version_id: str | None,
    docs_snapshot: list[dict],
    raw_text_snapshot: str,
    segments_snapshot: list[dict] | None,
    additional_instructions: str | None,
    is_materials_only: bool,
    llm_provider: str | None = None,
) -> None:
    """Executa o LLM e persiste a SummaryVersion. Erros degradam para COMPLETED."""
    async with async_session() as db:
        rec = await db.get(Recording, recording_id)
        if rec is None:
            return
        res = await db.execute(
            select(SummaryVersion).where(SummaryVersion.recording_id == recording_id)
        )
        next_version = len(res.scalars().all()) + 1
        try:
            if is_materials_only:
                result = await summarize_materials(
                    docs_snapshot,
                    style=style,
                    title=rec.title,
                    additional_instructions=additional_instructions,
                    llm_provider=llm_provider,
                )
            else:
                result = await summarize_transcript(
                    raw_text_snapshot,
                    segments_snapshot or [],
                    style=style,
                    context_docs=docs_snapshot,
                    additional_instructions=additional_instructions,
                    llm_provider=llm_provider,
                )
            effective = None
            if not result.get("generation_model") or not result.get("generation_provider"):
                effective = get_settings().get_effective_llm_config(llm_provider)
            sv_id = new_id()
            db.add(
                SummaryVersion(
                    id=sv_id,
                    recording_id=recording_id,
                    transcription_version_id=transcription_version_id,
                    version_number=next_version,
                    style=style,
                    model_name=result.get("generation_model") or effective["model"],
                    provider=result.get("generation_provider") or effective["provider"],
                    summary_markdown=result["summary_markdown"],
                    mindmap_json=result.get("mindmap_json"),
                    action_items=result["action_items"],
                    llm_cost_usd=result["llm_cost_usd"],
                    context_docs_count=len(docs_snapshot),
                    status="COMPLETED",
                )
            )
            rec.summary_markdown = result["summary_markdown"]
            rec.action_items = result["action_items"]
            rec.llm_cost_usd = result["llm_cost_usd"]
            if result.get("icon"):
                rec.icon = result["icon"]
            if result.get("mindmap_json"):
                rec.mindmap_json = result["mindmap_json"]
            rec.active_summary_id = sv_id
            rec.status = RecordingStatus.COMPLETED.value
            rec.summary_error_message = None
            await db.commit()
            logger.info("[summary_job] resumo v%d gerado para %s", next_version, recording_id)
            await _publish(recording_id, "done", {
                "title": rec.title,
                "status": RecordingStatus.COMPLETED.value,
                "summary_updated": True,
                "active_summary_id": sv_id,
                "summary_version": next_version,
            })
        except Exception as exc:  # noqa: BLE001
            logger.warning("[summary_job] falha no resumo de %s: %s", recording_id, exc)
            rec.status = RecordingStatus.COMPLETED.value
            rec.summary_error_message = str(exc)
            await db.commit()
            await _publish(recording_id, "error", {
                "title": rec.title,
                "status": RecordingStatus.COMPLETED.value,
                "summary_error_message": str(exc),
            })


async def gather_and_run_summary(
    recording_id: str, *, style: str | None = None, llm_provider: str | None = None,
) -> None:
    """Coleta transcrição+documentos e roda o resumo (usado pelo auto-resumo do pipeline)."""
    async with async_session() as db:
        rec = await db.get(Recording, recording_id)
        if rec is None:
            return
        if rec.status in (RecordingStatus.TRANSCRIBING.value, RecordingStatus.SUMMARIZING.value):
            return

        tv_id = rec.active_transcription_id
        raw_text = ""
        segments: list[dict] = []
        if tv_id:
            from ..models import TranscriptionVersion

            tv = await db.get(TranscriptionVersion, tv_id)
            if tv is not None:
                raw_text = tv.raw_transcript or ""
                segments = tv.transcript_segments or []
        if not raw_text:
            raw_text = rec.raw_transcript or ""
            segments = rec.transcript_segments or []

        docs = [snapshot_document(doc) for doc in rec.documents]
        is_materials_only = rec.execution_mode == "MATERIALS" or (
            not raw_text.strip() and bool(docs)
        )
        if not raw_text.strip() and not is_materials_only:
            return

        style_upper = (style or rec.summary_style or "ABSTRACT").upper()
        rec.summary_style = style_upper
        rec.status = RecordingStatus.SUMMARIZING.value
        rec.summary_error_message = None
        await db.commit()
        await _publish(recording_id, "progress", {
            "title": rec.title,
            "status": RecordingStatus.SUMMARIZING.value,
            "progress_pct": 100,
            "summary_style": style_upper,
            "auto_summary": True,
        })

    task = start_summary_job(
        recording_id,
        style=style_upper,
        transcription_version_id=tv_id,
        docs_snapshot=docs,
        raw_text_snapshot=raw_text,
        segments_snapshot=segments,
        additional_instructions=None,
        is_materials_only=is_materials_only,
        llm_provider=llm_provider,
    )
    await task


async def run_mindmap_job(
    recording_id: str,
    *,
    source_text: str,
    docs_context: list[dict],
    title: str,
    llm_provider: str | None = None,
) -> None:
    """Gera o mapa mental dedicado e persiste em background."""
    async with async_session() as db:
        try:
            res = await generate_standalone_mindmap(source_text, context_docs=docs_context, llm_provider=llm_provider)
            rec = await db.get(Recording, recording_id)
            if rec is None:
                return
            rec.mindmap_json = res["mindmap_json"]
            if res.get("llm_cost_usd"):
                rec.llm_cost_usd = (rec.llm_cost_usd or 0.0) + res["llm_cost_usd"]
            await db.commit()
            logger.info("[summary_job] mapa mental gerado para %s", recording_id)
            await _publish(recording_id, "done", {
                "title": title,
                "mindmap_updated": True,
                "mindmap_generating": False,
            })
        except Exception as exc:  # noqa: BLE001
            logger.warning("[summary_job] falha no mapa mental de %s: %s", recording_id, exc)
            await _publish(recording_id, "error", {
                "title": title,
                "mindmap_error": str(exc),
                "mindmap_generating": False,
            })
