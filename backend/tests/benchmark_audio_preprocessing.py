"""Offline WER/CER comparison using MLS Portuguese dev/test Parquet and a local Whisper model."""

import argparse
import asyncio
import io
import json
import sys
import tempfile
import unicodedata
import uuid
from pathlib import Path

import numpy as np
from faster_whisper import WhisperModel
from faster_whisper.audio import decode_audio

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.services import audio_preprocessing
from app.services.audio_quality import RATE
from app.services.ffmpeg import compress_for_api

TARGETS = {
    "gain": ("very_quiet", "quiet_floor"), "compress": ("different_voices",),
    "denoise": ("stationary_noise",), "highpass": ("hum",),
    "echo": ("distant", "echo_varied"), "adaptive": ("very_quiet", "quiet_floor", "distant", "echo_varied", "different_voices"),
}


def reflection(audio, delay, gain):
    return (audio + gain * np.pad(audio[:-delay], (delay, 0))) / (1 + abs(gain))


def samples(parquet: Path, limit: int):
    import pyarrow.parquet as pq  # Benchmark-only dependency.

    seen = set()
    for batch in pq.ParquetFile(parquet).iter_batches(batch_size=16):
        for row in batch.to_pylist():
            key = str(row.get("speaker_id") or row["id"].split("_")[0])
            if key in seen:
                continue
            audio = decode_audio(io.BytesIO(row["audio"]["bytes"]), sampling_rate=RATE)
            if len(audio) < RATE * 3 or len(audio) > RATE * 14:
                continue
            audio = np.pad(audio * (0.56 / max(float(np.max(np.abs(audio))), .01)), RATE)
            seen.add(key)
            yield audio, row["transcript"], key
            if len(seen) == limit:
                return


def cases(rows):
    for index, (audio, text, _) in enumerate(rows):
        other, other_text, _ = rows[(index + 1) % len(rows)]
        rng = np.random.default_rng(index)
        noise = rng.normal(0, 1, len(audio))
        rms = float(np.sqrt(np.mean(audio ** 2)))
        curve = np.linspace(.15, 2, len(audio))
        t = np.arange(len(audio)) / RATE
        hum = np.sin(2 * np.pi * 43 * t) * rms * 4
        delayed = np.pad(audio[:-1200], (1200, 0))
        echo = reflection(audio * .22, (731, 1491, 2013, 2495)[index % 4], (.78, .62, -.68, .81)[index % 4])
        complex_echo = reflection(reflection(audio * .22, 811, .48), 1581, -.48)
        overlap = audio.copy()
        start = len(audio) // 2
        overlap = np.pad(overlap, (0, max(0, start + len(other) - len(audio))))
        overlap[start:start + len(other)] += other * .22
        for name, signal, reference in (
            ("clean", audio, text), ("quiet", audio * .055, text),
            ("very_quiet", audio * .004, text),
            ("quiet_floor", audio * .008 + noise * .00012, text),
            ("distant", (audio * .55 + delayed * .45) * .13, text),
            ("echo_varied", echo, text), ("echo_multiple", complex_echo, text),
            ("stationary_noise", audio + noise * rms * .55, text),
            ("variable_noise", audio + noise * curve * rms * .42, text),
            ("hum", audio + hum, text),
            ("different_voices", np.r_[audio, other * .075], text + " " + other_text),
            ("overlap", overlap, text + " " + other_text),
            ("clipping", np.clip(audio * 8, -1, 1), text),
            ("noise_only", noise * .0003, ""),
        ):
            yield index, name, signal.astype(np.float32), reference


def normalize(text):
    text = unicodedata.normalize("NFC", text.casefold())
    return " ".join("".join(char if char.isalnum() else " " for char in text).split())


def edits(reference, hypothesis):
    row = list(range(len(hypothesis) + 1))
    for i, left in enumerate(reference, 1):
        previous, row = row, [i]
        for j, right in enumerate(hypothesis, 1):
            row.append(min(previous[j] + 1, row[-1] + 1, previous[j - 1] + (left != right)))
    return row[-1]


def transcript(model, path):
    result, _ = model.transcribe(str(path), language="pt", beam_size=1, temperature=0, vad_filter=True)
    return normalize(" ".join(segment.text for segment in result))


def write_audio(path, audio):
    import wave

    with wave.open(str(path), "wb") as stream:
        stream.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        stream.writeframes(np.rint(audio * 32768).clip(-32768, 32767).astype("<i2").tobytes())


async def stage(_stage, _progress):
    pass


async def benchmark(args):
    model = WhisperModel(str(args.model), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
    rows = list(samples(args.parquet, args.samples))
    if len(rows) < 2:
        raise ValueError("Pelo menos dois falantes distintos são necessários")
    groups = {kind: {} for kind in args.filters}
    with tempfile.TemporaryDirectory() as directory:
        cache = Path(directory)

        async def recognize(path: Path):
            if args.cloud_audio:
                path = await compress_for_api(path, cache / "cloud.mp3", bitrate="32k")
            return transcript(model, path)

        for index, name, audio, expected in cases(rows):
            if args.scenarios and name not in args.scenarios:
                continue
            source = cache / "source.wav"
            write_audio(source, audio)
            baseline = await recognize(source)
            expected = normalize(expected)
            for kind in args.filters:
                recording_id = str(uuid.uuid4())
                filters = audio_preprocessing.ENABLED_FILTERS if kind == "adaptive" else frozenset({kind})
                chosen = await audio_preprocessing.select_audio(source, cache, recording_id, stage, filters=filters)
                changed = chosen != source
                result = await recognize(chosen) if changed else baseline
                counts = groups[kind].setdefault(name, [0, 0, 0, 0, 0, 0, 0])
                expected_words = expected.split()
                counts[0] += edits(expected_words, baseline.split())
                counts[1] += edits(expected_words, result.split())
                counts[2] += len(expected_words)
                counts[3] += edits(expected, baseline)
                counts[4] += edits(expected, result)
                counts[5] += len(expected)
                counts[6] += int(changed)
                audio_preprocessing.remove_cached_audio(cache, recording_id)
            print(f"{index+1}/{len(rows)} {name}", file=sys.stderr, flush=True)
    result = {}
    for kind, scenarios in groups.items():
        targets = TARGETS[kind]
        passed = all(target in scenarios and scenarios[target][1] < scenarios[target][0] for target in targets) and all(
            scores[1] <= scores[0] and scores[4] <= scores[3]
            for scores in scenarios.values()
        )
        result[kind] = {"passed": passed, "scenarios": {
            label: {"wer": [a / max(1, n), b / max(1, n)], "cer": [c / max(1, m), d / max(1, m)], "changed": changed, "words": n}
            for label, (a, b, n, c, d, m, changed) in scenarios.items()
        }}
    print(json.dumps({"speakers": [speaker for _, _, speaker in rows], "results": result}, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("parquet", type=Path)
    parser.add_argument("model", type=Path)
    parser.add_argument("--samples", type=int, default=8)
    parser.add_argument("--filters", nargs="+", choices=list(TARGETS), default=list(TARGETS))
    parser.add_argument("--scenarios", nargs="+", help="Test only these scenarios when tuning a filter")
    parser.add_argument("--cloud-audio", action="store_true", help="Decode the same MP3 the cloud flow would send, without an API call")
    asyncio.run(benchmark(parser.parse_args()))
