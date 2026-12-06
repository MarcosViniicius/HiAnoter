"""Cache de modelos em disco com expiração por tempo de uso.

Objetivo: manter apenas os modelos realmente usados. Modelos sem uso por
`model_retention_days` dias são removidos do disco e baixados de novo
automaticamente quando voltarem a ser necessários.

- O modelo configurado no **motor ativo** nunca é removido.
- Modelos carregados em memória nunca são removidos.
- Uso registrado em `<DATA_DIR>/models/.usage.json` (throttle p/ evitar I/O).
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import tempfile
import threading
import time
from pathlib import Path
from typing import Any
from uuid import uuid4

from ..config import get_settings

logger = logging.getLogger("hinoter.models_cache")

USAGE_FILENAME = ".usage.json"
_write_lock = threading.Lock()
_removal_lock = asyncio.Lock()


class ModelInUse(RuntimeError):
    pass


def models_dir() -> Path:
    return get_settings().data_path / "models"


def _usage_path() -> Path:
    return models_dir() / USAGE_FILENAME


def load_usage() -> dict[str, float]:
    try:
        data = json.loads(_usage_path().read_text(encoding="utf-8"))
        return {k: float(v) for k, v in data.items() if isinstance(v, (int, float))}
    except (OSError, ValueError):
        return {}


def _write_usage(usage: dict[str, float]) -> None:
    d = models_dir()
    d.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".usage", suffix=".json", dir=str(d))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(usage, fh)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, _usage_path())
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass


def mark_used(engine: str | None, model: str | None, min_interval: float = 300.0) -> None:
    """Registra que (engine, model) foi usado agora (com throttle de escrita)."""
    if not engine or not model:
        return
    # No Android o motor é o whisper.cpp embarcado — a chave de cache é a mesma.
    if engine == "whisper-android":
        engine = "whisper-cpp"
    key = f"{engine}:{model}"
    now = time.time()
    with _write_lock:
        usage = load_usage()
        if now - usage.get(key, 0.0) < min_interval:
            return
        usage[key] = now
        try:
            _write_usage(usage)
        except OSError as exc:
            logger.debug("[models] falha ao registrar uso de %s: %s", key, exc)


def discover() -> dict[str, Path]:
    """Modelos presentes em disco → {chave: caminho}."""
    base = models_dir()
    found: dict[str, Path] = {}
    if not base.exists():
        return found
    for child in base.iterdir():
        if child.is_symlink() or getattr(child, "is_junction", lambda: False)():
            continue
        name = child.name
        if child.is_dir() and name.startswith("models--"):
            repo = name.split("--")[-1]  # ex.: faster-whisper-small
            if "faster-whisper-" in repo:
                model = repo.split("faster-whisper-", 1)[1]
                found[f"faster-whisper:{model}"] = child
        elif child.is_file() and name.startswith("ggml-") and name.endswith(".bin"):
            rest = name[len("ggml-") : -len(".bin")]
            found[f"whisper-cpp:{rest}"] = child
    return found


def _size_of(path: Path) -> int:
    if path.is_file():
        try:
            return path.stat().st_size
        except OSError:
            return 0
    total = 0
    for p in path.rglob("*"):
        try:
            if not p.is_symlink() and p.is_file():
                total += p.stat().st_size
        except OSError:
            continue
    return total


def _active_engine() -> str:
    try:
        from .. import device as device_mod

        engine = str(device_mod.get_current().engine or "faster-whisper")
        # O motor Android usa os mesmos arquivos GGML do whisper.cpp.
        return "whisper-cpp" if engine == "whisper-android" else engine
    except Exception:  # noqa: BLE001
        return "faster-whisper"


def _loaded_keys() -> set[str]:
    try:
        from .transcription import loaded_model_keys

        return loaded_model_keys()
    except Exception:  # noqa: BLE001
        return set()


def _models_busy() -> bool:
    from ..queue import queue
    from .transcription import model_cache_busy

    return queue.has_work() or model_cache_busy()


async def list_models() -> list[dict]:
    models = discover()
    usage = load_usage()
    busy = _models_busy()
    loaded = _loaded_keys()
    return await asyncio.to_thread(lambda: [
        {"key": key, "bytes": _size_of(path), "last_used": usage.get(key), "in_use": busy or key in loaded}
        for key, path in sorted(models.items())
    ])


def _delete_quarantined_model(path: Path) -> int:
    size = _size_of(path)
    if path.is_dir():
        shutil.rmtree(path)
    else:
        path.unlink()
    return size


async def remove_model(key: str) -> dict:
    async with _removal_lock:
        base = models_dir().resolve()
        path = discover().get(key)
        if path is None or path.resolve().parent != base or path.is_symlink():
            raise FileNotFoundError(key)
        if _models_busy() or key in _loaded_keys():
            raise ModelInUse(key)
        # Detach the cache entry before yielding so a new job can safely re-download it.
        quarantine = base / f".remove-model-{uuid4().hex}"
        path.rename(quarantine)
        try:
            freed = await asyncio.to_thread(_delete_quarantined_model, quarantine)
        except OSError:
            if not path.exists() and quarantine.exists():
                quarantine.rename(path)
            raise
        with _write_lock:
            usage = load_usage()
            if key in usage and not path.exists():
                del usage[key]
                try:
                    _write_usage(usage)
                except OSError:
                    pass
        return {"key": key, "freed_bytes": freed}


async def evict_unused(
    *,
    retention_days: int | None = None,
    extra_keep: set[str] | None = None,
) -> dict[str, Any]:
    """Remove modelos sem uso há `retention_days`. Retorna estatísticas."""
    s = get_settings()
    days = s.model_retention_days if retention_days is None else retention_days
    result: dict[str, Any] = {
        "retention_days": days,
        "removed": [],
        "kept": [],
        "freed_bytes": 0,
    }
    base = models_dir()
    if days <= 0 or not base.exists():
        return result

    usage = load_usage()
    cutoff = time.time() - days * 86400

    # Mantém sempre: modelo do motor ativo + variante GGML canônica + carregados em memória + extras
    from .ggml_models import canonical_ggml_stem, faster_whisper_model_name

    active_engine = _active_engine()
    keep: set[str] = {
        f"{active_engine}:{s.whisper_model}",
        f"whisper-cpp:{canonical_ggml_stem(s.whisper_model)}",
        f"faster-whisper:{faster_whisper_model_name(s.whisper_model)}",
    } | _loaded_keys()
    if extra_keep:
        keep |= extra_keep

    def _last_used(key: str, path: Path) -> float:
        val = usage.get(key)
        if val is not None:
            return val
        try:
            return path.stat().st_mtime
        except OSError:
            return time.time()

    candidates: list[tuple[str, Path, float]] = []
    for key, path in discover().items():
        if key in keep:
            result["kept"].append(key)
            continue
        last = _last_used(key, path)
        if last >= cutoff:
            result["kept"].append(key)
            continue
        candidates.append((key, path, last))

    # Trava de segurança: nunca remover TODOS os modelos. Se nenhum modelo do
    # "keep" existe em disco, preserva o mais recente (evita apagar tudo).
    keep_on_disk = keep & set(discover())
    if candidates and not keep_on_disk and len(candidates) == len(discover()):
        newest = max(candidates, key=lambda c: c[2])
        candidates = [c for c in candidates if c[0] != newest[0]]
        result["kept"].append(newest[0])
        logger.warning(
            "[models] nenhum modelo do motor ativo em disco; preservando o mais recente (%s)",
            newest[0],
        )

    for key, path, _last in candidates:
        try:
            size = (await remove_model(key))["freed_bytes"]
            result["removed"].append(key)
            result["freed_bytes"] += size
            logger.info("[models] removido modelo sem uso: %s (%.1f MB)", key, size / 1_048_576)
        except ModelInUse:
            result["kept"].append(key)
        except OSError as exc:
            logger.warning("[models] nao consegui remover %s: %s", key, exc)

    return result
