import asyncio
import tempfile
import wave
from pathlib import Path

from fastapi import HTTPException, UploadFile

from .ffmpeg import normalize_to_wav


async def write_capture_file(file: UploadFile, target: Path, remaining: int) -> int:
    written = 0
    try:
        with target.open("wb") as output:
            while chunk := await file.read(1024 * 1024):
                written += len(chunk)
                if written > remaining:
                    raise HTTPException(413, "A gravação excede o limite de envio.")
                output.write(chunk)
        if not written:
            raise HTTPException(400, "Um trecho da gravação está vazio.")
        return written
    except BaseException:
        target.unlink(missing_ok=True)
        raise


def append_pcm(source: Path, output: wave.Wave_write) -> None:
    with wave.open(str(source), "rb") as audio:
        if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) != (1, 2, 16000):
            raise ValueError("Formato inesperado ao reunir os trechos de áudio.")
        while frames := audio.readframes(32_768):
            output.writeframesraw(frames)


async def join_recording_parts(
    files: list[UploadFile], target: Path, max_bytes: int, allowed_extensions: set[str],
) -> int:
    remaining = max_bytes
    try:
        with tempfile.TemporaryDirectory(prefix="live-parts-", dir=target.parent) as folder:
            with wave.open(str(target), "wb") as output:
                output.setparams((1, 2, 16_000, 0, "NONE", "not compressed"))
                for file in files:
                    suffix = Path(file.filename or "").suffix.lower()
                    if suffix not in allowed_extensions:
                        raise HTTPException(415, "Formato de trecho da gravação não suportado.")
                    original = Path(folder) / f"part{suffix}"
                    normalized = Path(folder) / "normalized.wav"
                    remaining -= await write_capture_file(file, original, remaining)
                    await normalize_to_wav(original, normalized)
                    await asyncio.to_thread(append_pcm, normalized, output)
                    original.unlink()
                    normalized.unlink()
        return max_bytes - remaining
    except BaseException:
        target.unlink(missing_ok=True)
        raise
