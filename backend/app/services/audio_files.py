"""Storage and export formats, and leases for files being served or converted."""

from __future__ import annotations

import asyncio
import shutil
import subprocess
import tempfile
import time
from collections import Counter
from functools import lru_cache
from pathlib import Path
from typing import Callable

from fastapi.responses import FileResponse

from .. import platform
from ..config import get_settings
from .ffmpeg import AUDIO_FORMATS, audio_extension, ffmpeg_available, transcode_audio

change_lock = asyncio.Lock()
download_slots = asyncio.Semaphore(2)
_readers: Counter[Path] = Counter()
_recent: dict[Path, float] = {}
PLAYBACK_GRACE_SECONDS = 300
EXPORT_MAX_AGE_SECONDS = 24 * 3600


def download_formats() -> list[str]:
    source = ["original", "stored"]
    if not ffmpeg_available():
        return source
    return source + (["wav", "m4a"] if platform.is_android() else _desktop_formats(["wav", "mp3", "flac", "opus", "m4a"]))


def storage_formats() -> list[str]:
    if not ffmpeg_available():
        return []
    return ["m4a"] if platform.is_android() else _desktop_formats(["flac", "opus", "wav"])


@lru_cache(maxsize=4)
def _encoders(binary: str) -> set[str]:
    try:
        process = subprocess.run(
            [binary, "-hide_banner", "-encoders"], capture_output=True,
            text=True, check=True, timeout=4,
        )
        return {parts[1] for line in process.stdout.splitlines()
                if len(parts := line.split()) > 1 and parts[0].startswith("A")}
    except (OSError, subprocess.SubprocessError):
        return set()


def _desktop_formats(formats: list[str]) -> list[str]:
    binary = shutil.which("ffmpeg")
    available = _encoders(binary) if binary else set()
    return [fmt for fmt in formats if AUDIO_FORMATS[fmt]["args"][1] in available]


def storage_format(value: str) -> str:
    if platform.is_android():
        return "m4a"
    return value if value in ("flac", "opus", "wav") else "flac"


def touch(path: Path) -> None:
    now = time.monotonic()
    if len(_recent) > 512:
        for key in list(_recent):
            if _recent[key] <= now:
                _recent.pop(key, None)
    _recent[path.resolve()] = now + PLAYBACK_GRACE_SECONDS


def in_use(path: Path) -> bool:
    key = path.resolve()
    return _readers[key] > 0 or _recent.get(key, 0) > time.monotonic()


def acquire(path: Path) -> Callable[[], None]:
    key = path.resolve()
    _readers[key] += 1

    def release() -> None:
        _readers[key] -= 1
        if _readers[key] <= 0:
            del _readers[key]

    return release


class LeasedAudioResponse(FileResponse):
    def __init__(self, path: Path, *, cleanup: Callable[[], None] | None = None, **kwargs):
        super().__init__(path, **kwargs)
        self._release = acquire(path)
        self._cleanup = cleanup

    async def __call__(self, scope, receive, send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            self._release()
            if self._cleanup:
                self._cleanup()


async def convert(source: Path, target: Path, fmt: str, *, for_storage: bool = False) -> Path:
    if platform.is_android() and fmt == "m4a":
        from . import android_native

        output = await android_native.compress_for_api(source, target, bitrate_kbps=48 if for_storage else 96)
        if output != target:
            raise RuntimeError("O aparelho não produziu o arquivo M4A solicitado.")
        return output
    return await transcode_audio(
        source, target, fmt, fallback_to_wav=False, normalize_voice=for_storage,
    )


def _exports_dir() -> Path:
    return get_settings().data_path / "audio-exports"


async def export_audio(source: Path, fmt: str, **response_args) -> LeasedAudioResponse:
    root = _exports_dir()
    root.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="audio-", dir=root))
    completed = False
    try:
        async with download_slots:
            output = await convert(source, work / f"download{audio_extension(fmt)}", fmt)
        response = LeasedAudioResponse(output, cleanup=lambda: shutil.rmtree(work, ignore_errors=True), **response_args)
        completed = True
        return response
    finally:
        if not completed:
            shutil.rmtree(work, ignore_errors=True)


def clean_expired_exports() -> None:
    root = _exports_dir()
    if not root.is_dir():
        return
    cutoff = time.time() - EXPORT_MAX_AGE_SECONDS
    for folder in root.glob("audio-*"):
        try:
            if folder.is_dir() and not folder.is_symlink() and folder.stat().st_mtime < cutoff:
                if not any(in_use(path) for path in folder.iterdir()):
                    shutil.rmtree(folder)
        except OSError:
            continue
