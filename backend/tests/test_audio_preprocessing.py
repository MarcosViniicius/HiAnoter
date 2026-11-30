"""Audio preparation regressions without sending any audio to a provider."""

import asyncio
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import AsyncMock, patch
import uuid
import wave

DATA = tempfile.TemporaryDirectory(prefix="hianoter-audio-test-")
os.environ["DATA_DIR"] = DATA.name
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{Path(DATA.name).as_posix()}/test.db"
os.environ["AUTH_TOKEN"] = ""
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx
import numpy as np

from app import pipeline
from app.database import async_session, engine, init_db
from app.main import app
from app.models import Recording
from app.services import audio_preprocessing as prep, audio_quality as quality


def wav(path, signal):
    with wave.open(str(path), "wb") as stream:
        stream.setparams((1, 2, quality.RATE, 0, "NONE", "not compressed"))
        stream.writeframes(np.rint(signal * 32768).clip(-32768, 32767).astype("<i2").tobytes())


class AudioTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=DATA.name)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / "source.wav"
        self.recording_id = str(uuid.uuid4())
        self.stage = AsyncMock()

    async def test_clean_and_clipped_audio_remain_byte_identical(self):
        axis = np.arange(quality.RATE * 4) / quality.RATE
        voice = 0.4 * np.sin(2 * np.pi * 800 * axis)
        for signal in (voice, np.clip(voice * 5, -1, 1)):
            wav(self.source, signal)
            original = self.source.read_bytes()
            with patch.object(quality, "_voice_mask", side_effect=lambda a: np.ones(len(a) // quality.FRAME, dtype=bool)):
                chosen = await prep.select_audio(self.source, self.root, self.recording_id, self.stage)
            self.assertEqual(chosen, self.source)
            self.assertEqual(self.source.read_bytes(), original)
            prep.remove_cached_audio(self.root, self.recording_id)

    @unittest.skipUnless(prep.available(), "FFmpeg and Silero are required for this integration test")
    async def test_highpass_uses_separate_sample_aligned_audio_and_cache(self):
        axis = np.arange(quality.RATE * 4) / quality.RATE
        wav(self.source, 0.06 * np.sin(2 * np.pi * 800 * axis) + 0.2 * np.sin(2 * np.pi * 31 * axis))
        original = self.source.read_bytes()
        with patch.object(quality, "_voice_mask", side_effect=lambda a: np.ones(len(a) // quality.FRAME, dtype=bool)):
            chosen = await prep.select_audio(self.source, self.root, self.recording_id, self.stage, filters=frozenset({"highpass"}))
        self.assertNotEqual(chosen, self.source)
        self.assertEqual(self.source.read_bytes(), original)
        with wave.open(str(chosen)) as stream:
            self.assertEqual((stream.getnframes(), stream.getframerate()), (len(axis), quality.RATE))
        self.assertEqual([item.args[0] for item in self.stage.await_args_list], ["analyzing", "enhancing", "validating", "validating"])
        with patch.object(prep, "_prepare", new=AsyncMock(side_effect=AssertionError("cache was skipped"))):
            self.assertEqual(await prep.select_audio(self.source, self.root, self.recording_id, self.stage, filters=frozenset({"highpass"})), chosen)
        prep.remove_cached_audio(self.root, self.recording_id)
        self.assertFalse(chosen.exists())

    async def test_invalid_input_uses_reference_and_removes_work_files(self):
        self.source.write_bytes(b"invalid audio")
        chosen = await prep.select_audio(self.source, self.root, self.recording_id, self.stage)
        self.assertEqual(chosen, self.source)
        self.assertFalse(list(self.root.rglob("work-*")))
        self.assertEqual(self.source.read_bytes(), b"invalid audio")

    async def test_default_profile_applies_compression_to_sustained_levels_and_keeps_weak_speech(self):
        axis = np.arange(quality.RATE * 3) / quality.RATE
        # Two sustained turns with a two-second pause. The first turn carries the
        # reference threshold and the second must keep its original amplitude.
        loud = 0.5 * np.sin(2 * np.pi * 720 * axis)
        weak = 0.025 * np.sin(2 * np.pi * 900 * axis)
        signal = np.r_[loud, np.zeros(quality.RATE * 2), weak]
        wav(self.source, signal)

        def detect(samples):
            blocks = samples.reshape(-1, quality.FRAME)
            return np.sqrt(np.mean(blocks**2, axis=1)) > 0.01

        with patch.object(quality, "_voice_mask", side_effect=detect):
            chosen = await prep.select_audio(self.source, self.root, self.recording_id, self.stage)
        self.assertNotEqual(chosen, self.source)
        with wave.open(str(chosen)) as output:
            adjusted = np.frombuffer(output.readframes(output.getnframes()), dtype="<i2").astype(float) / 32768
        self.assertEqual(len(adjusted), len(signal))
        self.assertTrue(np.allclose(adjusted[-quality.RATE:], weak[-quality.RATE:], atol=0.00004))
        self.assertLess(np.std(adjusted[quality.RATE:len(loud)]), np.std(loud[quality.RATE:]) * 0.85)

    @unittest.skipUnless(prep.available(), "FFmpeg is required for this integration test")
    async def test_very_quiet_voice_receives_gain_while_quiet_noise_is_preserved(self):
        rate = quality.RATE
        rng = np.random.default_rng(0)
        t = np.arange(3 * rate) / rate
        voice = 0.0015 * np.sin(2 * np.pi * 400 * t)
        speech = np.r_[np.zeros(rate), voice, np.zeros(rate)]
        noise = rng.normal(0, 0.00008, speech.size)

        def detect(samples):
            # Fix speech locations to test the DSP and distinguish gain from VAD recovery.
            region = np.zeros(len(samples) // quality.FRAME, dtype=bool)
            if np.max(np.abs(samples)) > 8 * np.std(samples[:rate]):
                region[50:200] = True
            return region

        with patch.object(quality, "_voice_mask", side_effect=detect):
            wav(self.source, noise)
            self.assertEqual(await prep.select_audio(self.source, self.root, self.recording_id, self.stage), self.source)
            wav(self.source, speech + noise)
            original = self.source.read_bytes()
            chosen = await prep.select_audio(self.source, self.root, self.recording_id, self.stage)

        self.assertNotEqual(chosen, self.source)
        self.assertEqual(self.source.read_bytes(), original)
        with wave.open(str(chosen)) as output:
            adjusted = np.frombuffer(output.readframes(output.getnframes()), dtype="<i2").astype(float) / 32768
        self.assertEqual(len(adjusted), len(speech))
        self.assertGreater(np.std(adjusted[rate:4 * rate]), np.std(voice) * 20)
        self.assertLess(np.max(np.abs(adjusted)), 0.4)

    @unittest.skipUnless(prep.available(), "FFmpeg is required for this integration test")
    async def test_stable_echo_is_reduced_without_shifting_the_signal(self):
        from app.services.audio_echo import find_echo

        rate = quality.RATE
        dry = np.random.default_rng(123).normal(0, 0.04, rate * 8).astype(np.float32)
        delay = 1200
        echo = dry + 0.7 * np.pad(dry[:-delay], (delay, 0))
        speech = np.ones(len(dry) // quality.FRAME, dtype=bool)
        # A quiet dry speaker in a separate region must rule out filter-wide removal.
        self.assertIsNone(find_echo(np.r_[echo, dry * .08], np.tile(speech, 2)))

        wav(self.source, echo)
        original = self.source.read_bytes()
        with patch.object(quality, "_voice_mask", return_value=speech):
            chosen = await prep.select_audio(self.source, self.root, self.recording_id, self.stage)
        self.assertNotEqual(chosen, self.source)
        self.assertEqual(self.source.read_bytes(), original)
        with wave.open(str(chosen)) as output:
            adjusted = np.frombuffer(output.readframes(output.getnframes()), dtype="<i2").astype(float) / 32768
        self.assertEqual(adjusted.size, dry.size)
        self.assertLess(np.mean((adjusted - dry) ** 2), np.mean((echo - dry) ** 2) * 0.1)

    async def test_timeout_falls_back_and_cancellation_propagates(self):
        self.source.write_bytes(b"reference")
        started = asyncio.Event()

        async def stall(*args):
            started.set()
            await asyncio.Future()

        with patch.object(prep, "available", return_value=True), patch.object(prep, "_prepare", side_effect=stall), patch.object(prep, "DEADLINE_SECONDS", 0.05):
            self.assertEqual(await prep.select_audio(self.source, self.root, self.recording_id, self.stage), self.source)
            started.clear()
            task = asyncio.create_task(prep.select_audio(self.source, self.root, self.recording_id, self.stage))
            await asyncio.wait_for(started.wait(), 2)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
        self.assertFalse(list(self.root.rglob("work-*")))

    async def test_real_wav_bypass_and_opt_in_pick_single_input_for_cloud(self):
        from app.services import transcription

        await init_db()
        wav(self.source, np.zeros(quality.RATE, dtype=np.float32))
        chosen = self.root / "candidate.wav"
        chosen.write_bytes(self.source.read_bytes())
        for enabled in (False, True):
            async with async_session() as db:
                rec = Recording(original_file_path=str(self.source), file_path=str(self.source), audio_preprocessing=enabled, transcription_provider="openrouter")
                db.add(rec)
                await db.commit()
                recording_id = rec.id

            async def select(source, directory, identifier, report):
                self.assertEqual(source, self.source)
                await report("enhancing", 10)
                await report("validating", 24)
                return chosen

            cloud = AsyncMock(return_value=("test", [{"start": 0, "end": 1, "text": "test"}], 1))
            with patch.object(prep, "select_audio", side_effect=select) as prepare, patch.object(transcription, "transcribe_cloud", cloud), patch.object(pipeline, "_maybe_auto_summarize"), patch.object(pipeline, "POLL_INTERVAL", 0):
                await pipeline.process_recording(recording_id)
            self.assertEqual(prepare.await_count, int(enabled))
            cloud.assert_awaited_once()
            self.assertEqual(cloud.call_args.args[0], str(chosen if enabled else self.source))
            self.assertEqual(cloud.call_args.kwargs["provider"], "openrouter")
            async with async_session() as db:
                rec = await db.get(Recording, recording_id)
                self.assertEqual(rec.file_path, str(self.source))
                self.assertIsNone(rec.audio_preprocessing_stage)
                self.assertEqual(rec.status, "COMPLETED")
        await engine.dispose()

    async def test_draft_omission_retry_and_retranscription_persist_the_expected_choice(self):
        await init_db()
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            upload = await client.post("/api/recordings/upload?deferred=true&audio_preprocessing=true", files={"file": ("fixture.m4a", b"fixture", "audio/mp4")})
            self.assertEqual(upload.status_code, 201, upload.text)
            recording_id = upload.json()["id"]
            path = f"/api/recordings/{recording_id}"
            self.assertTrue(upload.json()["audio_preprocessing"])
            with patch("app.routes.recordings.queue.enqueue", return_value=True):
                processed = await client.post(path + "/process", json={"language": "pt"})
                self.assertTrue(processed.json()["audio_preprocessing"])
                async with async_session() as db:
                    rec = await db.get(Recording, recording_id)
                    rec.status = "FAILED"
                    await db.commit()
                self.assertTrue((await client.post(path + "/retry")).json()["audio_preprocessing"])
                async with async_session() as db:
                    rec = await db.get(Recording, recording_id)
                    rec.status = "COMPLETED"
                    await db.commit()
                self.assertFalse((await client.post(path + "/transcribe", json={"language": "pt"})).json()["audio_preprocessing"])
                async with async_session() as db:
                    rec = await db.get(Recording, recording_id)
                    self.assertTrue(rec.original_audio_protected)
                    self.assertTrue(Path(rec.original_file_path).is_file())
        await engine.dispose()

    async def test_legacy_record_and_queue_recovery(self):
        await init_db()
        async with async_session() as db:
            rec = Recording(title="Gravação antiga")
            db.add(rec)
            await db.commit()
            recording_id = rec.id
        async with engine.begin() as connection:
            for column in ("audio_preprocessing", "original_audio_protected", "audio_preprocessing_stage"):
                await connection.exec_driver_sql(f"ALTER TABLE recordings DROP COLUMN {column}")
        await init_db()
        async with async_session() as db:
            rec = await db.get(Recording, recording_id)
            self.assertFalse(rec.audio_preprocessing)
            self.assertFalse(rec.original_audio_protected)
            rec.audio_preprocessing = True
            rec.status = "TRANSCRIBING"
            rec.audio_preprocessing_stage = "analyzing"
            await db.commit()
        self.assertIn(recording_id, await pipeline.recover_stale_recordings())
        async with async_session() as db:
            rec = await db.get(Recording, recording_id)
            self.assertTrue(rec.audio_preprocessing)
            self.assertEqual(rec.status, "QUEUED")
            self.assertIsNone(rec.audio_preprocessing_stage)
        await engine.dispose()


if __name__ == "__main__":
    unittest.main(verbosity=2)
