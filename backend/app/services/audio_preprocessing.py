"""Optional, bounded preparation of a separate transcription input."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import hashlib
import importlib.util
import json
import logging
import math
import os
from pathlib import Path
import shutil
import tempfile
import time
import threading
from typing import Awaitable, Callable
import wave

logger = logging.getLogger("hinoter.audio_preprocessing")
CACHE_TTL = 24 * 3600
CACHE_LIMIT = 512 * 1024 * 1024
MAX_SECONDS = 2 * 3600
BLOCK_SECONDS = 30
DEADLINE_SECONDS = 300
ALGORITHM_VERSION = 2
ENABLED_FILTERS = frozenset({"compress", "gain", "echo"})
StageCallback = Callable[[str, int], Awaitable[None]]
_analysis_lock = threading.Lock()


def available() -> bool:
    from .. import platform

    return platform.audio_preprocessing_available()


def _cache_entry(root: Path, recording_id: str) -> Path:
    key = hashlib.sha256(recording_id.encode()).hexdigest()
    return root / "audio-preprocessing" / key


def remove_cached_audio(root: Path, recording_id: str) -> None:
    entry = _cache_entry(root, recording_id)
    if not entry.parent.is_symlink() and entry.is_dir() and not entry.is_symlink():
        shutil.rmtree(entry, ignore_errors=True)


def _prune(root: Path, reserved: int = 0, exclude: Path | None = None) -> None:
    entries = []
    for path in root.iterdir():
        if path == exclude or path.is_symlink():
            continue
        if path.name.startswith("work-") and time.time() - path.stat().st_mtime > DEADLINE_SECONDS * 2:
            shutil.rmtree(path, ignore_errors=True)
            continue
        if len(path.name) != 64 or any(char not in "0123456789abcdef" for char in path.name):
            continue
        if not path.is_dir():
            continue
        stamp = path.stat().st_mtime
        if time.time() - stamp >= CACHE_TTL:
            shutil.rmtree(path, ignore_errors=True)
            continue
        size = sum(child.stat().st_size for child in path.iterdir() if child.is_file())
        entries.append((stamp, size, path))
    total = reserved + sum(size for _, size, _ in entries)
    for _, size, path in sorted(entries):
        if total <= CACHE_LIMIT:
            break
        shutil.rmtree(path)
        total -= size


def clean_cache(data_dir: Path) -> None:
    root = data_dir / "audio-preprocessing"
    if root.is_dir() and not root.is_symlink():
        try:
            _prune(root)
        except OSError as exc:
            logger.warning("[audio-preprocessing] cache cleanup failed: %s", type(exc).__name__)


def _fingerprint(source: Path, filters: frozenset[str]) -> dict:
    stat = source.stat()
    model = os.getenv("AUDIO_PREPROCESSING_DNSMOS_MODEL")
    try:
        model_stamp = Path(model).stat().st_mtime_ns if model else None
    except OSError:
        model_stamp = None
    from .. import platform

    return {
        "path": str(source.resolve()), "size": stat.st_size, "mtime": stat.st_mtime_ns,
        "version": ALGORITHM_VERSION, "filters": sorted(filters), "dnsmos": [model, model_stamp],
        "engine": platform.audio_preprocessing_engine(),
    }


def _read_cache(entry: Path, key: dict, source: Path) -> Path | None:
    try:
        if entry.is_symlink() or time.time() - entry.stat().st_mtime >= CACHE_TTL:
            return None
        metadata = json.loads((entry / "result.json").read_text(encoding="utf-8"))
        if metadata["source"] != key:
            return None
        if metadata["decision"] == "preserve":
            return source
        candidate = entry / "enhanced.wav"
        if metadata["decision"] == "enhance" and candidate.is_file() and candidate.stat().st_size == metadata["bytes"]:
            return candidate
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return None


async def _stop_process(process: asyncio.subprocess.Process) -> None:
    if process.returncode is None:
        try:
            process.kill()
        except ProcessLookupError:
            pass
        # Drain stdout after kill so a paused pipe cannot hold the child transport open.
        await process.communicate()


def _analyze(samples, reference=None):
    from .audio_quality import analyze

    # A canceled asyncio task may leave a CPU operation finishing in its thread.
    with _analysis_lock:
        return analyze(samples, reference)


@asynccontextmanager
async def _decoder(source: Path):
    process = await asyncio.create_subprocess_exec(
        "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1",
        "-i", str(source), "-map", "0:a:0", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1",
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        yield process.stdout
        if await process.wait():
            raise ValueError("FFmpeg não concluiu a leitura do áudio")
    finally:
        await _stop_process(process)


async def _read(reader: asyncio.StreamReader, size: int) -> bytes:
    try:
        return await reader.readexactly(size)
    except asyncio.IncompleteReadError as exc:
        return exc.partial


async def _apply(samples, kind, quality):
    import numpy as np

    if kind == "gain":
        gain_db = min(30.0, -8.0 - quality.peak)
        return samples * np.float32(10 ** (gain_db / 20))
    if kind == "compress":
        threshold = 10 ** (max(-55.0, quality.speech_level + 3) / 20)
        audio_filter = f"acompressor=threshold={threshold:.6f}:ratio=2:attack=15:release=160"
    elif kind == "highpass":
        audio_filter = "highpass=f=60:p=2:blocksize=1024"
    else:
        noise_floor = float(np.median(quality.level[quality.noise]))
        audio_filter = f"afftdn=nr=6:nf={min(-20, max(-80, noise_floor)):.1f}:gs=5"
    process = await asyncio.create_subprocess_exec(
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-filter_threads", "1",
        "-f", "f32le", "-ar", "16000", "-ac", "1", "-i", "pipe:0", "-af", audio_filter,
        "-f", "f32le", "pipe:1", stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        output, _ = await process.communicate(samples.astype("<f4", copy=False).tobytes())
    finally:
        await _stop_process(process)
    if process.returncode or len(output) != samples.nbytes:
        raise ValueError("Ajuste alterou a duração ou falhou")
    return np.frombuffer(output, dtype="<f4")


def _blend(original, candidate):
    import numpy as np

    result = candidate.copy()
    size = min(800, len(result) // 2)
    if size:
        ramp = np.linspace(0, 1, size, dtype=np.float32)
        result[:size] = original[:size] + ramp * (result[:size] - original[:size])
        result[-size:] = original[-size:] + ramp[::-1] * (result[-size:] - original[-size:])
    # Validate after the same quantization sent to the recognizer.
    return np.rint(result * 32768).clip(-32768, 32767).astype(np.float32) / 32768


async def _prepare(source: Path, target: Path, recording_id: str, stage: StageCallback, filters: frozenset[str]) -> bool:
    import numpy as np
    from .audio_echo import find_echo, remove_echo
    from .audio_quality import RATE, approves, proposed_filter
    from .ffmpeg import get_audio_duration

    duration = await get_audio_duration(source)
    if duration > MAX_SECONDS:
        raise ValueError("Limite de duração da preparação excedido")
    blocks = max(1, math.ceil(duration / BLOCK_SECONDS))
    block_bytes = RATE * BLOCK_SECONDS * 4
    context_bytes = RATE * 4 * (4 if "echo" in filters else 1)
    count = 0
    changed = False
    with wave.open(str(target), "wb") as sink:
        sink.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        async with _decoder(source) as reader:
            current = await _read(reader, block_bytes)
            previous = b""
            index = 0
            while current:
                index += 1
                count += len(current) // 4
                if count > MAX_SECONDS * RATE:
                    raise ValueError("Limite de duração da preparação excedido")
                progress = min(20, int((index - 1) / blocks * 20))
                following = await _read(reader, block_bytes)
                original = np.frombuffer(current, dtype="<f4")
                await stage("analyzing", progress)
                before = await asyncio.to_thread(_analyze, original)
                echo = None
                if "echo" in filters and before.clipping < 0.005:
                    echo = await asyncio.to_thread(find_echo, original, before.speech | before.weak)
                kind = "echo" if echo is not None else proposed_filter(before, filters)
                candidate = original
                after = None
                accepted = False
                if kind:
                    await stage("enhancing", min(22, progress + 1))
                    padded = np.frombuffer(previous + current + following[:context_bytes], dtype="<f4")
                    if echo is not None:
                        result = await asyncio.to_thread(remove_echo, padded, echo)
                    else:
                        result = await _apply(padded, kind, before)
                    offset = len(previous) // 4
                    result = _blend(original, result[offset:offset + len(original)])
                    await stage("validating", min(24, progress + 2))
                    after = await asyncio.to_thread(_analyze, result, before)
                    accepted = await asyncio.to_thread(approves, kind, original, result, before, after, echo=echo)
                    if accepted:
                        candidate = result
                        changed = True
                reason = "validated" if accepted else "comparison_inconclusive" if kind else "no_eligible_adjustment"
                logger.info(
                    "[audio-preprocessing] id=%s region=%d offset_s=%d filter=%s decision=%s reason=%s before=%s after=%s",
                    recording_id, index, (index - 1) * BLOCK_SECONDS, kind,
                    "enhance" if accepted else "preserve", reason, before.summary(), after.summary() if after else None,
                )
                data = np.rint(candidate * 32768).clip(-32768, 32767).astype("<i2").tobytes()
                sink.writeframesraw(data)
                previous, current = current[-context_bytes:], following
    if not count:
        raise ValueError("Áudio de referência vazio")
    return changed


async def select_audio(
    source: Path, data_dir: Path, recording_id: str, stage: StageCallback,
    *, filters: frozenset[str] = ENABLED_FILTERS,
) -> Path:
    start = time.monotonic()
    try:
        if not available():
            logger.info("[audio-preprocessing] id=%s decision=preserve reason=unavailable", recording_id)
            return source
        entry = _cache_entry(data_dir, recording_id)
        root = entry.parent
        root.mkdir(exist_ok=True, parents=True)
        if root.is_symlink():
            return source
        key = _fingerprint(source, filters)
        cached = _read_cache(entry, key, source)
        if cached is not None:
            await asyncio.to_thread(_prune, root, exclude=entry)
            logger.info("[audio-preprocessing] id=%s decision=%s reason=cache", recording_id, "preserve" if cached == source else "enhance")
            return cached
        # Reserve the maximum possible output before writing, including in-flight artifacts.
        await asyncio.to_thread(_prune, root, reserved=MAX_SECONDS * 32_000 + 4096)
        with tempfile.TemporaryDirectory(prefix="work-", dir=root) as scratch:
            work = Path(scratch)
            target = work / "enhanced.wav"
            async with asyncio.timeout(DEADLINE_SECONDS):
                from .. import platform

                changed = await platform.run_audio_preprocessing(
                    source,
                    target,
                    stage,
                    recording_id,
                    filters,
                    lambda: _prepare(source, target, recording_id, stage, filters),
                )
                await stage("validating", 24)
            if key != _fingerprint(source, filters):
                raise ValueError("O áudio de referência mudou durante a análise")
            remove_cached_audio(data_dir, recording_id)
            entry.mkdir()
            size = 0
            if changed:
                size = target.stat().st_size
                target.replace(entry / target.name)
            decision = "enhance" if changed else "preserve"
            metadata = {"source": key, "decision": decision, "bytes": size}
            (entry / "result.json").write_text(json.dumps(metadata), encoding="utf-8")
        logger.info("[audio-preprocessing] id=%s decision=%s elapsed_s=%.2f", recording_id, decision, time.monotonic() - start)
        return entry / "enhanced.wav" if changed else source
    except Exception as exc:
        logger.warning("[audio-preprocessing] id=%s decision=preserve reason=%s elapsed_s=%.2f", recording_id, type(exc).__name__, time.monotonic() - start)
        return source
