"""Regression coverage for the Android pipeline without Android dependencies."""

from array import array
import math
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import AsyncMock, patch
import wave

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.android_audio_preprocessing import RATE
from app.services.audio_preprocessing import select_audio


def write_voice(path: Path, amplitude: int) -> None:
    pcm = array("h", [0]) * RATE
    pcm.extend(round(amplitude * math.sin(2 * math.pi * 200 * i / RATE)) for i in range(RATE))
    pcm.extend([0] * RATE)
    if sys.byteorder != "little":
        pcm.byteswap()
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        wav.writeframes(pcm.tobytes())


class AndroidAudioPreprocessingTests(unittest.IsolatedAsyncioTestCase):
    async def test_gain_keeps_source_timing_and_reuses_cache(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            source = folder / "quiet.wav"
            write_voice(source, 180)
            original = source.read_bytes()
            stage = AsyncMock()
            with patch.dict("os.environ", {"HIANOTER_ANDROID": "1"}), patch(
                "app.services.android_native.available", return_value=True,
            ):
                actual = await select_audio(source, folder, "quiet", stage)
                self.assertNotEqual(source, actual)
                self.assertTrue(stage.await_count)
                self.assertIn("validating", [call.args[0] for call in stage.await_args_list])
                stage.reset_mock()
                self.assertEqual(actual, await select_audio(source, folder, "quiet", stage))
                stage.assert_not_awaited()
            self.assertEqual(original, source.read_bytes())
            with wave.open(str(actual), "rb") as wav:
                self.assertEqual((1, 2, RATE, 3 * RATE), wav.getparams()[:4])
                pcm = array("h", wav.readframes(3 * RATE))
                if sys.byteorder != "little":
                    pcm.byteswap()
                self.assertGreater(max(pcm), 4 * 180)
                self.assertEqual(0, max(pcm[:RATE]))

    async def test_clean_audio_and_decoder_failure_preserve_source(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            clean = folder / "clean.wav"
            write_voice(clean, 3000)
            broken = folder / "broken.m4a"
            broken.write_bytes(b"unsupported")
            with patch.dict("os.environ", {"HIANOTER_ANDROID": "1"}), patch(
                "app.services.android_native.available", return_value=True,
            ), patch(
                "app.services.android_native.decode_to_wav_for_preprocessing",
                side_effect=RuntimeError("decoder failure"),
            ):
                self.assertEqual(clean, await select_audio(clean, folder, "clean", AsyncMock()))
                self.assertEqual(broken, await select_audio(broken, folder, "broken", AsyncMock()))

    async def test_android_pipeline_reuses_original_without_duplicate_copy(self):
        from app import pipeline
        from app.database import async_session, engine, init_db
        from app.models import Recording

        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            original = folder / "uploads" / "lecture.m4a"
            original.parent.mkdir(parents=True)
            original.write_bytes(b"fake-m4a-bytes")
            db_url = f"sqlite+aiosqlite:///{(folder / 'test.db').as_posix()}"
            with patch.dict("os.environ", {
                "HIANOTER_ANDROID": "1",
                "DATA_DIR": str(folder),
                "DATABASE_URL": db_url,
                "AUTH_TOKEN": "",
            }):
                await init_db()
                try:
                    async with async_session() as db:
                        rec = Recording(
                            title="aula",
                            original_file_path=str(original),
                            status="QUEUED",
                            transcription_provider="openrouter",
                        )
                        db.add(rec)
                        await db.commit()
                        recording_id = rec.id

                    with patch.object(pipeline, "_run_transcription", new=AsyncMock()) as run, patch.object(
                        pipeline, "_maybe_auto_summarize"
                    ):
                        await pipeline.process_recording(recording_id)

                    async with async_session() as db:
                        rec = await db.get(Recording, recording_id)
                        self.assertEqual(rec.file_path, str(original))
                    audio_dir = folder / "audio"
                    duplicates = list(audio_dir.glob(f"{recording_id}*")) if audio_dir.exists() else []
                    self.assertEqual(duplicates, [])
                    self.assertEqual(original.read_bytes(), b"fake-m4a-bytes")
                    run.assert_awaited()
                finally:
                    await engine.dispose()


if __name__ == "__main__":
    unittest.main()
