"""ffmpeg wrapper: normalizes any input format to WAV 16kHz mono before transcription."""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
from pathlib import Path

logger = logging.getLogger("hinoter.ffmpeg")


class FfmpegError(RuntimeError):
    pass


async def _communicate(process: asyncio.subprocess.Process, timeout: float) -> tuple[bytes, bytes]:
    try:
        return await asyncio.wait_for(process.communicate(), timeout=timeout)
    except (asyncio.CancelledError, TimeoutError):
        if process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
        await process.communicate()
        raise


def _android() -> bool:
    """True no app Android (sem ffmpeg externo: usa MediaCodec via ponte nativa)."""
    from .. import platform

    return platform.is_android()


def _android_native():
    from . import android_native

    return android_native


def ffmpeg_available() -> bool:
    from .. import platform

    return platform.media_backend_available()


# Formatos de armazenamento do áudio normalizado (16 kHz mono).
# - wav  : PCM sem compressão (maior, compatibilidade total)
# - flac : lossless (~40-50% menor, sem perda de dados)
# - opus : lossy para voz (~10x menor; transcrição praticamente idêntica)
AUDIO_FORMATS: dict[str, dict] = {
    "wav": {"ext": ".wav", "args": ["-c:a", "pcm_s16le"]},
    "flac": {"ext": ".flac", "args": ["-c:a", "flac", "-compression_level", "5"]},
    "opus": {
        "ext": ".ogg",
        "args": ["-c:a", "libopus", "-b:a", "32k", "-application", "voip"],
    },
    "mp3": {"ext": ".mp3", "args": ["-c:a", "libmp3lame", "-q:a", "4"]},
    "m4a": {"ext": ".m4a", "args": ["-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart"]},
}


def audio_extension(fmt: str) -> str:
    return AUDIO_FORMATS.get((fmt or "wav").lower(), AUDIO_FORMATS["wav"])["ext"]


async def transcode_audio(
    src: Path, dst: Path, fmt: str = "flac", timeout: int = 600, *,
    fallback_to_wav: bool = True, normalize_voice: bool = True,
) -> Path:
    """Converte `src` para 16kHz mono no formato pedido. Cai para WAV se o codec falhar."""
    if _android():
        # Android: decodifica via MediaCodec e grava WAV 16 kHz mono (PCM).
        bridge = _android_native()
        wav_dst = dst.with_suffix(".wav")
        await bridge.decode_to_wav(src, wav_dst)
        return wav_dst
    fmt = (fmt or "wav").lower()
    if fmt not in AUDIO_FORMATS:
        fmt = "wav"
    if not ffmpeg_available():
        raise FfmpegError(
            "ffmpeg nao encontrado no PATH. Instale-o (choco install ffmpeg / brew install ffmpeg / apt install ffmpeg) e tente novamente."
        )
    dst.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(src), "-vn", *(["-ac", "1", "-ar", "16000"] if normalize_voice else []),
        *AUDIO_FORMATS[fmt]["args"], str(dst),
    ]
    logger.info("[ffmpeg] transcodificando %s -> %s (%s)", src.name, dst.name, fmt)
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    try:
        _, stderr = await _communicate(proc, timeout)
    except asyncio.TimeoutError:
        raise FfmpegError("ffmpeg excedeu o tempo limite ao normalizar o audio.") from None
    if proc.returncode != 0 or not dst.exists() or dst.stat().st_size == 0:
        err = stderr.decode("utf-8", errors="replace").strip()[-500:]
        if fmt != "wav" and fallback_to_wav:
            # codec indisponível (ex.: libopus ausente) → tenta WAV
            logger.warning("[ffmpeg] falha em %s (%s); caindo para WAV", fmt, err)
            return await transcode_audio(src, dst.with_suffix(".wav"), "wav", timeout=timeout)
        raise FfmpegError(f"Falha ao normalizar o audio com ffmpeg: {err}")
    return dst


async def normalize_to_wav(src: Path, dst: Path, timeout: int = 600) -> Path:
    """Compat: converte `src` para WAV 16kHz mono PCM em `dst`."""
    return await transcode_audio(src, dst, "wav", timeout=timeout)


async def compress_for_api(src: Path, dst: Path, bitrate: str = "32k", timeout: int = 600) -> Path:
    """Compacta áudio mono 16kHz otimizado para voz para envio a APIs remotas (limite 25MB)."""
    if _android():
        # Android: MediaCodec/AAC (M4A) — formato aceito pelas APIs de transcrição.
        kbps = int("".join(ch for ch in bitrate if ch.isdigit()) or "32")
        bridge = _android_native()
        m4a_dst = dst.with_suffix(".m4a")
        return await bridge.compress_for_api(src, m4a_dst, bitrate_kbps=kbps)
    if not ffmpeg_available():
        raise FfmpegError("ffmpeg nao encontrado no PATH.")
    dst.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(src),
        "-ac",
        "1",
        "-ar",
        "16000",
        "-b:a",
        bitrate,
        str(dst),
    ]
    logger.info("[ffmpeg] compactando para API %s -> %s (bitrate=%s)", src.name, dst.name, bitrate)
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        _, stderr = await _communicate(proc, timeout)
    except asyncio.TimeoutError:
        raise FfmpegError("ffmpeg excedeu o tempo limite ao compactar o audio.") from None
    if proc.returncode != 0:
        err = stderr.decode("utf-8", errors="replace").strip()[-500:]
        raise FfmpegError(f"Falha ao compactar o audio com ffmpeg: {err}")
    if not dst.exists() or dst.stat().st_size == 0:
        raise FfmpegError("ffmpeg concluiu mas nao produziu o arquivo MP3 compactado.")
    return dst


async def get_audio_duration(src: Path) -> float:
    """Retorna a duração exata do áudio em segundos via wave, ponte Android ou ffprobe."""
    if _android():
        try:
            return await _android_native().audio_duration(src)
        except Exception:  # noqa: BLE001
            return 0.0

    try:
        import wave
        with wave.open(str(src), "rb") as wf:
            frames = wf.getnframes()
            rate = wf.getframerate()
            return round(frames / float(rate), 2)
    except Exception:
        pass

    if shutil.which("ffprobe"):
        cmd = [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(src),
        ]
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            out, _ = await _communicate(proc, 30)
            val = out.decode("utf-8").strip()
            if val:
                return round(float(val), 2)
        except Exception:
            pass
    return 0.0


async def extract_audio_chunk(
    src: Path,
    dst: Path,
    start_sec: float,
    duration_sec: float,
    bitrate: str = "32k",
    timeout: int = 300,
) -> Path:
    """Extrai e compacta um trecho específico de áudio mono 16kHz (ex: 10 minutos ~ 2.4MB)."""
    if _android():
        kbps = int("".join(ch for ch in bitrate if ch.isdigit()) or "32")
        bridge = _android_native()
        m4a_dst = dst.with_suffix(".m4a")
        return await bridge.compress_for_api(
            src, m4a_dst, start_sec=start_sec, duration_sec=duration_sec, bitrate_kbps=kbps
        )
    if not ffmpeg_available():
        raise FfmpegError("ffmpeg nao encontrado no PATH.")
    dst.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{start_sec:.2f}",
        "-t",
        f"{duration_sec:.2f}",
        "-i",
        str(src),
        "-ac",
        "1",
        "-ar",
        "16000",
        "-b:a",
        bitrate,
        str(dst),
    ]
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        _, stderr = await _communicate(proc, timeout)
    except asyncio.TimeoutError:
        raise FfmpegError("ffmpeg excedeu o tempo limite ao extrair trecho de audio.") from None
    if proc.returncode != 0:
        err = stderr.decode("utf-8", errors="replace").strip()[-500:]
        raise FfmpegError(f"Falha ao extrair trecho de audio com ffmpeg: {err}")
    if not dst.exists() or dst.stat().st_size == 0:
        raise FfmpegError("ffmpeg concluiu mas nao produziu o trecho MP3 esperado.")
    return dst
