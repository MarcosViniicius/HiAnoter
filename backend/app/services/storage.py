"""Gestão de armazenamento: medição de uso, compactação e limpeza.

- Compactação de áudio: converte os arquivos normalizados para o formato leve
  configurado (flac/opus), atualizando o banco — sem perder dados (flac é lossless).
- Limpeza: remove diretórios de documentos órfãos e ZIPs de backup temporários.
"""

from __future__ import annotations

import logging
import os
import tempfile
import time
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import load_only, noload

from ..config import get_settings
from ..database import async_session
from ..models import Recording, RecordingDocument
from .ffmpeg import audio_extension, ffmpeg_available, transcode_audio

logger = logging.getLogger("hinoter.storage")

BACKUP_TEMP_SUBDIR = "hianoter_backups"


def _dir_size(path: Path) -> tuple[int, int]:
    """Retorna (bytes, nº de arquivos) recursivamente, tolerante a erros."""
    total = 0
    count = 0
    if not path.exists():
        return 0, 0
    for p in path.rglob("*"):
        try:
            if p.is_file():
                total += p.stat().st_size
                count += 1
        except OSError:
            continue
    return total, count


def _db_size(path: Path) -> int:
    total = 0
    for suffix in ("", "-wal", "-shm"):
        p = Path(str(path) + suffix)
        try:
            if p.is_file():
                total += p.stat().st_size
        except OSError:
            continue
    return total


def _backup_temp_dir() -> Path:
    return Path(tempfile.gettempdir()) / BACKUP_TEMP_SUBDIR


def usage() -> dict[str, Any]:
    """Snapshot do uso de disco por categoria."""
    s = get_settings()
    categories: list[dict[str, Any]] = []

    def add(name: str, path: Path, kind: str = "dir") -> int:
        if kind == "db":
            size = _db_size(path)
            count = 0
        else:
            size, count = _dir_size(path)
        categories.append({"key": name, "bytes": size, "files": count, "path": str(path)})
        return size

    total = 0
    total += add("audio", s.audio_path)
    total += add("audio_preprocessing", s.data_path / "audio-preprocessing")
    total += add("uploads", s.uploads_path)
    total += add("documents", s.documents_path)
    total += add("models", s.data_path / "models")
    total += add("database", s.data_path / "hinoter.db", kind="db")
    total += add("temp_backups", _backup_temp_dir())

    return {
        "data_dir": str(s.data_path),
        "audio_format": s.audio_format,
        "keep_original_upload": s.keep_original_upload,
        "total_bytes": total,
        "categories": sorted(categories, key=lambda c: c["bytes"], reverse=True),
    }


async def compact(
    target_format: str | None = None,
    *,
    remove_orphan_docs: bool = True,
    clean_temp: bool = True,
    temp_older_than_minutes: int = 60,
) -> dict[str, Any]:
    """Compacta o acervo existente. Retorna estatísticas (bytes liberados)."""
    s = get_settings()
    fmt = (target_format or s.audio_format or "flac").lower()
    ext = audio_extension(fmt)
    freed = 0
    converted = 0
    originals_removed = 0
    convert_errors: list[str] = []

    # 1. Áudio normalizado → formato leve (+ descarte de originais se configurado)
    if ffmpeg_available():
        async with async_session() as db:
            rows = (
                await db.execute(
                    select(Recording)
                    .options(
                        load_only(
                            Recording.id,
                            Recording.file_path,
                            Recording.original_file_path,
                            Recording.original_audio_protected,
                            Recording.status,
                            Recording.title,
                        ),
                        noload(Recording.documents),
                        noload(Recording.transcription_versions),
                        noload(Recording.summary_versions),
                    )
                )
            ).scalars().all()

            for rec in rows:
                if rec.status in ("QUEUED", "TRANSCRIBING"):
                    continue
                if not rec.file_path:
                    continue
                src = Path(rec.file_path)
                if not src.is_file():
                    continue
                from .. import platform

                if src.suffix.lower() != ext and platform.supports_storage_transcoding():
                    dst = s.audio_path / f"{rec.id}{ext}"
                    try:
                        old_size = src.stat().st_size
                        await transcode_audio(src, dst, fmt)
                        new_size = dst.stat().st_size
                        rec.file_path = str(dst)
                        await db.commit()
                        converted += 1
                        freed += max(0, old_size - new_size)
                        # Descarta o arquivo antigo se sobrou (ex.: fallback manteve o .wav)
                        if dst.resolve() != src.resolve() and src.is_file() and not (
                            rec.original_audio_protected and rec.original_file_path and src.resolve() == Path(rec.original_file_path).resolve()
                        ):
                            try:
                                src.unlink()
                            except OSError:
                                pass
                    except Exception as exc:  # noqa: BLE001
                        convert_errors.append(f"{rec.id}: {exc}")
                        logger.warning("[storage] falha ao compactar %s: %s", rec.id, exc)
                        continue

                # 1b. Descarta o upload original (só se o normalizado existir)
                if not s.keep_original_upload and not rec.original_audio_protected and rec.original_file_path:
                    try:
                        orig = Path(rec.original_file_path).resolve()
                        norm = Path(rec.file_path).resolve()
                        if (
                            orig.is_file()
                            and orig != norm
                            and str(orig).startswith(str(s.data_path.resolve()))
                        ):
                            size = orig.stat().st_size
                            orig.unlink()
                            originals_removed += 1
                            freed += size
                    except OSError:
                        pass

    # 2. Diretórios de documentos órfãos
    orphans_removed = 0
    orphan_bytes = 0
    if remove_orphan_docs and s.documents_path.exists():
        async with async_session() as db:
            valid_ids = set((await db.execute(select(RecordingDocument.id))).scalars().all())
        for child in s.documents_path.iterdir():
            if not child.is_dir() or child.name in valid_ids:
                continue
            size, _ = _dir_size(child)
            try:
                import shutil

                shutil.rmtree(child, ignore_errors=True)
                orphans_removed += 1
                orphan_bytes += size
            except OSError:
                pass

    # 2b. Arquivos de áudio/upload órfãos (sem gravação apontando para eles)
    orphan_files_removed = 0
    orphan_file_bytes = 0
    cutoff_files = time.time() - 3600  # 1h de carência (não mexe em uploads em curso)
    async with async_session() as db:
        ref_paths: set[str] = set()
        for fp, ofp in (await db.execute(select(Recording.file_path, Recording.original_file_path))).all():
            for raw in (fp, ofp):
                if raw:
                    try:
                        ref_paths.add(str(Path(raw).resolve()))
                    except OSError:
                        continue
    for folder in (s.audio_path, s.uploads_path):
        if not folder.exists():
            continue
        for f in folder.iterdir():
            try:
                if not f.is_file():
                    continue
                resolved = str(f.resolve())
                if resolved in ref_paths or f.stat().st_mtime >= cutoff_files:
                    continue
                size = f.stat().st_size
                f.unlink()
                orphan_files_removed += 1
                orphan_file_bytes += size
            except OSError:
                continue

    # 4. Modelos de IA não usados (mantém o do motor ativo e os usados recentemente)
    models_removed = 0
    models_freed = 0
    try:
        from . import model_cache

        ev = await model_cache.evict_unused()
        models_removed = len(ev.get("removed", []))
        models_freed = int(ev.get("freed_bytes", 0))
    except Exception as exc:  # noqa: BLE001
        logger.warning("[storage] falha ao limpar modelos: %s", exc)

    # 5. ZIPs de backup temporários antigos
    temp_removed = 0
    temp_bytes = 0
    if clean_temp:
        tmp = _backup_temp_dir()
        cutoff = time.time() - temp_older_than_minutes * 60
        if tmp.exists():
            for f in tmp.glob("*.zip"):
                try:
                    if f.stat().st_mtime < cutoff:
                        size = f.stat().st_size
                        f.unlink()
                        temp_removed += 1
                        temp_bytes += size
                except OSError:
                    continue

    freed += orphan_bytes + orphan_file_bytes + temp_bytes + models_freed
    logger.info(
        "[storage] compactação: %d convertidos, %d originais removidos, %d órfãos, %d arquivos órfãos, %d modelos, %d temporários, %.1f MB liberados",
        converted, originals_removed, orphans_removed, orphan_files_removed, models_removed, temp_removed, freed / 1_048_576,
    )
    return {
        "target_format": fmt,
        "converted": converted,
        "originals_removed": originals_removed,
        "convert_errors": convert_errors[:10],
        "orphan_dirs_removed": orphans_removed,
        "orphan_files_removed": orphan_files_removed,
        "models_removed": models_removed,
        "models_freed_bytes": models_freed,
        "temp_backups_removed": temp_removed,
        "freed_bytes": freed,
    }
