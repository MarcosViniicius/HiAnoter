"""Conservative offline gain for quiet speech on Android PCM."""

from __future__ import annotations

import asyncio
from array import array
import logging
import math
from pathlib import Path
import sys
from typing import Awaitable, Callable
import wave

from . import android_native

RATE = 16_000
FRAME = RATE // 50
BLOCK_SECONDS = 10
MAX_SECONDS = 3600
logger = logging.getLogger("hinoter.audio_preprocessing")


def _samples(raw: bytes) -> array:
    pcm = array("h")
    pcm.frombytes(raw)
    if sys.byteorder != "little":
        pcm.byteswap()
    return pcm


def _db(power: float) -> float:
    return 10 * math.log10(max(power / 32768**2, 1e-12))


def _gain_db(pcm: array) -> float:
    peak = max(max(pcm), -min(pcm))
    if peak == 0:
        return 0.0
    frames = [pcm[i : i + FRAME] for i in range(0, len(pcm) - FRAME + 1, FRAME)]
    if len(frames) < 25:
        return 0.0

    levels = [_db(sum(sample * sample for sample in frame) / FRAME) for frame in frames]
    quietest = sorted(levels)
    floor = max(-78.0, quietest[len(levels) // 5])
    voice_levels = []
    consecutive = longest = 0
    for level, frame in zip(levels, frames, strict=True):
        # Require sustained energy above the background and limit high-frequency hiss.
        if level >= max(-60.0, floor + 14.0):
            crossings = sum((a < 0) != (b < 0) for a, b in zip(frame, frame[1:]))
            if 2 <= crossings <= 60:
                consecutive += 1
                longest = max(longest, consecutive)
                voice_levels.append(level)
                continue
        consecutive = 0
    if longest < 12 or sum(level <= floor + 3.0 for level in levels) < 10:
        return 0.0

    voice_levels.sort()
    speech = voice_levels[len(voice_levels) // 2]
    if speech >= -32.0:
        return 0.0
    gain = min(18.0, -26.0 - speech, -6.0 - _db(peak * peak), -48.0 - floor)
    return gain if gain >= 4.0 else 0.0


def _apply_gain(pcm: array, gain_db: float) -> bytes:
    gain = 10 ** (gain_db / 20)
    fade = min(RATE // 50, len(pcm) // 2)
    enhanced = array("h", (
        round(sample * (1 + (gain - 1) * min(1.0, i / fade, (len(pcm) - 1 - i) / fade)))
        for i, sample in enumerate(pcm)
    ))
    if sys.byteorder != "little":
        enhanced.byteswap()
    return enhanced.tobytes()


async def prepare(
    source: Path, target: Path, stage: Callable[[str, int], Awaitable[None]], recording_id: str,
) -> bool:
    """Decode once, process in bounded blocks, and preserve the exact frame count."""
    if android_native.pcm_16k_mono(source):
        decoded = source
    else:
        decoded = target.with_name("decoded.wav")
        await android_native.decode_to_wav_for_preprocessing(source, decoded, MAX_SECONDS * RATE)

    changed = False
    with wave.open(str(decoded), "rb") as reader, wave.open(str(target), "wb") as writer:
        frames = reader.getnframes()
        if not 0 < frames <= MAX_SECONDS * RATE or (
            reader.getnchannels(), reader.getsampwidth(), reader.getframerate()
        ) != (1, 2, RATE):
            raise ValueError("WAV inválido ou duração acima do limite da melhoria móvel")
        writer.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        for start in range(0, frames, RATE * BLOCK_SECONDS):
            count = min(frames - start, RATE * BLOCK_SECONDS)
            raw = reader.readframes(count)
            if len(raw) != count * 2:
                raise ValueError("WAV incompleto")
            pct = 1 + int(start / frames * 19)
            await stage("analyzing", pct)
            pcm = _samples(raw)
            gain = await asyncio.to_thread(_gain_db, pcm)
            if gain:
                await stage("enhancing", pct + 1)
                candidate = await asyncio.to_thread(_apply_gain, pcm, gain)
                await stage("validating", pct + 2)
                if len(candidate) != len(raw) or candidate == raw:
                    raise ValueError("Ganho móvel inválido")
                logger.info("[audio-preprocessing] id=%s mobile_gain_db=%.1f offset_s=%d", recording_id, gain, start // RATE)
                raw = candidate
                changed = True
            writer.writeframesraw(raw)
    return changed
