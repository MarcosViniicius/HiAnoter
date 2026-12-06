"""Background pipeline: normalize -> transcribe (real % progress) -> summarize (chunked LLM)."""

from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path
from threading import Event
from typing import Any

from sqlalchemy import select, update

from . import device as device_mod
from .config import get_settings
from .database import async_session
from .events import hub
from .models import NotionExportStatus, Project, Recording, RecordingStatus
from .services.ffmpeg import FfmpegError, audio_extension, transcode_audio
from .services.transcription import ensure_model, transcribe_sync

logger = logging.getLogger("hinoter.pipeline")

settings = get_settings()

POLL_INTERVAL = 0.5
TRANSCRIPTION_STALL_SECONDS = 720
TRANSCRIPTION_DEADLINE_SECONDS = 4 * 3600


def _readable_error(exc: BaseException) -> str:
    msg = str(exc) or type(exc).__name__
    if msg.startswith("(") and ")" in msg:
        msg = msg[msg.index(")") + 1 :].strip(" :")
    return msg[:500]


def _discard_original_upload(recording: Recording) -> None:
    """Apaga o upload original (com guarda sob DATA_DIR) para economizar espaço."""
    if not recording.original_file_path:
        return
    try:
        base = get_settings().data_path.resolve()
        p = Path(recording.original_file_path).resolve()
        # No Android o file_path pode ser o próprio original; não apagar a única cópia.
        if recording.file_path and Path(recording.file_path).resolve() == p:
            return
        from .services.audio_files import in_use

        if p.is_relative_to(base) and p.is_file() and not in_use(p):
            p.unlink(missing_ok=True)
            logger.info("[pipeline] original descartado após normalizar: %s", p.name)
    except OSError:
        logger.warning("[pipeline] nao foi possivel apagar o original %s", recording.original_file_path)


def _llm_ready(s) -> bool:
    """Só auto-resume se houver um provedor de IA utilizável (evita erro desnecessário)."""
    try:
        cfg = s.get_effective_llm_config()
    except Exception:  # noqa: BLE001
        return False
    if cfg.get("provider") in ("custom", "hianoter"):
        return True
    key = cfg.get("api_key") or ""
    return bool(key and s.is_real_secret(key))


def _maybe_auto_summarize(recording: Recording) -> None:
    """Dispara o resumo em segundo plano quando habilitado (não bloqueia a fila)."""
    if recording.execution_mode == "MATERIALS":
        return
    s = get_settings()
    if not s.auto_summarize or recording.llm_provider == "none":
        return
    if not recording.llm_provider and not _llm_ready(s):
        return
    from .services.summary_job import gather_and_run_summary

    asyncio.create_task(gather_and_run_summary(
        recording.id, style=recording.summary_style, llm_provider=recording.llm_provider,
    ))
    logger.info("[pipeline] auto-resumo agendado para %s", recording.id)


async def publish_state(recording: Recording, event: str = "progress") -> None:
    data: dict[str, Any] = {
        "id": recording.id,
        "title": recording.title,
        "status": recording.status,
        "progress_pct": recording.progress_pct,
        "duration_seconds": recording.duration_seconds,
        "summary_style": recording.summary_style,
        "active_transcription_id": recording.active_transcription_id,
        "active_summary_id": recording.active_summary_id,
        "audio_preprocessing_stage": recording.audio_preprocessing_stage,
    }
    data["error_message"] = recording.error_message
    try:
        from .queue import queue as _queue
        pos = _queue.position_for(recording.id)
        if pos is not None:
            data["queue_position"] = pos
    except Exception:  # noqa: BLE001
        pass
    await hub.publish(recording.id, event, data)
    if event in ("done", "error"):
        from . import platform

        platform.notify_background_transcription_result(recording.id, event == "done")


async def recover_stale_recordings() -> list[str]:
    """Re-enfileira jobs interrompidos por restart (fila persistente via DB).

    TRANSCRIBING/SUMMARIZING órfãos voltam para QUEUED para o worker retomar.
    Retorna os ids para re-enfileirar após `queue.start()`.
    """
    from .models import RecordingStatus as _RS

    async with async_session() as db:
        await db.execute(
            update(Recording)
            .where(Recording.notion_export_status == NotionExportStatus.EXPORTING.value)
            .values(
                notion_export_status=NotionExportStatus.FAILED.value,
                notion_error_message="O envio para o Notion foi interrompido. Tente novamente.",
            )
        )
        result = await db.execute(
            select(Recording).where(
                Recording.status.in_([_RS.TRANSCRIBING.value, _RS.SUMMARIZING.value, _RS.QUEUED.value])
            )
        )
        stale = result.scalars().all()
        ids: list[str] = []
        for rec in stale:
            rec.audio_preprocessing_stage = None
            if rec.status == _RS.SUMMARIZING.value:
                rec.status = _RS.COMPLETED.value
                rec.summary_error_message = "A geração do resumo foi interrompida. Gere o resumo novamente para continuar."
                continue
            if rec.status in (_RS.TRANSCRIBING.value, _RS.SUMMARIZING.value):
                rec.status = _RS.QUEUED.value
                rec.error_message = (
                    "Processamento interrompido pelo restart — re-enfileirado automaticamente."
                )
                logger.warning("[pipeline] %s re-enfileirado apos restart do backend", rec.id)
            ids.append(rec.id)
        await db.commit()
        return ids


async def mark_interrupted_transcription(recording_id: str) -> None:
    async with async_session() as db:
        rec = await db.get(Recording, recording_id)
        if rec is None or rec.status not in (RecordingStatus.QUEUED.value, RecordingStatus.TRANSCRIBING.value):
            return
        rec.status = RecordingStatus.FAILED.value
        rec.audio_preprocessing_stage = None
        rec.error_message = "A transcrição foi interrompida. O áudio está salvo. Toque em Tentar novamente."
        await db.commit()
        await publish_state(rec, event="error")


async def restore_cancelled_recording(recording_id: str) -> bool:
    async with async_session() as db:
        rec = await db.get(Recording, recording_id)
        if rec is None or rec.status not in (RecordingStatus.QUEUED.value, RecordingStatus.TRANSCRIBING.value):
            return False
        has_transcription = bool(rec.active_transcription_id or rec.raw_transcript)
        rec.status = RecordingStatus.COMPLETED.value if has_transcription else RecordingStatus.DRAFT.value
        rec.progress_pct = 100 if has_transcription else 0
        rec.error_message = None
        rec.audio_preprocessing_stage = None
        await db.commit()
        await publish_state(rec, event="progress")
        return True


async def _run_transcription(
    recording: Recording,
    db,
    provider: str | None = None,
    model: str | None = None,
    language: str | None = None,
    audio_source: Path | None = None,
    progress_start: int = 0,
) -> None:
    s = get_settings()
    cfg = s.get_effective_transcription_config(provider, model)
    effective_provider = cfg["provider"]
    project = await db.get(Project, recording.project_id) if recording.project_id else None
    description = " ".join((recording.transcription_context or "").split())[:300]
    terms = " ".join((recording.transcription_terms or "").split())
    glossary = ", ".join(project.glossary or []) if project else ""
    vocabulary = ", ".join(part for part in (terms, glossary) if part)[:330]
    context = ". ".join(part for part in (description, vocabulary) if part)
    prompt_options = {"prompt": context} if context else {}
    progress: dict[str, int] = {"pct": 0}
    transcription_path = str(audio_source) if audio_source is not None else str(recording.file_path)

    def on_progress(pct: int) -> None:
        progress["pct"] = progress_start + int(pct * (100 - progress_start) / 100)

    stop = Event()
    if effective_provider != "local":
        from .services.transcription import transcribe_cloud
        engine_name = effective_provider
        model_name = cfg["model"]

        recording.progress_pct = max(15, progress_start)
        await db.commit()
        await publish_state(recording)

        task = asyncio.create_task(
            transcribe_cloud(
                transcription_path,
                provider=effective_provider,
                model=model_name,
                language=language,
                on_progress=on_progress,
                **prompt_options,
            )
        )
    else:
        # Local whisper (faster-whisper ou whisper-cpp)
        model_name = model or str(s.whisper_model)
        try:
            loaded_model = await asyncio.wait_for(ensure_model(model_name), timeout=TRANSCRIPTION_STALL_SECONDS)
        except TimeoutError as exc:
            raise TimeoutError("O modelo local demorou para carregar. O áudio está salvo. Tente novamente.") from exc
        engine_name = str(device_mod.get_current().engine)

        task = asyncio.create_task(
            asyncio.to_thread(
                transcribe_sync, transcription_path, on_progress,
                language=language, model=loaded_model, model_name=model_name, engine=engine_name,
                should_stop=stop.is_set,
                **prompt_options,
            )
        )

    last_pct = recording.progress_pct
    loop = asyncio.get_running_loop()
    last_progress_at = started_at = loop.time()
    try:
        while not task.done():
            await asyncio.sleep(POLL_INTERVAL)
            pct = progress["pct"]
            now = loop.time()
            if last_pct < pct < 100:
                last_pct = pct
                last_progress_at = now
                recording.progress_pct = pct
                await db.commit()
                await publish_state(recording)
            if not task.done() and (now - last_progress_at >= TRANSCRIPTION_STALL_SECONDS
                                    or now - started_at >= TRANSCRIPTION_DEADLINE_SECONDS):
                raise TimeoutError("A transcrição excedeu o tempo de espera. O áudio está salvo. Toque em Tentar novamente.")
        text, segments, duration = await task
    finally:
        stop.set()
        if effective_provider != "local":
            task.cancel()
        await asyncio.gather(task, return_exceptions=True)

    # Busca próxima versão de transcrição
    from .models import TranscriptionVersion
    res_count = await db.execute(
        select(TranscriptionVersion).where(TranscriptionVersion.recording_id == recording.id)
    )
    existing_tvs = res_count.scalars().all()
    next_version = len(existing_tvs) + 1

    import uuid
    tv_id = str(uuid.uuid4())
    tv = TranscriptionVersion(
        id=tv_id,
        recording_id=recording.id,
        version_number=next_version,
        engine=engine_name,
        model_name=model_name,
        duration_seconds=duration,
        raw_transcript=text,
        transcript_segments=segments,
        status="COMPLETED",
    )
    db.add(tv)

    recording.progress_pct = 100
    recording.duration_seconds = duration
    recording.raw_transcript = text
    recording.transcript_segments = segments
    recording.active_transcription_id = tv_id
    recording.status = RecordingStatus.COMPLETED.value
    await db.commit()
    await publish_state(recording, event="done")
    logger.info(
        "[pipeline] %s transcrito com sucesso (v%d / %.1fs / %d segmentos / engine=%s:%s)",
        recording.id, next_version, duration, len(segments), engine_name, model_name,
    )


async def process_recording(
    recording_id: str,
    provider: str | None = None,
    model: str | None = None,
    language: str | None = None,
) -> None:
    async with async_session() as db:
        recording = await db.get(Recording, recording_id)
        if recording is None:
            logger.warning("[pipeline] %s nao encontrado; job ignorado", recording_id)
            return
        if recording.status in (RecordingStatus.TRANSCRIBING.value, RecordingStatus.SUMMARIZING.value):
            logger.info("[pipeline] %s ja em processamento; job ignorado", recording_id)
            return

        recording.status = RecordingStatus.TRANSCRIBING.value
        recording.progress_pct = 0
        recording.error_message = None
        recording.audio_preprocessing_stage = None
        await db.commit()
        await publish_state(recording)

        try:
            # --- 1. Normalize with ffmpeg -----------------------------------
            if not recording.file_path:
                if not recording.original_file_path or not Path(recording.original_file_path).exists():
                    raise FfmpegError("Arquivo de audio original nao foi encontrado em disco.")
                s = get_settings()
                from . import platform

                if platform.should_reuse_original_audio():
                    # App Android: reutiliza o arquivo enviado/gravado (webm/opus/m4a).
                    # A decodificação para o Whisper é sob demanda via MediaCodec;
                    # copiar para audio/ só duplicava bytes idênticos no armazenamento.
                    recording.file_path = recording.original_file_path
                else:
                    fmt = (s.audio_format or "flac").lower()
                    dest = s.audio_path / f"{recording.id}{audio_extension(fmt)}"
                    audio_path = await transcode_audio(Path(recording.original_file_path), dest, fmt)
                    recording.file_path = str(audio_path)
                await db.commit()

                # Opcional: descarta o original já normalizado (economiza espaço)
                if not s.keep_original_upload and not recording.original_audio_protected:
                    _discard_original_upload(recording)

            preparation = {}
            if recording.audio_preprocessing:
                from .services.audio_preprocessing import select_audio

                async def report_stage(stage: str, pct: int) -> None:
                    recording.audio_preprocessing_stage = stage
                    recording.progress_pct = max(recording.progress_pct, pct)
                    await db.commit()
                    await publish_state(recording)

                await report_stage("analyzing", 1)
                try:
                    source = await asyncio.wait_for(
                        select_audio(Path(recording.file_path), get_settings().data_path, recording.id, report_stage),
                        timeout=TRANSCRIPTION_STALL_SECONDS,
                    )
                except TimeoutError:
                    logger.warning("[pipeline] preparação excedeu o tempo para %s; usando o áudio salvo", recording.id)
                    source = Path(recording.file_path)
                recording.audio_preprocessing_stage = None
                recording.progress_pct = 25
                await db.commit()
                await publish_state(recording)
                preparation = {"audio_source": source, "progress_start": 25}

            # --- 2. Transcribe (Automático em segundo plano) ----------------
            await _run_transcription(
                recording,
                db,
                provider=provider or recording.transcription_provider,
                model=model or recording.whisper_model,
                language=language if language is not None else recording.language,
                **preparation,
            )

            # --- 3. Auto-resumo (opcional) ----------------------------------
            _maybe_auto_summarize(recording)

        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001
            logger.exception("[pipeline] falha em %s", recording_id)
            recording.status = RecordingStatus.FAILED.value
            recording.audio_preprocessing_stage = None
            recording.error_message = _readable_error(exc)
            await db.commit()
            await publish_state(recording, event="error")
