"""Reduce one stable, broadband reflection without shifting the audio timeline."""

import numpy as np


def find_echo(samples: np.ndarray, speech: np.ndarray, *, rate: int = 16_000) -> tuple[int, float] | None:
    """Return the delay in samples and signed gain of a corroborated reflection."""
    window_size = 2 * rate
    if len(samples) <= 4 * rate or not speech.any():
        return None
    difference = np.diff(samples)
    frame = rate // 50  # The VAD mask uses 20 ms frames.
    low, high = int(0.04 * rate), int(0.165 * rate)
    overlap_scale = window_size / (window_size - np.arange(low, high))
    fft_size = 1 << (2 * window_size - 1).bit_length()
    powers = []
    correlations = []
    for start in range(0, len(difference) - window_size + 1, rate):
        first_frame = start // frame
        if speech[first_frame:first_frame + 100].sum() < 25:
            continue
        window = difference[start:start + window_size]
        power = float(np.dot(window, window))
        if power <= 1e-8:
            continue
        spectrum = np.fft.rfft(window, fft_size)
        correlation = np.fft.irfft(np.abs(spectrum) ** 2)[low:high]
        correlations.append(correlation * (overlap_scale / power))
        powers.append(power)
    if len(correlations) < 3:
        return None

    correlations = np.array(correlations)
    loud = np.array(powers) >= max(powers) * 0.08
    active = correlations[loud]
    if len(active) < 3:
        return None
    common = np.median(active, axis=0)
    index = int(np.argmax(np.abs(common)))
    strength = float(common[index])
    if abs(strength) < 0.24:
        return None
    matches = np.sign(strength) * active[:, index] >= 0.21
    if matches.sum() < 3 or matches.mean() < 0.8:
        return None
    # A quieter participant can come from a different mic or room. Require the
    # quieter windows with detected speech to corroborate the same reflection.
    quiet = correlations[~loud]
    if len(quiet) and np.any(np.sign(strength) * quiet[:, index] < 0.15):
        return None

    # Require a distinct broadband peak. Competing delays may be reverberation
    # or repetitions in the recording and cannot be resolved by this filter.
    other_delays = np.r_[common[:max(0, index - 8)], common[index + 9:]]
    if np.max(np.abs(other_delays)) >= abs(strength) * 0.7:
        return None
    ratio = float(np.clip(strength, -0.494, 0.494))
    gain = 2 * ratio / (1 + np.sqrt(1 - 4 * ratio**2))
    return index + low, float(np.clip(gain, -0.8, 0.8))


def remove_echo(samples: np.ndarray, echo: tuple[int, float]) -> np.ndarray:
    """Apply a bounded, causal inverse of y[t] = x[t] + gain * x[t-delay]."""
    delay, gain = echo
    corrected = samples.copy()
    for power in range(1, min(30, (len(samples) - 1) // delay + 1)):
        offset = delay * power
        corrected[offset:] += (-gain) ** power * samples[:-offset]
    return corrected


def echo_reduced(original: np.ndarray, candidate: np.ndarray, echo: tuple[int, float]) -> bool:
    """Verify that the measured reflection's correlation fell substantially."""
    delay, _ = echo

    def correlation(samples):
        difference = np.diff(samples)
        earlier, later = difference[:-delay], difference[delay:]
        scale = np.linalg.norm(earlier) * np.linalg.norm(later)
        return abs(float(np.dot(earlier, later))) / max(float(scale), 1e-8)

    before = correlation(original)
    after = correlation(candidate)
    return before >= 0.15 and after <= min(0.16, before * 0.45)
