import asyncio
import datetime as dt
import json
import logging
import mimetypes
import os
import re
import shutil
from collections.abc import Iterator
from html import escape
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, TypeAdapter, ValidationError
from sqlalchemy import delete, desc, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError

from .. import device as device_mod
from ..config import get_settings
from ..database import async_session, get_db
from ..events import hub
from ..models import (
    NotionExportStatus,
    Project,
    Recording,
    RecordingChatMessage,
    RecordingDocument,
    RecordingStatus,
    SummaryStyle,
    SummaryVersion,
    TranscriptionVersion,
    default_title,
    new_id,
)
from ..queue import queue
from ..schemas import (
    AudioLlmProvider,
    ChatMessageOut,
    ChatRequest,
    ChatResponse,
    CreateMaterialsSessionRequest,
    DocumentCreate,
    GenerationRequest,
    HistoryResponse,
    MaterialItemInput,
    ProcessRequest,
    RecordingDetail,
    RecordingDocumentOut,
    RecordingListItem,
    SelectVersionRequest,
    SummarizeRequest,
    SummaryVersionOut,
    TranscribeRequest,
    TranscriptionVersionOut,
    UploadResponse,
)
from ..services.extractors import (
    estimate_tokens,
    extract_text_from_document,
    fetch_url_content,
)
from ..services.document_processors import process_universal_document
from ..services.document_processors.vision import IMAGE_EXTENSIONS, document_asset_root, snapshot_document
from ..services.notion import NotionConfigError, NotionExportError, export_to_notion
from ..services.summarize import (
    chat_with_recording_context,
)
from ..services import export_md
from ..services import audio_files
from ..services.ffmpeg import audio_extension
from ..services import summary_job
from ..services.recording_parts import join_recording_parts
from ..services.youtube import extract_youtube_content, is_youtube_url

logger = logging.getLogger("hinoter.api")

router = APIRouter(prefix="/api/recordings", tags=["recordings"])

settings = get_settings()

ALLOWED_EXTENSIONS = {".mp3", ".m4a", ".wav", ".ogg", ".webm", ".mp4", ".flac", ".aac", ".wma"}
ALLOWED_EXTENSION_LABEL = ", ".join(sorted(ALLOWED_EXTENSIONS))
CHUNK = 1024 * 1024

DbSession = Annotated[AsyncSession, Depends(get_db)]


def _raise_not_found() -> HTTPException:
    return HTTPException(status_code=404, detail="Gravação não encontrada")


async def publish_event(recording_id: str, event: str, data: dict | None = None) -> None:
    """Helper unificado para publicar eventos em tempo real no EventHub SSE."""
    payload = {"id": recording_id}
    if data:
        payload.update(data)
    await hub.publish(recording_id, event, payload)


# ---------------------------------------------------------------- upload

@router.post("/upload", response_model=UploadResponse, status_code=201)
async def upload_recording(
    file: Annotated[UploadFile, File(...)],
    db: DbSession,
    deferred: bool = Query(False, description="Se true, salva como rascunho sem enfileirar imediatamente"),
    summary_style: str = Query("ABSTRACT", description="Estilo de resumo preferido"),
    transcription_provider: str | None = Query(None, description="hianoter, local, openrouter, openai, groq ou custom"),
    llm_provider: AudioLlmProvider | None = Query(None, description="Motor de geração da sessão; none desativa o resumo automático"),
    whisper_model: str | None = Query(None, description="Modelo whisper (opcional)"),
    language: str | None = Query(None, description="Idioma do áudio; vazio detecta automaticamente"),
    title: str | None = Query(None, description="Título personalizado para a gravação"),
    audio_preprocessing: bool = Query(False, description="Análise e melhoria opcional do áudio"),
    offline_id: Annotated[UUID | None, Query()] = None,
    attachments: Annotated[list[UploadFile] | None, File()] = None,
    audio_parts: Annotated[list[UploadFile] | None, File()] = None,
    notes_json: Annotated[str | None, Form()] = None,
    project_id: Annotated[str | None, Query(max_length=36)] = None,
    transcription_context: Annotated[str | None, Form(max_length=500)] = None,
    transcription_terms: Annotated[str | None, Form(max_length=500)] = None,
) -> UploadResponse:
    notes = []
    if offline_id is not None:
        if not deferred:
            raise HTTPException(status_code=400, detail="Envios da fila offline devem ser salvos antes de processar.")
        existing = await db.get(Recording, str(offline_id))
        if existing is not None:
            return UploadResponse.model_validate(existing, from_attributes=True)
        if notes_json:
            try:
                notes = TypeAdapter(list[DocumentCreate]).validate_json(notes_json)
            except ValidationError as exc:
                raise HTTPException(status_code=422, detail="Anotações da fila offline inválidas.") from exc
    if project_id and not await db.get(Project, project_id):
        raise HTTPException(status_code=404, detail="Projeto não encontrado.")
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=415,
            detail=f"Extensão '{ext or 'sem extensão'}' não suportada. Formatos aceitos: {ALLOWED_EXTENSION_LABEL}.",
        )

    rid = str(offline_id) if offline_id else new_id()
    s = get_settings()
    transcription_provider = s.effective_transcription_provider(transcription_provider)
    if deferred and transcription_provider == "hianoter":
        whisper_model = None
    else:
        try:
            transcription_cfg = s.get_new_transcription_config(transcription_provider, whisper_model)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        whisper_model = transcription_cfg["model"] or None
    target = s.uploads_path / f"{new_id() if offline_id else rid}{'.wav' if audio_parts else ext}"
    max_bytes = s.max_upload_bytes

    known_size = getattr(file, "size", None) or 0
    if known_size and known_size > max_bytes:
        raise HTTPException(status_code=413, detail=f"Arquivo excede o limite de {s.max_upload_mb} MB.")

    if audio_parts:
        try:
            written = await join_recording_parts([file, *audio_parts], target, max_bytes, ALLOWED_EXTENSIONS)
        except HTTPException:
            raise
        except Exception:
            logger.exception("Não foi possível reunir os trechos da gravação %s", rid)
            raise HTTPException(422, "Não foi possível reunir os trechos de áudio. A gravação continua no estúdio.")
    else:
        written = 0
        with open(target, "wb") as out:
            while True:
                chunk = await file.read(CHUNK)
                if not chunk:
                    break
                written += len(chunk)
                if written > max_bytes:
                    out.close()
                    target.unlink(missing_ok=True)
                    raise HTTPException(status_code=413, detail=f"Arquivo excede o limite de {s.max_upload_mb} MB.")
                out.write(chunk)

    if written == 0:
        target.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="Arquivo vazio.")

    initial_status = RecordingStatus.DRAFT.value if deferred else RecordingStatus.QUEUED.value
    execution_mode = "DEFERRED" if deferred else "IMMEDIATE"
    valid_style = summary_style.upper() if summary_style.upper() in SummaryStyle.__members__ else "ABSTRACT"
    recording_title = title.strip() if title and title.strip() else default_title()

    recording = Recording(
        id=rid,
        title=recording_title,
        original_filename=Path(file.filename or target.name).with_suffix(".wav").name if audio_parts else file.filename or target.name,
        original_file_path=str(target),
        audio_preprocessing=audio_preprocessing,
        original_audio_protected=audio_preprocessing,
        status=initial_status,
        progress_pct=0,
        summary_style=valid_style,
        execution_mode=execution_mode,
        transcription_provider=transcription_provider,
        llm_provider=llm_provider,
        whisper_model=whisper_model,
        language=language,
        project_id=project_id,
        transcription_context=(transcription_context or "").strip() or None,
        transcription_terms=(transcription_terms or "").strip() or None,
    )
    if offline_id is None:
        db.add(recording)
        await db.commit()
    else:
        stored = []
        try:
            for attachment in attachments or []:
                stored.append(await _store_document(rid, attachment))
            recording.documents = stored + [await _build_document_note(rid, note) for note in notes]
            db.add(recording)
            await db.commit()
        except BaseException as exc:
            await db.rollback()
            target.unlink(missing_ok=True)
            for doc in stored:
                shutil.rmtree(s.documents_path / doc.id, ignore_errors=True)
            if isinstance(exc, IntegrityError):
                existing = await db.get(Recording, rid)
                if existing is not None:
                    return UploadResponse.model_validate(existing, from_attributes=True)
            raise

    if not deferred:
        queue.enqueue(
            rid,
            provider=transcription_provider,
            model=whisper_model,
            language=language,
        )
        logger.info(
            "[api] upload aceito e enfileirado: %s (%d bytes / provider=%s)",
            rid, written, transcription_provider,
        )
        await publish_event(rid, "progress", {
            "title": recording.title,
            "status": RecordingStatus.QUEUED.value,
            "progress_pct": 0,
            "queue_position": queue.position_for(rid),
        })
    else:
        logger.info("[api] upload aceito como rascunho (deferred): %s (%d bytes)", rid, written)
        await publish_event(rid, "progress", {
            "title": recording.title,
            "status": RecordingStatus.DRAFT.value,
            "progress_pct": 0,
        })

    return UploadResponse(
        id=rid,
        project_id=project_id,
        status=initial_status,
        title=recording.title,
        summary_style=recording.summary_style,
        execution_mode=recording.execution_mode,
        transcription_provider=transcription_provider,
        llm_provider=llm_provider,
        audio_preprocessing=audio_preprocessing,
    )


# ---------------------------------------------------------------- materials study session

@router.post("/materials", response_model=RecordingDetail, status_code=201)
async def create_materials_session(
    payload: CreateMaterialsSessionRequest,
    db: DbSession,
) -> RecordingDetail:
    """Cria uma nova sessão de estudo baseada exclusivamente em materiais (YouTube, Web, PDFs, Textos)."""
    rid = new_id()
    title = (payload.title or "").strip() or f"Estudo por Materiais - {dt.datetime.now(dt.timezone.utc).strftime('%d/%m/%Y %H:%M UTC')}"
    style_upper = payload.summary_style.upper() if payload.summary_style.upper() in SummaryStyle.__members__ else "ABSTRACT"

    rec = Recording(
        id=rid,
        title=title,
        original_filename="Materiais de Estudo",
        file_path=None,
        original_file_path=None,
        duration_seconds=0.0,
        status=RecordingStatus.DRAFT.value if not payload.auto_generate else RecordingStatus.SUMMARIZING.value,
        summary_style=style_upper,
        execution_mode="MATERIALS",
        llm_provider=payload.llm_provider,
        progress_pct=100,
    )
    db.add(rec)
    await db.flush()

    # Processa e anexa cada material fornecido
    docs_to_summarize: list[dict] = []
    for m in payload.materials:
        doc_id = new_id()
        content = m.content or ""
        fname = m.title or "Material de Estudo"
        dtype = m.doc_type or "text"

        if m.url and not content.strip():
            if is_youtube_url(m.url):
                dtype = "youtube"
            url_title, url_text = await fetch_url_content(m.url)
            fname = m.title or url_title
            content = url_text

        toks = estimate_tokens(content) if content else 0
        doc = RecordingDocument(
            id=doc_id,
            recording_id=rid,
            doc_type=dtype,
            filename=fname,
            file_path=None,
            content_text=content,
            token_count=toks,
            diagnostics={"source_url": m.url} if m.url else None,
        )
        db.add(doc)
        if content:
            docs_to_summarize.append({
                "filename": fname,
                "doc_type": dtype,
                "content_text": content,
            })

    await db.commit()
    await db.refresh(rec)
    await publish_event(rid, "progress", {
        "title": rec.title,
        "status": rec.status,
        "progress_pct": 100,
        "documents_count": len(docs_to_summarize),
    })

    # Resposta imediata; a geração continua pelo mesmo job cancelável dos resumos.
    if payload.auto_generate and docs_to_summarize:
        rec.status = RecordingStatus.SUMMARIZING.value
        rec.summary_error_message = None
        await db.commit()
        summary_job.start_summary_job(
            rid, style=style_upper, transcription_version_id=None,
            docs_snapshot=docs_to_summarize, raw_text_snapshot="", segments_snapshot=[],
            additional_instructions=None, is_materials_only=True,
            llm_provider=payload.llm_provider,
        )
    elif payload.auto_generate:
        rec.status = RecordingStatus.COMPLETED.value
        await db.commit()
        await publish_event(rid, "done", {
            "title": rec.title,
            "status": RecordingStatus.COMPLETED.value,
        })

    await db.refresh(rec)
    return RecordingDetail.model_validate(rec)


# ---------------------------------------------------------------- process deferred recording

@router.post("/{recording_id}/process", response_model=RecordingDetail)
async def process_recording_endpoint(
    recording_id: str,
    db: DbSession,
    payload: ProcessRequest | None = None,
) -> RecordingDetail:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    if payload and payload.only_draft and rec.status != RecordingStatus.DRAFT.value:
        return RecordingDetail.model_validate(rec)

    if queue.is_pending(recording_id) or rec.status in (RecordingStatus.QUEUED.value, RecordingStatus.TRANSCRIBING.value, RecordingStatus.SUMMARIZING.value):
        raise HTTPException(status_code=409, detail="A gravação já está sendo processada.")

    if payload:
        if payload.summary_style:
            style_upper = payload.summary_style.upper()
            if style_upper in SummaryStyle.__members__:
                rec.summary_style = style_upper
        if payload.language is not None:
            rec.language = payload.language

    # Se for uma sessão puramente de materiais, aciona o resumo de materiais diretamente!
    if rec.execution_mode == "MATERIALS":
        docs_list = [snapshot_document(doc) for doc in rec.documents]
        if not docs_list:
            raise HTTPException(status_code=400, detail="Anexe pelo menos um material antes de gerar o resumo.")
        llm_provider = (payload.llm_provider if payload else None) or rec.llm_provider
        if llm_provider == "none":
            raise HTTPException(status_code=400, detail="Escolha um motor para gerar o resumo.")
        try:
            get_settings().get_effective_llm_config(llm_provider)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        rec.llm_provider = llm_provider
        rec.status = RecordingStatus.SUMMARIZING.value
        rec.progress_pct = 100
        rec.error_message = None
        await db.commit()
        await publish_event(recording_id, "progress", {
            "title": rec.title,
            "status": RecordingStatus.SUMMARIZING.value,
            "progress_pct": 100,
            "summary_style": rec.summary_style,
        })

        summary_job.start_summary_job(
            recording_id, style=rec.summary_style or "ABSTRACT", transcription_version_id=None,
            docs_snapshot=docs_list, raw_text_snapshot="", segments_snapshot=[],
            additional_instructions=None, is_materials_only=True,
            llm_provider=llm_provider,
        )

        await db.refresh(rec)
        return RecordingDetail.model_validate(rec)

    # Caso padrão de áudio: enfileira para transcrição
    provider_override = payload.transcription_provider if payload else None
    model_override = payload.whisper_model if payload else None
    try:
        settings = get_settings()
        cfg = settings.get_new_transcription_config(
            provider_override or rec.transcription_provider,
            model_override or (None if provider_override else rec.whisper_model),
        )
        generation = payload.llm_provider if payload and payload.llm_provider is not None else rec.llm_provider
        if generation == "hianoter":
            settings.get_effective_llm_config(generation)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if payload and payload.llm_provider is not None:
        rec.llm_provider = payload.llm_provider
    rec.transcription_provider = cfg["provider"]
    rec.whisper_model = cfg["model"] or None
    if payload and payload.audio_preprocessing is not None:
        rec.audio_preprocessing = payload.audio_preprocessing
        rec.original_audio_protected = rec.original_audio_protected or rec.audio_preprocessing
    rec.audio_preprocessing_stage = None
    rec.status = RecordingStatus.QUEUED.value
    rec.progress_pct = 0
    rec.error_message = None
    rec.execution_mode = "IMMEDIATE"
    if payload and payload.only_draft:
        with db.no_autoflush:
            claimed = await db.execute(
                update(Recording)
                .where(Recording.id == recording_id, Recording.status == RecordingStatus.DRAFT.value)
                .values(status=RecordingStatus.QUEUED.value)
                .execution_options(synchronize_session=False)
            )
        if not claimed.rowcount:
            await db.rollback()
            await db.refresh(rec)
            return RecordingDetail.model_validate(rec)
    await db.commit()

    queue.enqueue(
        recording_id,
        provider=rec.transcription_provider,
        model=rec.whisper_model,
        language=rec.language,
    )
    logger.info(
        "[api] processamento iniciado para %s (estilo=%s, provider=%s)",
        recording_id, rec.summary_style, rec.transcription_provider,
    )
    await publish_event(recording_id, "progress", {
        "title": rec.title,
        "status": RecordingStatus.QUEUED.value,
        "progress_pct": 0,
        "queue_position": queue.position_for(recording_id),
    })
    await db.refresh(rec)
    return RecordingDetail.model_validate(rec)


# ---------------------------------------------------------------- context documents

async def _store_document(recording_id: str, file: UploadFile) -> RecordingDocument:
    doc_id = new_id()
    doc_dir = get_settings().documents_path / doc_id
    raw_filename = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1] or "documento"
    ext = os.path.splitext(raw_filename)[1].lower()
    content = await file.read()
    manifest = await asyncio.to_thread(
        process_universal_document,
        doc_id=doc_id,
        recording_id=recording_id,
        filename=raw_filename,
        content=content,
        doc_dir=doc_dir,
    )

    doc_type = "pdf" if ext == ".pdf" else "image" if ext in IMAGE_EXTENSIONS else "text"
    extracted = manifest.full_markdown
    if not extracted and doc_type != "image":
        extracted = await asyncio.to_thread(extract_text_from_document, raw_filename, content)
    return RecordingDocument(
        id=doc_id,
        recording_id=recording_id,
        doc_type=doc_type,
        filename=raw_filename,
        file_path=str(doc_dir / manifest.original_rel_path),
        manifest_path=str(doc_dir / "document.json"),
        content_text=extracted,
        token_count=estimate_tokens(extracted) if extracted else 0,
        pages_count=len(manifest.pages) or 1,
        structure_json=manifest.model_dump(),
        diagnostics=manifest.diagnostics.model_dump(),
    )


@router.post("/{recording_id}/documents/upload", response_model=RecordingDocumentOut, status_code=201)
async def upload_document(
    recording_id: str,
    file: Annotated[UploadFile, File(...)],
    db: DbSession,
) -> RecordingDocumentOut:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    doc = await _store_document(recording_id, file)
    db.add(doc)
    await db.commit()
    await db.refresh(doc)
    logger.info("[api] documento anexado a %s: %s (%d tokens, %d páginas)", recording_id, doc.filename, doc.token_count, doc.pages_count)
    await publish_event(recording_id, "document_updated", {
        "doc_id": doc.id,
        "action": "added",
        "filename": doc.filename,
        "documents_count": len(rec.documents or []) + 1,
    })
    return RecordingDocumentOut.model_validate(doc)


@router.post("/{recording_id}/documents/batch", response_model=list[RecordingDocumentOut], status_code=201)
async def upload_documents_batch(
    recording_id: str,
    db: DbSession,
    files: list[UploadFile] = File(...),
) -> list[RecordingDocumentOut]:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    created_docs = []

    for file in files:
        doc = await _store_document(recording_id, file)
        db.add(doc)
        created_docs.append(doc)

    await db.commit()
    for d in created_docs:
        await db.refresh(d)
    logger.info("[api] lote de %d documento(s) multimodal anexado a %s", len(created_docs), recording_id)
    await publish_event(recording_id, "document_updated", {
        "action": "batch_added",
        "added_count": len(created_docs),
        "documents_count": len(rec.documents or []) + len(created_docs),
    })
    return [RecordingDocumentOut.model_validate(d) for d in created_docs]


@router.get("/{recording_id}/documents/{document_id}/manifest", response_model=dict)
async def get_document_manifest(
    recording_id: str,
    document_id: str,
    db: DbSession,
) -> dict:
    doc = await db.get(RecordingDocument, document_id)
    if doc is None or doc.recording_id != recording_id:
        raise HTTPException(status_code=404, detail="Documento não encontrado")

    if doc.structure_json:
        return doc.structure_json

    if doc.manifest_path and os.path.exists(doc.manifest_path):
        try:
            with open(doc.manifest_path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass

    return {
        "document_id": doc.id,
        "filename": doc.filename,
        "full_markdown": doc.content_text or "",
        "diagnostics": {"total_pages": doc.pages_count or 1},
    }


@router.get("/{recording_id}/documents/{document_id}/assets/{asset_type}/{filename}")
async def get_document_asset(
    recording_id: str,
    document_id: str,
    asset_type: str,
    filename: str,
    db: DbSession,
) -> FileResponse:
    doc = await db.get(RecordingDocument, document_id)
    if doc is None or doc.recording_id != recording_id:
        raise HTTPException(status_code=404, detail="Documento não encontrado")

    clean_type = os.path.basename(asset_type)
    clean_filename = os.path.basename(filename)

    doc_dir = document_asset_root(doc, get_settings().documents_path)
    asset_path = (doc_dir / clean_type / clean_filename).resolve()

    if not asset_path.is_relative_to(doc_dir) or not asset_path.is_file():
        raise HTTPException(status_code=404, detail="Recurso não encontrado")

    media_type = "image/png"
    if clean_filename.endswith(".jpg") or clean_filename.endswith(".jpeg"):
        media_type = "image/jpeg"
    elif clean_filename.endswith(".webp"):
        media_type = "image/webp"
    elif clean_filename.endswith(".svg"):
        media_type = "image/svg+xml"

    return FileResponse(path=str(asset_path), media_type=media_type)


async def _build_document_note(recording_id: str, payload: DocumentCreate) -> RecordingDocument:
    doc_type = payload.doc_type.lower()
    filename = payload.filename or "Nota de Contexto"
    content_text = payload.content_text
    source_url = None

    if doc_type in ("url", "youtube"):
        url = payload.content_text.strip()
        source_url = url
        title, fetched_text = await fetch_url_content(url)
        filename = title if not payload.filename else payload.filename
        content_text = fetched_text

    tokens = estimate_tokens(content_text)

    return RecordingDocument(
        id=new_id(),
        recording_id=recording_id,
        doc_type=doc_type,
        filename=filename,
        file_path=None,
        content_text=content_text,
        token_count=tokens,
        diagnostics={"source_url": source_url} if source_url else None,
    )


@router.post("/{recording_id}/documents/note", response_model=RecordingDocumentOut, status_code=201)
async def create_document_note(
    recording_id: str,
    payload: DocumentCreate,
    db: DbSession,
) -> RecordingDocumentOut:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    doc = await _build_document_note(recording_id, payload)
    db.add(doc)
    await db.commit()
    await db.refresh(doc)
    logger.info("[api] nota/link anexado a %s: %s", recording_id, doc.filename)
    await publish_event(recording_id, "document_updated", {
        "doc_id": doc.id,
        "action": "note_added",
        "filename": doc.filename,
        "documents_count": len(rec.documents or []) + 1,
    })
    return RecordingDocumentOut.model_validate(doc)


@router.get("/{recording_id}/documents/{document_id}/original")
async def download_document(recording_id: str, document_id: str, db: DbSession) -> FileResponse:
    doc = await db.get(RecordingDocument, document_id)
    if doc is None or doc.recording_id != recording_id or not doc.file_path:
        raise HTTPException(status_code=404, detail="Arquivo do documento não encontrado.")
    path = Path(doc.file_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Arquivo do documento não encontrado.")
    return FileResponse(path, filename=doc.filename, headers={"X-Content-Type-Options": "nosniff"})


@router.get("/{recording_id}/documents", response_model=list[RecordingDocumentOut])
async def list_recording_documents(
    recording_id: str,
    db: DbSession,
) -> list[RecordingDocumentOut]:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    return [RecordingDocumentOut.model_validate(d) for d in (rec.documents or [])]


@router.delete("/{recording_id}/documents/{document_id}", status_code=200)
async def delete_document(
    recording_id: str,
    document_id: str,
    db: DbSession,
) -> dict:
    doc = await db.get(RecordingDocument, document_id)
    if doc is None or doc.recording_id != recording_id:
        raise HTTPException(status_code=404, detail="Documento não encontrado")

    await asyncio.to_thread(_remove_document_files, doc)

    await db.delete(doc)
    await db.commit()
    logger.info("[api] documento %s removido de %s", document_id, recording_id)
    await publish_event(recording_id, "document_updated", {
        "deleted": document_id,
        "action": "deleted",
    })
    return {"ok": True, "deleted": document_id}


# ---------------------------------------------------------------- summarize on demand

# ---------------------------------------------------------------- summarize on demand

@router.post("/{recording_id}/summarize", response_model=RecordingDetail)
async def generate_summary(
    recording_id: str,
    payload: SummarizeRequest,
    db: DbSession,
) -> RecordingDetail:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    # Determine which transcript text/segments to use (validação síncrona, rápida)
    chosen_tv = None
    if payload.transcription_version_id:
        chosen_tv = await db.get(TranscriptionVersion, payload.transcription_version_id)
        if chosen_tv is None or chosen_tv.recording_id != recording_id:
            raise HTTPException(status_code=404, detail="Versão de transcrição especificada não foi encontrada.")
    elif rec.active_transcription_id:
        chosen_tv = await db.get(TranscriptionVersion, rec.active_transcription_id)

    raw_text = (chosen_tv.raw_transcript if chosen_tv else rec.raw_transcript) or ""
    segments = (chosen_tv.transcript_segments if chosen_tv else rec.transcript_segments) or []

    selected_docs = rec.documents or []
    if payload.selected_document_ids is not None:
        sel_set = set(payload.selected_document_ids)
        selected_docs = [d for d in selected_docs if d.id in sel_set]

    docs_context = [snapshot_document(doc) for doc in selected_docs]

    is_materials_only = rec.execution_mode == "MATERIALS" or (not raw_text.strip() and bool(selected_docs))

    if not raw_text.strip() and not is_materials_only:
        raise HTTPException(
            status_code=400,
            detail="A gravação precisa ter uma transcrição válida ou materiais de estudo anexados antes de gerar o resumo.",
        )

    if rec.status in (RecordingStatus.TRANSCRIBING.value, RecordingStatus.SUMMARIZING.value):
        raise HTTPException(status_code=409, detail="A gravação já está sendo processada.")

    llm_provider = payload.llm_provider or (None if rec.llm_provider == "none" else rec.llm_provider)
    try:
        get_settings().get_effective_llm_config(llm_provider)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    style_upper = payload.style.upper() if payload.style.upper() in SummaryStyle.__members__ else "ABSTRACT"
    tv_id = chosen_tv.id if chosen_tv else rec.active_transcription_id
    rec.summary_style = style_upper
    rec.status = RecordingStatus.SUMMARIZING.value
    rec.summary_error_message = None
    await db.commit()
    await publish_event(recording_id, "progress", {
        "title": rec.title,
        "status": RecordingStatus.SUMMARIZING.value,
        "progress_pct": 100,
        "summary_style": style_upper,
    })

    # LLM roda em background (evita timeout de gateway em resumos longos)
    summary_job.start_summary_job(
        recording_id,
        style=style_upper,
        transcription_version_id=tv_id,
        docs_snapshot=docs_context,
        raw_text_snapshot=raw_text,
        segments_snapshot=segments,
        additional_instructions=payload.additional_instructions,
        is_materials_only=is_materials_only,
        llm_provider=llm_provider,
    )

    await db.refresh(rec)
    return RecordingDetail.model_validate(rec)


@router.post("/{recording_id}/summary/cancel")
async def cancel_summary_endpoint(recording_id: str, db: DbSession) -> dict:
    """Cancela um resumo em andamento (se houver)."""
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    ok = await summary_job.cancel_summary(recording_id)
    return {"ok": ok}


# ---------------------------------------------------------------- generate mindmap on demand

@router.post("/{recording_id}/mindmap", response_model=RecordingDetail)
async def generate_mindmap_endpoint(
    recording_id: str,
    db: DbSession,
    payload: GenerationRequest | None = None,
) -> RecordingDetail:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    if summary_job.is_mindmap_running(recording_id):
        raise HTTPException(status_code=409, detail="O mapa mental já está sendo gerado. Aguarde a conclusão.")

    source_text = (rec.summary_markdown or rec.raw_transcript or "").strip()
    if not source_text:
        raise HTTPException(
            status_code=400,
            detail="A gravação precisa ter uma transcrição ou resumo antes de gerar o mapa mental.",
        )

    llm_provider = (payload.llm_provider if payload else None) or (None if rec.llm_provider == "none" else rec.llm_provider)
    try:
        get_settings().get_effective_llm_config(llm_provider)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    docs_snapshot = [snapshot_document(doc) for doc in rec.documents]
    source_snapshot = source_text
    title_snapshot = rec.title

    summary_job.start_mindmap_job(
        recording_id,
        source_text=source_snapshot,
        docs_context=docs_snapshot,
        title=title_snapshot,
        llm_provider=llm_provider,
    )
    await publish_event(recording_id, "progress", {
        "title": rec.title,
        "mindmap_generating": True,
        "mindmap_error": None,
    })
    await db.refresh(rec)
    detail = RecordingDetail.model_validate(rec)
    detail.mindmap_generating = True
    return detail


# ---------------------------------------------------------------- chat with recording context

@router.post("/{recording_id}/chat", response_model=ChatResponse)
async def chat_with_recording_endpoint(
    recording_id: str,
    payload: ChatRequest,
    db: DbSession,
) -> ChatResponse:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    llm_provider = payload.llm_provider or (None if rec.llm_provider == "none" else rec.llm_provider)
    try:
        get_settings().get_effective_llm_config(llm_provider)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    docs_context = [snapshot_document(doc) for doc in rec.documents]

    summary_text = rec.summary_markdown
    if not summary_text and rec.summary_versions:
        active_sv = next(
            (sv for sv in rec.summary_versions if sv.id == rec.active_summary_id),
            rec.summary_versions[0],
        )
        summary_text = active_sv.summary_markdown

    transcript_text = rec.raw_transcript
    if not transcript_text and rec.transcription_versions:
        active_tv = next(
            (tv for tv in rec.transcription_versions if tv.id == rec.active_transcription_id),
            rec.transcription_versions[0],
        )
        transcript_text = active_tv.raw_transcript

    messages = [{"role": m.role, "content": m.content} for m in payload.messages]

    # Recuperação lexical: foca o contexto nos trechos relevantes à pergunta
    last_user = next((m for m in reversed(payload.messages) if m.role == "user"), None)
    retrieved_context = ""
    if last_user and last_user.content.strip():
        from ..services import retrieval

        retrieved_context = retrieval.build_context(
            last_user.content,
            transcript_segments=rec.transcript_segments,
            raw_transcript=transcript_text,
            documents=docs_context,
        )

    # Persiste a última mensagem do usuário (evita duplicar se reenviada)
    if last_user and last_user.content.strip():
        content = last_user.content.strip()
        last_stored = (
            await db.execute(
                select(RecordingChatMessage)
                .where(RecordingChatMessage.recording_id == recording_id)
                .order_by(desc(RecordingChatMessage.created_at))
                .limit(1)
            )
        ).scalars().first()
        if not (
            last_stored
            and last_stored.role == "user"
            and last_stored.content == content
        ):
            db.add(RecordingChatMessage(
                id=new_id(), recording_id=recording_id, role="user", content=content,
            ))
            await db.commit()

    try:
        res = await chat_with_recording_context(
            messages=messages,
            title=rec.title,
            summary_markdown=summary_text,
            raw_transcript=transcript_text,
            context_docs=docs_context,
            action_items=rec.action_items,
            retrieved_context=retrieved_context,
            llm_provider=llm_provider,
        )
        reply = (res.get("reply") or "").strip()
        if reply:
            db.add(RecordingChatMessage(
                id=new_id(), recording_id=recording_id, role="assistant", content=reply,
            ))
            await db.commit()
        return ChatResponse(
            reply=res["reply"],
            llm_cost_usd=res.get("llm_cost_usd"),
            total_tokens=res.get("total_tokens"),
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("[api] falha no chat para %s: %s", recording_id, exc)
        raise HTTPException(status_code=500, detail=str(exc))


@router.get("/{recording_id}/chat", response_model=list[ChatMessageOut])
async def get_chat_history(recording_id: str, db: DbSession) -> list[ChatMessageOut]:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    rows = (
        await db.execute(
            select(RecordingChatMessage)
            .where(RecordingChatMessage.recording_id == recording_id)
            .order_by(RecordingChatMessage.created_at.asc())
        )
    ).scalars().all()
    return [ChatMessageOut.model_validate(m) for m in rows]


@router.delete("/{recording_id}/chat")
async def clear_chat_history(recording_id: str, db: DbSession) -> dict:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    result = await db.execute(
        delete(RecordingChatMessage).where(RecordingChatMessage.recording_id == recording_id)
    )
    await db.commit()
    logger.info("[api] chat limpo para %s (%d mensagens)", recording_id, result.rowcount or 0)
    return {"ok": True, "deleted": result.rowcount or 0}


@router.get("/{recording_id}/export/chat")
async def export_chat(recording_id: str, db: DbSession):
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    rows = (
        await db.execute(
            select(RecordingChatMessage)
            .where(RecordingChatMessage.recording_id == recording_id)
            .order_by(RecordingChatMessage.created_at.asc())
        )
    ).scalars().all()
    content = export_md.build_chat_markdown(rec, list(rows))
    return Response(
        content=content,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": export_md.content_disposition(export_md.chat_filename(rec))},
    )


# ---------------------------------------------------------------- re-transcribe on demand

@router.post("/{recording_id}/transcribe", response_model=RecordingDetail)
async def transcribe_again(
    recording_id: str,
    db: DbSession,
    payload: TranscribeRequest | None = None,
) -> RecordingDetail:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    if queue.is_pending(recording_id) or rec.status in (RecordingStatus.QUEUED.value, RecordingStatus.TRANSCRIBING.value, RecordingStatus.SUMMARIZING.value):
        raise HTTPException(status_code=409, detail="A gravação já está sendo processada.")

    provider_override = payload.provider if payload else None
    model_override = payload.whisper_model if payload else None
    try:
        cfg = get_settings().get_new_transcription_config(
            provider_override or rec.transcription_provider,
            model_override or (None if provider_override else rec.whisper_model),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    provider = cfg["provider"]
    model = cfg["model"] or None
    rec.status = RecordingStatus.QUEUED.value
    rec.progress_pct = 0
    rec.error_message = None
    lang = payload.language if payload else None
    rec.audio_preprocessing = payload.audio_preprocessing if payload else False
    rec.original_audio_protected = rec.original_audio_protected or rec.audio_preprocessing
    rec.audio_preprocessing_stage = None
    if payload and payload.llm_provider is not None:
        rec.llm_provider = payload.llm_provider
    rec.transcription_provider = provider
    rec.whisper_model = model
    if lang is not None:
        rec.language = lang
    await db.commit()

    queue.enqueue(recording_id, provider=provider, model=model, language=lang)
    logger.info(
        "[api] nova transcrição solicitada para %s (provider=%s, model=%s)",
        recording_id, provider, model,
    )
    await publish_event(recording_id, "progress", {
        "title": rec.title,
        "status": RecordingStatus.QUEUED.value,
        "progress_pct": 0,
        "queue_position": queue.position_for(recording_id),
    })
    await db.refresh(rec)
    return RecordingDetail.model_validate(rec)


# ---------------------------------------------------------------- history & version selection

@router.get("/{recording_id}/history", response_model=HistoryResponse)
async def get_recording_history(recording_id: str, db: DbSession) -> HistoryResponse:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    t_res = await db.execute(
        select(TranscriptionVersion)
        .where(TranscriptionVersion.recording_id == recording_id)
        .order_by(TranscriptionVersion.version_number.desc())
    )
    transcriptions = t_res.scalars().all()

    s_res = await db.execute(
        select(SummaryVersion)
        .where(SummaryVersion.recording_id == recording_id)
        .order_by(SummaryVersion.version_number.desc())
    )
    summaries = s_res.scalars().all()

    return HistoryResponse(
        transcriptions=[TranscriptionVersionOut.model_validate(t) for t in transcriptions],
        summaries=[SummaryVersionOut.model_validate(s) for s in summaries],
        active_transcription_id=rec.active_transcription_id,
        active_summary_id=rec.active_summary_id,
    )


@router.post("/{recording_id}/select-version", response_model=RecordingDetail)
async def select_active_version(
    recording_id: str,
    payload: SelectVersionRequest,
    db: DbSession,
) -> RecordingDetail:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    if payload.transcription_id:
        tv = await db.get(TranscriptionVersion, payload.transcription_id)
        if tv is None or tv.recording_id != recording_id:
            raise HTTPException(status_code=404, detail="Versão de transcrição não encontrada")
        rec.active_transcription_id = tv.id
        rec.raw_transcript = tv.raw_transcript
        rec.transcript_segments = tv.transcript_segments
        rec.duration_seconds = tv.duration_seconds

    if payload.summary_id:
        sv = await db.get(SummaryVersion, payload.summary_id)
        if sv is None or sv.recording_id != recording_id:
            raise HTTPException(status_code=404, detail="Versão de resumo não encontrada")
        rec.active_summary_id = sv.id
        rec.summary_markdown = sv.summary_markdown
        rec.mindmap_json = sv.mindmap_json
        rec.action_items = sv.action_items
        rec.llm_cost_usd = sv.llm_cost_usd
        rec.summary_style = sv.style

    await db.commit()
    await db.refresh(rec)
    await publish_event(recording_id, "done", {
        "title": rec.title,
        "version_switched": True,
        "active_summary_id": rec.active_summary_id,
        "active_transcription_id": rec.active_transcription_id,
    })
    return RecordingDetail.model_validate(rec)


# ---------------------------------------------------------------- list / detail

@router.get("", response_model=list[RecordingListItem])
async def list_recordings(
    db: DbSession,
    q: str | None = Query(None, description="Busca textual por título, transcrição ou resumo"),
    limit: int = 50,
    offset: int = 0,
    project_id: Annotated[str | None, Query()] = None,
    group_id: Annotated[str | None, Query()] = None,
    start_date: Annotated[dt.date | None, Query()] = None,
    end_date: Annotated[dt.date | None, Query()] = None,
    status_filter: Annotated[RecordingStatus | None, Query()] = None,
    active_only: Annotated[bool, Query()] = False,
    materials_only: Annotated[bool, Query()] = False,
) -> list[RecordingListItem]:
    limit = max(1, min(limit, 200))
    offset = max(0, offset)

    document_count = (
        select(func.count(RecordingDocument.id))
        .where(RecordingDocument.recording_id == Recording.id)
        .correlate(Recording)
        .scalar_subquery()
    )
    stmt = select(
        Recording.id, Recording.title, Recording.original_filename,
        Recording.duration_seconds, Recording.status, Recording.progress_pct,
        Recording.retry_count, Recording.created_at, Recording.summary_style,
        Recording.execution_mode, Recording.icon, Recording.transcription_provider, Recording.llm_provider,
        Recording.whisper_model, Recording.language,
        Recording.project_id,
        func.substr(Recording.summary_markdown, 1, 500).label("_summary"),
        document_count.label("documents_count"),
    )
    if q and q.strip():
        term = q.strip()
        stmt = stmt.where(or_(
            *(column.icontains(term, autoescape=True) for column in (
                Recording.title, Recording.raw_transcript, Recording.summary_markdown,
                Recording.original_filename, Recording.transcription_context,
            )),
        ))
    if project_id == "unassigned":
        stmt = stmt.where(Recording.project_id.is_(None))
    elif project_id:
        stmt = stmt.where(Recording.project_id == project_id)
    if group_id:
        stmt = stmt.where(Recording.project_id.in_(select(Project.id).where(Project.group_id == group_id)))
    if start_date:
        stmt = stmt.where(Recording.created_at >= dt.datetime.combine(start_date, dt.time.min, tzinfo=dt.timezone.utc))
    if end_date:
        stmt = stmt.where(Recording.created_at <= dt.datetime.combine(end_date, dt.time.max, tzinfo=dt.timezone.utc))
    if status_filter:
        stmt = stmt.where(Recording.status == status_filter.value)
    if active_only:
        stmt = stmt.where(Recording.status.in_([
            RecordingStatus.QUEUED.value, RecordingStatus.TRANSCRIBING.value, RecordingStatus.SUMMARIZING.value,
        ]))
    if materials_only:
        stmt = stmt.where(Recording.execution_mode == "MATERIALS")
    result = await db.execute(stmt.order_by(desc(Recording.created_at), desc(Recording.id)).offset(offset).limit(limit))
    items = []
    for row in result.mappings():
        values = dict(row)
        summary = values.pop("_summary") or ""
        values["summary_preview"] = "\n".join(line.rstrip() for line in summary.splitlines() if line.strip())[:300] or None
        values["queue_position"] = queue.position_for(values["id"]) if values["status"] == RecordingStatus.QUEUED.value else None
        items.append(RecordingListItem(**values))
    return items


@router.get("/{recording_id}", response_model=RecordingDetail)
async def get_recording(recording_id: str, db: DbSession) -> RecordingDetail:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    detail = RecordingDetail.model_validate(rec)
    if rec.status == RecordingStatus.QUEUED.value:
        detail.queue_position = queue.position_for(rec.id)
    detail.mindmap_generating = summary_job.is_mindmap_running(recording_id)
    return detail


# ---------------------------------------------------------------- subtitle exports (SRT / VTT)

def _normalize_media_time(seconds: float) -> tuple[int, int, int, int]:
    total_ms = max(0, int(round(float(seconds) * 1000)))
    h, rem = divmod(total_ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1000)
    return h, m, s, ms


def _format_srt_time(seconds: float) -> str:
    h, m, s, ms = _normalize_media_time(seconds)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def _format_vtt_time(seconds: float) -> str:
    h, m, s, ms = _normalize_media_time(seconds)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def _subtitle_cues(recording: Recording) -> Iterator[tuple[float, float, str]]:
    segments = recording.transcript_segments or []
    if not segments and recording.raw_transcript:
        segments = [{"start": 0.0, "end": recording.duration_seconds or 10.0, "text": recording.raw_transcript}]

    for segment in segments:
        # Blank lines end the cue in SRT and WebVTT.
        text = "\n".join(line.strip() for line in str(segment.get("text") or "").splitlines() if line.strip())
        if text:
            yield float(segment.get("start", 0)), float(segment.get("end", 0)), text


@router.get("/{recording_id}/export/srt")
async def export_srt(recording_id: str, db: DbSession):
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    srt_lines: list[str] = []
    for i, (start, end, text) in enumerate(_subtitle_cues(rec), start=1):
        srt_lines.append(f"{i}\n{_format_srt_time(start)} --> {_format_srt_time(end)}\n{text}\n")

    content = "\n".join(srt_lines)
    safe_title = "".join(c for c in (rec.title or "transcricao") if c not in '"\r\n').strip() or "transcricao"
    return Response(
        content=content,
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": export_md.content_disposition(f"{safe_title}.srt")},
    )


@router.get("/{recording_id}/export/vtt")
async def export_vtt(recording_id: str, db: DbSession):
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    vtt_lines: list[str] = ["WEBVTT\n"]
    for start, end, text in _subtitle_cues(rec):
        vtt_lines.append(f"{_format_vtt_time(start)} --> {_format_vtt_time(end)}\n{escape(text, quote=False)}\n")

    content = "\n".join(vtt_lines)
    safe_title = "".join(c for c in (rec.title or "transcricao") if c not in '"\r\n').strip() or "transcricao"
    return Response(
        content=content,
        media_type="text/vtt; charset=utf-8",
        headers={"Content-Disposition": export_md.content_disposition(f"{safe_title}.vtt")},
    )


@router.get("/{recording_id}/search")
async def search_recording(
    recording_id: str,
    db: DbSession,
    q: str = Query(..., min_length=2, description="Termo de busca na transcrição e nos documentos"),
    limit: int = Query(10, ge=1, le=30),
) -> dict:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    from ..services import retrieval

    docs = [
        {"filename": d.filename, "doc_type": d.doc_type, "content_text": d.content_text}
        for d in (rec.documents or [])
    ]
    chunks = retrieval.collect_chunks(
        transcript_segments=rec.transcript_segments,
        raw_transcript=rec.raw_transcript,
        documents=docs,
    )
    ranked = retrieval.rank_chunks(q, chunks, top_k=limit)
    return {"query": q, "count": len(ranked), "results": ranked}


@router.get("/{recording_id}/export/markdown")
async def export_markdown(
    recording_id: str,
    db: DbSession,
    obsidian: bool = Query(False, description="Inclui front-matter YAML (tags/metadados) do Obsidian"),
):
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    content = export_md.build_markdown(rec, obsidian=obsidian)
    return Response(
        content=content,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": export_md.content_disposition(export_md.markdown_filename(rec))},
    )


@router.get("/{recording_id}/export/anki")
async def export_anki(recording_id: str, db: DbSession):
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    content = export_md.build_anki(rec)
    return Response(
        content=content,
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": export_md.content_disposition(export_md.anki_filename(rec))},
    )


# ---------------------------------------------------------------- audio playback and download

@router.api_route("/{recording_id}/audio/download", methods=["GET", "HEAD"])
async def download_audio(
    recording_id: str, db: DbSession, request: Request,
    format: Literal["original", "stored", "wav", "mp3", "flac", "opus", "m4a"] = "original",
):
    converted = format not in ("original", "stored")
    if converted and format not in await asyncio.to_thread(audio_files.download_formats):
        raise HTTPException(415, "Formato de download indisponível neste servidor ou aparelho.")
    async with audio_files.change_lock:
        rec = await db.get(Recording, recording_id)
        if rec is None:
            raise _raise_not_found()
        path = _available_audio(rec, original_first=format != "stored")
        if path is None:
            raise HTTPException(404, "Arquivo de áudio não encontrado em disco.")
        name = (rec.original_filename or "hianoter").replace("\\", "/").rsplit("/", 1)[-1]
        ext = audio_extension(format) if converted else path.suffix
        needs_conversion = converted and (format == "opus" or ext != path.suffix.lower())
        filename = f"{Path(name).stem or 'hianoter'}{ext}"
        media_type = _audio_media_type(ext)
        headers = {"X-HiAnoter-Filename": quote(filename, safe=""), "Cache-Control": "no-store"}
        if request.method == "HEAD":
            if not needs_conversion:
                audio_files.touch(path)  # Keep the selected format while the Android picker is open.
                headers["Content-Length"] = str(path.stat().st_size)
            headers["Content-Disposition"] = export_md.content_disposition(filename)
            response = Response(media_type=media_type, headers=headers)
            if needs_conversion:
                del response.headers["Content-Length"]  # Size is known only after encoding.
            return response
        if not needs_conversion:
            return audio_files.LeasedAudioResponse(path, filename=filename, media_type=media_type, headers=headers)
        release = audio_files.acquire(path)
    try:
        await db.rollback()  # Close the read transaction before encoding potentially long audio.
        return await audio_files.export_audio(path, format, filename=filename, media_type=media_type, headers=headers)
    except Exception as exc:
        logger.warning("Falha ao preparar download em %s para %s: %s", format, recording_id, exc)
        raise HTTPException(422, "Não foi possível converter o áudio para o formato escolhido.") from exc
    finally:
        release()


def _audio_media_type(ext: str) -> str:
    return {
        ".m4a": "audio/mp4",
        ".aac": "audio/aac",
        ".flac": "audio/flac",
        ".ogg": "audio/ogg",
        ".wma": "audio/x-ms-wma",
    }.get(ext.lower()) or mimetypes.guess_type(f"audio{ext}")[0] or "application/octet-stream"


def _available_audio(rec: Recording, *, original_first: bool = False) -> Path | None:
    paths = (rec.original_file_path, rec.file_path) if original_first else (rec.file_path, rec.original_file_path)
    for raw_path in paths:
        if raw_path and (path := Path(raw_path)).is_file():
            return path
    return None

@router.get("/{recording_id}/audio")
async def get_audio(request: Request, recording_id: str, db: DbSession):
    async with audio_files.change_lock:
        rec = await db.get(Recording, recording_id)
        if rec is None:
            raise _raise_not_found()
        path = _available_audio(rec)
        if path is None:
            if rec.status in (RecordingStatus.QUEUED.value, RecordingStatus.DRAFT.value) or not rec.file_path:
                raise HTTPException(status_code=404, detail="Áudio ainda não disponível.")
            raise HTTPException(status_code=404, detail="Arquivo de áudio não encontrado em disco.")
        audio_files.touch(path)
        return audio_files.LeasedAudioResponse(
            path, filename=rec.original_filename or None, media_type=_audio_media_type(path.suffix),
            content_disposition_type="inline", headers={"Cache-Control": "no-cache"},
        )


@router.post("/{recording_id}/transcription/cancel", response_model=RecordingDetail)
async def cancel_transcription(recording_id: str, db: DbSession):
    if await db.get(Recording, recording_id) is None:
        raise _raise_not_found()
    await db.rollback()
    if not await queue.cancel(recording_id):
        raise HTTPException(status_code=409, detail="Esta gravação não tem uma transcrição ativa para cancelar.")
    return await get_recording(recording_id, db)


# ---------------------------------------------------------------- SSE streams

@router.get("/events/stream")
async def stream_all_events(request: Request):
    """Stream SSE global para todas as alterações do workspace em tempo real."""
    async def event_generator():
        q = None
        try:
            yield ": connected\n\n"
            q = await hub.subscribe("*")
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event, data = await asyncio.wait_for(q.get(), timeout=1.0)
                    yield f"event: {event}\ndata: {json.dumps(data)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        except (asyncio.CancelledError, GeneratorExit):
            return
        finally:
            if q is not None:
                await hub.unsubscribe("*", q)
        yield ": stream closed\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


@router.get("/{recording_id}/stream")
async def stream_recording(request: Request, recording_id: str, db: DbSession):
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()

    async def event_generator():
        q = None
        try:
            yield ": connected\n\n"
            # Snapshot inicial com metadados para sincronização instantânea
            snapshot = {
                "id": rec.id,
                "title": rec.title,
                "status": rec.status,
                "progress_pct": rec.progress_pct,
                "error_message": rec.error_message,
                "summary_style": rec.summary_style,
                "active_summary_id": rec.active_summary_id,
                "active_transcription_id": rec.active_transcription_id,
                "documents_count": len(rec.documents or []),
                "summary_preview": (rec.summary_markdown[:180] + "…") if rec.summary_markdown else None,
            }
            yield f"event: progress\ndata: {json.dumps(snapshot)}\n\n"

            # Mantém a conexão aberta para eventos contínuos (resumos sob demanda, mapas mentais, anexos, etc.)
            q = await hub.subscribe(recording_id)
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event, data = await asyncio.wait_for(q.get(), timeout=1.0)
                    yield f"event: {event}\ndata: {json.dumps(data)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        except (asyncio.CancelledError, GeneratorExit):
            return
        finally:
            if q is not None:
                await hub.unsubscribe(recording_id, q)
        yield ": stream closed\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


# ---------------------------------------------------------------- retry

@router.post("/{recording_id}/retry", response_model=RecordingDetail)
async def retry_recording(recording_id: str, db: DbSession) -> RecordingDetail:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    if queue.is_pending(recording_id):
        raise HTTPException(status_code=409, detail="A tentativa anterior está finalizando. Tente novamente em instantes.")
    resumable = (
        rec.status in (RecordingStatus.FAILED.value, RecordingStatus.DRAFT.value)
        or (rec.status == RecordingStatus.COMPLETED.value and not rec.summary_markdown)
    )
    if not resumable:
        raise HTTPException(
            status_code=409,
            detail="Só é possível tentar novamente quando a gravação falhou, está em rascunho ou ficou sem resumo.",
        )
    if rec.notion_export_status == NotionExportStatus.EXPORTING.value:
        raise HTTPException(status_code=409, detail="Aguarde a exportação para o Notion concluir.")

    try:
        cfg = get_settings().get_new_transcription_config(rec.transcription_provider, rec.whisper_model)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    rec.transcription_provider = cfg["provider"]
    rec.whisper_model = cfg["model"] or None
    rec.status = RecordingStatus.QUEUED.value
    rec.progress_pct = 0
    rec.error_message = None
    rec.summary_error_message = None
    rec.retry_count += 1
    rec.audio_preprocessing_stage = None
    await db.commit()

    queue.enqueue(recording_id)
    logger.info("[api] retry agendado: %s (tentativa %d)", recording_id, rec.retry_count)
    await publish_event(recording_id, "progress", {
        "title": rec.title,
        "status": RecordingStatus.QUEUED.value,
        "progress_pct": 0,
        "retry_count": rec.retry_count,
        "queue_position": queue.position_for(recording_id),
    })
    await db.refresh(rec)
    detail = RecordingDetail.model_validate(rec)
    detail.mindmap_generating = summary_job.is_mindmap_running(recording_id)
    return detail


# ---------------------------------------------------------------- export to Notion

@router.post("/{recording_id}/export-notion", response_model=RecordingDetail)
async def export_notion(recording_id: str, db: DbSession) -> RecordingDetail:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    if rec.status != RecordingStatus.COMPLETED.value:
        raise HTTPException(status_code=409, detail="A gravação precisa estar COMPLETED para exportar.")

    claimed = await db.execute(
        update(Recording)
        .where(
            Recording.id == recording_id,
            Recording.status == RecordingStatus.COMPLETED.value,
            Recording.notion_export_status.is_distinct_from(NotionExportStatus.EXPORTING.value),
        )
        .values(notion_export_status=NotionExportStatus.EXPORTING.value, notion_error_message=None)
    )
    if not claimed.rowcount:
        raise HTTPException(status_code=409, detail="A sessão está em processamento ou já está sendo exportada.")
    await db.commit()
    await publish_event(recording_id, "notion_updated", {
        "title": rec.title,
        "notion_export_status": NotionExportStatus.EXPORTING.value,
    })

    try:
        page_id, page_url = await asyncio.to_thread(export_to_notion, rec)
    except NotionConfigError as exc:
        rec.notion_export_status = NotionExportStatus.FAILED.value
        rec.notion_error_message = str(exc)
        await db.commit()
        await publish_event(recording_id, "notion_updated", {
            "title": rec.title,
            "notion_export_status": NotionExportStatus.FAILED.value,
            "notion_error_message": str(exc),
        })
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except NotionExportError as exc:
        rec.notion_export_status = NotionExportStatus.FAILED.value
        rec.notion_error_message = str(exc)
        await db.commit()
        await publish_event(recording_id, "notion_updated", {
            "title": rec.title,
            "notion_export_status": NotionExportStatus.FAILED.value,
            "notion_error_message": str(exc),
        })
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    rec.notion_export_status = NotionExportStatus.EXPORTED.value
    rec.notion_page_id = page_id
    rec.notion_page_url = page_url
    await db.commit()
    logger.info("[api] exportado para o Notion: %s -> %s", recording_id, page_url)
    await publish_event(recording_id, "notion_updated", {
        "title": rec.title,
        "notion_export_status": NotionExportStatus.EXPORTED.value,
        "notion_page_url": page_url,
    })
    await db.refresh(rec)
    return RecordingDetail.model_validate(rec)


# ---------------------------------------------------------------- delete

def _remove_document_files(doc: RecordingDocument) -> None:
    if not doc.file_path:
        return
    try:
        settings = get_settings()
        path = Path(doc.file_path).resolve()
        if not path.is_relative_to(settings.data_path.resolve()):
            return
        directory = document_asset_root(doc, settings.documents_path)
        if path.parent == directory and directory.name == doc.id and directory.is_dir():
            shutil.rmtree(directory)
        else:
            path.unlink(missing_ok=True)
    except OSError:
        logger.warning("[api] nao conseguiu apagar documento %s", doc.file_path)


async def _remove_files(rec: Recording) -> None:
    """Remove uploads/áudio/documentos do disco com segurança (nunca fora do DATA_DIR)."""
    base = get_settings().data_path.resolve()
    from ..services.audio_preprocessing import remove_cached_audio

    await asyncio.to_thread(remove_cached_audio, base, rec.id)
    for attr in ("original_file_path", "file_path"):
        path = getattr(rec, attr)
        if not path:
            continue
        try:
            p = Path(path).resolve()
            if p.is_relative_to(base):
                p.unlink(missing_ok=True)
        except OSError:
            logger.warning("[api] nao conseguiu apagar arquivo %s", path)

    for doc in (rec.documents or []):
        await asyncio.to_thread(_remove_document_files, doc)


@router.delete("/{recording_id}", status_code=200)
async def delete_recording(recording_id: str, db: DbSession) -> dict:
    rec = await db.get(Recording, recording_id)
    if rec is None:
        raise _raise_not_found()
    if rec.status in (RecordingStatus.TRANSCRIBING.value, RecordingStatus.SUMMARIZING.value):
        raise HTTPException(status_code=409, detail="A gravação está em processamento; aguarde terminar para excluir.")
    await _remove_files(rec)
    await db.delete(rec)
    await db.commit()
    logger.info("[api] gravação excluída: %s", recording_id)
    await publish_event(recording_id, "deleted", {"deleted": [recording_id]})
    return {"ok": True, "deleted": [recording_id]}


class BulkDeleteRequest(BaseModel):
    ids: list[str] = []
    all: bool = False


@router.delete("", status_code=200)
async def delete_recordings_bulk(payload: BulkDeleteRequest, db: DbSession) -> dict:
    """Exclui várias: corpo JSON `{ids: [...]}` ou `{all: true}` (todas)."""

    if payload.all:
        result = await db.execute(select(Recording.id))
        ids = [row[0] for row in result.all()]
    else:
        ids = payload.ids or []

    if not ids:
        return {"ok": True, "deleted": [], "removed": 0}

    deleted: list[str] = []
    for rid in ids:
        rec = await db.get(Recording, rid)
        if rec is None:
            continue
        if rec.status in (RecordingStatus.TRANSCRIBING.value, RecordingStatus.SUMMARIZING.value):
            continue
        await _remove_files(rec)
        await db.delete(rec)
        deleted.append(rid)
    await db.commit()
    logger.info("[api] %d gravação(ões) excluída(s) via bulk", len(deleted))
    for rid in deleted:
        await publish_event(rid, "deleted", {"deleted": deleted})
    return {"ok": True, "deleted": deleted, "removed": len(deleted)}
