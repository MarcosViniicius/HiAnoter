"""Conservative estimates on 16 kHz mono audio. VAD never edits the timeline."""

from dataclasses import dataclass
from functools import lru_cache
import os
from pathlib import Path

import numpy as np

RATE = 16_000
FRAME = RATE // 50


def db(power):
    return 10 * np.log10(np.maximum(power, 1e-12))


@lru_cache(maxsize=1)
def _k_weighting():
    # BS.1770 K weighting: high shelf followed by the RLB high pass.
    z = np.exp(-2j * np.pi * np.fft.rfftfreq(6400))
    k = np.tan(np.pi * 1681.974450955533 / RATE)
    q = 0.7071752369554196
    vh = 10 ** (3.999843853973347 / 20)
    vb = vh ** 0.4996667741545416
    shelf = (vh + vb * k / q + k*k + 2*(k*k-vh)*z + (vh-vb*k/q+k*k)*z*z) / (
        1 + k/q + k*k + 2*(k*k-1)*z + (1-k/q+k*k)*z*z
    )
    k = np.tan(np.pi * 38.13547087602444 / RATE)
    q = 0.5003270373238773
    highpass = (1-z)**2 * (1+k/q+k*k) / (1+k/q+k*k + 2*(k*k-1)*z + (1-k/q+k*k)*z*z)
    return abs(shelf * highpass) ** 2


def loudness(samples: np.ndarray) -> float | None:
    if len(samples) < 6400:
        return None
    frames = np.lib.stride_tricks.sliding_window_view(samples, 6400)[::1600]
    weighted_power = abs(np.fft.rfft(frames, axis=1)) ** 2 * _k_weighting()
    energy = (2 * weighted_power.sum(axis=1) - weighted_power[:, 0] - weighted_power[:, -1]) / 6400**2
    levels = db(energy) - 0.691
    absolute = energy[levels >= -70]
    if not len(absolute):
        return None
    return float(db(energy[(levels >= -70) & (levels >= db(absolute.mean()) - 10.691)].mean()) - 0.691)


def _voice_mask(samples: np.ndarray) -> np.ndarray:
    from faster_whisper.vad import get_speech_timestamps

    mask = np.zeros(len(samples) // FRAME, dtype=bool)
    for interval in get_speech_timestamps(samples, min_silence_duration_ms=250, speech_pad_ms=100):
        mask[interval["start"] // FRAME : (interval["end"] + FRAME - 1) // FRAME] = True
    return mask


@dataclass
class Quality:
    level: np.ndarray
    speech: np.ndarray
    weak: np.ndarray
    noise: np.ndarray
    bands: np.ndarray
    rms: float
    lufs: float | None
    peak: float
    clipping: float
    speech_level: float | None
    dynamics: float | None
    turn_gap: float | None
    snr: float | None
    rumble_ratio: float
    perceptual: tuple[float, float, float] | None

    def summary(self) -> dict:
        return {
            "rms_dbfs": round(self.rms, 2),
            "lufs_estimated": _rounded(self.lufs),
            "peak_dbfs": round(self.peak, 2),
            "clipped_fraction": round(self.clipping, 5),
            "speech_fraction": _rounded(float(self.speech.mean()) if len(self.speech) else None),
            "speech_dbfs": _rounded(self.speech_level),
            "dynamics_db": _rounded(self.dynamics),
            "speech_turn_gap_db": _rounded(self.turn_gap),
            "snr_db_estimated": _rounded(self.snr),
            "dnsmos": self.perceptual,
        }


def _rounded(value):
    return round(value, 2) if value is not None else None


@lru_cache(maxsize=2)
def _dns_session(path: str, mtime: int):
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    return ort.InferenceSession(path, sess_options=options, providers=["CPUExecutionProvider"])


def _dnsmos(samples: np.ndarray) -> tuple[float, float, float] | None:
    # Optional Microsoft's non-personalized sig_bak_ovr.onnx, with P.835 calibration.
    path = os.getenv("AUDIO_PREPROCESSING_DNSMOS_MODEL")
    window = int(9.01 * RATE)
    if not path or len(samples) < window:
        return None
    try:
        session = _dns_session(path, Path(path).stat().st_mtime_ns)
        start = (len(samples) - window) // 2
        raw = session.run(None, {session.get_inputs()[0].name: samples[None, start:start + window]})[0].reshape(-1)
        coefficients = (
            (-0.08397278, 1.22083953, 0.00524390),
            (-0.13166888, 1.60915514, -0.39604546),
            (-0.06766283, 1.11546468, 0.04602535),
        )
        if len(raw) != 3 or not np.isfinite(raw).all():
            return None
        return tuple(round(float(np.clip(np.polyval(poly, value), 1, 5)), 2) for poly, value in zip(coefficients, raw))
    except Exception:  # Optional model cannot stop audio preparation.
        return None


def analyze(samples: np.ndarray, reference: Quality | None = None) -> Quality:
    if not len(samples) or not np.isfinite(samples).all():
        raise ValueError("PCM vazio ou inválido")
    frames = samples[: len(samples) // FRAME * FRAME].reshape(-1, FRAME)
    power = np.mean(frames ** 2, axis=1)
    level = db(power)
    speech = _voice_mask(samples) if len(frames) >= 5 else np.zeros(len(frames), dtype=bool)
    peak = float(np.max(np.abs(samples)))
    gain = min(4.0, 0.90 / max(peak, 1e-6))
    # A second VAD pass at a safer amplitude protects quiet speech from noise estimation.
    protected = speech.copy()
    if len(frames) >= 5 and gain >= 1.4:
        protected |= _voice_mask(samples * np.float32(gain))
    regions = reference.speech | reference.weak if reference is not None else protected
    noise = reference.noise if reference is not None else ~protected
    if reference is None:
        for shift in range(1, 9):
            noise[shift:] &= ~protected[:-shift]
            noise[:-shift] &= ~protected[shift:]
    speech_level = float(np.median(level[regions])) if regions.any() else None
    dynamics = None
    turn_gap = None
    snr = None
    if regions.sum() >= 25:
        # Compare sustained speech levels instead of the natural gaps between syllables.
        speech_levels = []
        for first in range(0, len(level), 50):
            voiced = regions[first:first + 50]
            if voiced.sum() >= 25:
                speech_levels.append(float(np.median(level[first:first + 50][voiced])))
        if len(speech_levels) >= 3:
            p10, p90 = np.percentile(speech_levels, [10, 90])
            dynamics = float(p90 - p10)
        voiced_frames = np.flatnonzero(regions)
        # Only sustained, distinct speech regions justify compression. A single
        # speaker's louder syllables and short pauses are normal speech dynamics.
        turns = np.split(voiced_frames, np.flatnonzero(np.diff(voiced_frames) >= 50) + 1)
        turn_levels = [float(np.median(level[turn])) for turn in turns if len(turn) >= 75]
        if len(turn_levels) >= 2:
            turn_gap = max(turn_levels) - min(turn_levels)
        if noise.sum() >= 50:
            floor = float(np.median(level[noise]))
            spread = float(np.percentile(level[noise], 80) - np.percentile(level[noise], 20))
            valid_floor = reference.snr is not None if reference is not None else floor >= -65 and spread <= 6
            if valid_floor:
                snr = float(db(max(float(np.median(power[regions])) - 10 ** (floor / 10), 1e-12)) - floor)

    # Voice-band shape is a proxy for preservation, not an intelligibility score.
    spectrum = abs(np.fft.rfft(frames * np.hanning(FRAME), n=640, axis=1)) ** 2
    bands = np.stack([spectrum[:, lo:hi].sum(axis=1) for lo, hi in ((3, 10), (10, 20), (20, 40), (40, 80), (80, 160))], axis=1)
    spectrum_total = float(spectrum[:, 1:].sum())
    rumble = float(spectrum[:, 1:3].sum()) / max(spectrum_total, 1e-12)
    return Quality(
        level, speech, protected & ~speech, noise, bands,
        float(db(np.mean(samples ** 2))), loudness(samples), float(db(peak**2)),
        float(np.mean(np.abs(samples) >= 0.998)), speech_level, dynamics, turn_gap, snr, rumble, _dnsmos(samples),
    )


def proposed_filter(quality: Quality, allowed: frozenset[str]) -> str | None:
    if quality.clipping >= 0.005 or quality.speech_level is None:
        return None
    if "denoise" in allowed and quality.snr is not None and quality.snr < 12:
        return "denoise"
    if "highpass" in allowed and quality.rumble_ratio >= 0.35:
        return "highpass"
    if "compress" in allowed and quality.turn_gap is not None and quality.turn_gap > 18:
        return "compress"
    if "gain" in allowed and quality.peak <= -36 and quality.speech_level <= -55:
        speech = quality.speech | quality.weak
        if speech.sum() >= 50 and quality.noise.sum() >= 25 and _voice_margin(quality.level, speech, quality.noise) >= 6:
            return "gain"
    return None


def _voice_margin(level: np.ndarray, speech: np.ndarray, noise: np.ndarray) -> float:
    return float(np.percentile(level[speech], 65) - np.percentile(level[noise], 70))


def _preserves_voice(kind: str, before: Quality, after: Quality, protected: np.ndarray) -> bool:
    if kind == "echo":
        # A reflection lengthens voice activity. Check interiors of detected
        # speech, excluding the boundary where the reflection was removed.
        interior = protected.copy()
        for shift in range(1, 9):
            interior[shift:] &= protected[:-shift]
            interior[:-shift] &= protected[shift:]
        lost = interior & ~(after.speech | after.weak)
        if interior.sum() < 50 or lost.sum() > interior.sum() * 0.10:
            return False
        return all(
            lost[start:start + 50].sum() <= region.sum() * .20
            for start in range(0, len(interior), 25)
            if (region := interior[start:start + 50]).sum() >= 25
        )
    if (before.speech & ~after.speech).sum() > before.speech.sum() * 0.02:
        return False
    # Interference below the speech band must not be mistaken for a quiet speaker.
    original_levels = db(before.bands[:, 1:].sum(axis=1)) if kind == "highpass" else before.level
    candidate_levels = db(after.bands[:, 1:].sum(axis=1)) if kind == "highpass" else after.level
    weak = protected & (original_levels <= np.percentile(original_levels[protected], 25))
    if np.percentile(candidate_levels[weak] - original_levels[weak], 10) < -1.0:
        return False
    bands = slice(1, None) if kind == "highpass" else slice(None)
    a, b = np.sqrt(before.bands[protected, bands]), np.sqrt(after.bands[protected, bands])
    similarity = np.sum(a * b, axis=1) / np.maximum(np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1), 1e-12)
    return np.percentile(similarity, 10) >= 0.94


def approves(
    kind: str, original: np.ndarray, candidate: np.ndarray, before: Quality, after: Quality,
    *, echo: tuple[int, float] | None = None,
) -> bool:
    if len(original) != len(candidate) or after.clipping > before.clipping or after.peak > max(-1.0, before.peak):
        return False
    protected = before.speech | before.weak
    if not protected.any() or not _preserves_voice(kind, before, after, protected):
        return False
    if before.perceptual and after.perceptual and after.perceptual[0] < before.perceptual[0] - 0.15:
        return False
    # Estimate lag from up to three voiced half-second windows, including a weaker one.
    selected = np.flatnonzero(protected)
    positions = np.rint(np.array([0.2, 0.5, 0.8]) * (len(selected) - 1)).astype(int)
    for index in selected[positions]:
        start = max(0, index * FRAME - RATE // 4)
        x = original[start:start + RATE // 2]
        y = candidate[start:start + len(x)]
        cross_power = np.fft.rfft(y, 16384) * np.conj(np.fft.rfft(x, 16384))
        cross_power[:160] = 0
        cross = np.fft.irfft(cross_power)
        lag = int(np.argmax(np.r_[cross[-160:], cross[:161]])) - 160
        if abs(lag) > 80:
            return False

    if kind == "denoise":
        return before.snr is not None and after.snr is not None and after.snr >= before.snr + 2
    if kind == "highpass":
        return after.rumble_ratio <= before.rumble_ratio * 0.65
    if kind == "compress":
        return before.dynamics is not None and after.dynamics is not None and after.dynamics <= before.dynamics - 2
    if kind == "echo" and echo is not None:
        from .audio_echo import echo_reduced

        return echo_reduced(original, candidate, echo)
    if kind == "gain":
        return (
            after.speech_level is not None
            and after.speech_level >= before.speech_level + 12
            and _voice_margin(after.level, protected, before.noise) >= _voice_margin(before.level, protected, before.noise) - 1
        )
    return False
