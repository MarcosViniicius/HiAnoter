"""Gestão de armazenamento: medição de uso, compactação e limpeza.

- Compactação de áudio: converte os arquivos normalizados para o formato leve
  configurado (flac/opus), atualizando o banco — sem perder dados (flac é lossless).
- Limpeza: remove diretórios de documentos órfãos e ZIPs de backup temporários.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import json
import logging
import os
import tempfile
import time
from pathlib import Path
from typing import Any
from uuid import uuid4

from sqlalchemy import select, update

from ..config import get_settings
from ..database import async_session
from ..models import Recording, RecordingDocument
from . import audio_files
from .ffmpeg import audio_extension

logger = logging.getLogger("hinoter.storage")

BACKUP_TEMP_SUBDIR = "hianoter_backups"
AUTO_CHECK_SECONDS = 60
_compact_lock = asyncio.Lock()
_LOSSLESS_EXTENSIONS = {".wav", ".flac", ".aif", ".aiff", ".caf", ".pcm"}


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
        "audio_format": audio_files.storage_format(s.audio_format),
        "storage_formats": audio_files.storage_formats(),
        "download_formats": audio_files.download_formats(),
        "last_auto_compaction_at": _last_automatic_at(s.data_path),
        "keep_original_upload": s.keep_original_upload,
        "total_bytes": total,
        "categories": sorted(categories, key=lambda c: c["bytes"], reverse=True),
    }


def _auto_state_path(parent: Path) -> Path:
    return parent / ".audio-compaction.json"


def _read_auto_state(parent: Path) -> dict:
    try:
        state = json.loads(_auto_state_path(parent).read_text(encoding="utf-8"))
        return state if isinstance(state, dict) else {}
    except (OSError, ValueError):
        return {}


def _last_automatic_at(parent: Path) -> str | None:
    value = _read_auto_state(parent).get("completed_at")
    if type(value) in (int, float):
        try:
            return dt.datetime.fromtimestamp(value, tz=dt.timezone.utc).isoformat()
        except (OverflowError, ValueError, OSError):
            pass
    return None


def _write_auto_state(parent: Path, state: dict) -> None:
    pending = parent / f".audio-compaction-{uuid4().hex}.tmp"
    try:
        pending.write_text(json.dumps(state), encoding="utf-8")
        pending.replace(_auto_state_path(parent))
    finally:
        pending.unlink(missing_ok=True)


async def run_scheduled_compaction(now: float | None = None) -> bool:
    actual_clock = now is None
    async with _compact_lock:
        s = get_settings()
        days = s.auto_compact_days
        current = time.time() if actual_clock else now
        state = _read_auto_state(s.data_path)
        started_at = state.get("started_at")
        if state.get("days", 0) != days or (days and type(started_at) not in (int, float)):
            state.update(days=days, started_at=current)
            _write_auto_state(s.data_path, state)
            return False
        if not days or current < started_at + days * 86400 or not await asyncio.to_thread(audio_files.storage_formats):
            return False
        state["started_at"] = current
        _write_auto_state(s.data_path, state)
        await _compact_audio(s, audio_files.storage_format(s.audio_format), automatic=True)
        state["completed_at"] = time.time() if actual_clock else current
        _write_auto_state(s.data_path, state)
    return True


async def automatic_compaction_loop() -> None:
    last_export_cleanup = float("-inf")
    while True:
        try:
            if time.monotonic() - last_export_cleanup >= 3600:
                await asyncio.to_thread(audio_files.clean_expired_exports)
                last_export_cleanup = time.monotonic()
            await run_scheduled_compaction()
        except Exception:
            logger.exception("[storage] falha na compactação automática")
        await asyncio.sleep(AUTO_CHECK_SECONDS)


def _owned_audio(path: Path, s) -> bool:
    resolved = path.resolve()
    return not path.is_symlink() and any(resolved.is_relative_to(folder.resolve()) for folder in (s.audio_path, s.uploads_path))


def _remove_audio(path: Path, s) -> int:
    if not _owned_audio(path, s) or audio_files.in_use(path):
        return 0
    try:
        size = path.stat().st_size
        path.unlink()
        return size
    except OSError:
        return 0


async def _compact_audio(s, fmt: str, *, automatic: bool) -> dict[str, Any]:
    result: dict[str, Any] = {"converted": 0, "originals_removed": 0, "convert_errors": [], "freed_bytes": 0}
    if fmt not in await asyncio.to_thread(audio_files.storage_formats):
        return result
    ext = audio_extension(fmt)
    async with async_session() as db:
        rows = (await db.execute(select(
            Recording.id, Recording.file_path, Recording.original_file_path, Recording.original_audio_protected,
        ).where(Recording.status == "COMPLETED", Recording.file_path.is_not(None)))).all()
    for rid, file_path, original_path, protected in rows:
        source = Path(file_path)
        original = Path(original_path) if original_path else None
        keep_original = s.keep_original_upload or protected
        original_is_source = original is not None and original.resolve() == source.resolve()
        replace = source.suffix.lower() != ext and not (keep_original and original_is_source)
        if automatic and source.suffix.lower() not in _LOSSLESS_EXTENSIONS:
            replace = False  # Avoid stacking lossy encodes on periodic runs.
        try:
            if not _owned_audio(source, s) or not source.is_file() or audio_files.in_use(source):
                continue
            if not replace and (keep_original or original is None or original_is_source or not original.is_file()):
                continue
            with tempfile.TemporaryDirectory(prefix=".compact-", dir=s.audio_path) as folder:
                pending = Path(folder) / f"audio{ext}"
                if replace:
                    await audio_files.convert(source, pending, fmt, for_storage=True)
                    replace = pending.stat().st_size < source.stat().st_size
                async with audio_files.change_lock:
                    if audio_files.in_use(source):
                        continue
                    discard_original = (
                        not keep_original and original is not None
                        and (replace or not original_is_source) and _owned_audio(original, s)
                        and original.is_file() and not audio_files.in_use(original)
                    )
                    if not replace and not discard_original:
                        continue
                    destination = s.audio_path / f"{uuid4().hex}{ext}"
                    values = {"file_path": str(destination)} if replace else {}
                    if discard_original:
                        values["original_file_path"] = None
                    # Revalidate the selected source and state before publishing the converted file.
                    async with async_session() as db:
                        changed = await db.execute(update(Recording).where(
                            Recording.id == rid, Recording.file_path == file_path,
                            Recording.original_file_path == original_path,
                            Recording.original_audio_protected == protected,
                            Recording.status == "COMPLETED",
                        ).values(**values))
                        if changed.rowcount != 1:
                            continue
                        if replace:
                            pending.replace(destination)
                        commit = asyncio.create_task(db.commit())
                        try:
                            await asyncio.shield(commit)
                        except asyncio.CancelledError:
                            await commit
                            raise
                        except Exception:
                            destination.unlink(missing_ok=True)
                            raise
                    if replace:
                        result["converted"] += 1
                        reclaimed = _remove_audio(source, s)
                        result["freed_bytes"] += max(0, reclaimed - destination.stat().st_size)
                    if discard_original:
                        size = _remove_audio(original, s) if not original_is_source else reclaimed if replace else 0
                        if size:
                            result["originals_removed"] += 1
                            if not original_is_source:
                                result["freed_bytes"] += size
        except Exception as exc:
            result["convert_errors"].append(f"{rid}: {exc}")
            logger.warning("[storage] falha ao compactar %s: %s", rid, exc)
        await asyncio.sleep(0)
    return result


async def compact(
    target_format: str | None = None,
    *,
    remove_orphan_docs: bool = True,
    clean_temp: bool = True,
    temp_older_than_minutes: int = 60,
) -> dict[str, Any]:
    async with _compact_lock:
        return await _compact_storage(target_format, remove_orphan_docs, clean_temp, temp_older_than_minutes)


async def _compact_storage(
    target_format: str | None, remove_orphan_docs: bool, clean_temp: bool, temp_older_than_minutes: int,
) -> dict[str, Any]:
    """Compacta o acervo existente. Retorna estatísticas (bytes liberados)."""
    s = get_settings()
    fmt = audio_files.storage_format((target_format or s.audio_format).lower())
    result = await _compact_audio(s, fmt, automatic=False)
    freed = result["freed_bytes"]
    converted = result["converted"]
    originals_removed = result["originals_removed"]
    convert_errors = result["convert_errors"]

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
                if resolved in ref_paths or f.is_symlink() or audio_files.in_use(f) or f.stat().st_mtime >= cutoff_files:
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
                    if f.stat().st_mtime < cutoff and not audio_files.in_use(f):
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
