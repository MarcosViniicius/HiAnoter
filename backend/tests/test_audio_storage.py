"""Exercise the storage and download contracts using isolated SQLite and files."""

from __future__ import annotations

import sys
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import Settings
from app.database import get_db
from app.models import Base, Recording
from app.routes import recordings
from app.routes import storage as storage_routes
from app.services import audio_files, model_cache, storage


class AudioStorageTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.settings = Settings(_env_file=None, data_dir=str(self.folder), keep_original_upload=True)
        self.settings.ensure_dirs()
        self.engine = create_async_engine("sqlite+aiosqlite://")
        self.addAsyncCleanup(self.engine.dispose)
        async with self.engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)

        async def db_override():
            async with self.sessions() as db:
                yield db

        app = FastAPI()
        app.dependency_overrides[get_db] = db_override
        app.include_router(recordings.router)
        app.include_router(storage_routes.router)
        self.client = await self.enterAsyncContext(
            httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        )
        for module in (audio_files, model_cache, storage, storage_routes):
            self.enterContext(patch.object(module, "get_settings", return_value=self.settings))
        self.enterContext(patch.object(storage, "async_session", self.sessions))

    async def recording(self, rid, *, status="COMPLETED", shared=False, protected=False):
        source = self.settings.audio_path / f"{rid}.wav"
        with wave.open(str(source), "wb") as audio:
            audio.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
            audio.writeframes(bytes(32000))
        original = source if shared else self.settings.uploads_path / f"{rid}.wav"
        if not shared:
            original.write_bytes(source.read_bytes())
        async with self.sessions.begin() as db:
            db.add(Recording(id=rid, title=rid, file_path=str(source), original_file_path=str(original),
                             original_filename="Minha gravação.wav", status=status, original_audio_protected=protected))
        return source, original

    async def test_original_stored_head_and_real_conversion(self):
        source, original = await self.recording("audio")
        endpoint = "/api/recordings/audio/audio/download"
        self.assertEqual((await self.client.get(endpoint)).content, original.read_bytes())
        self.assertEqual((await self.client.get(endpoint, params={"format": "stored"})).content, source.read_bytes())
        response = await self.client.get("/api/recordings/audio/audio", headers={"Range": "bytes=0-3"})
        self.assertEqual((response.status_code, response.content), (206, b"RIFF"))
        formats = (await self.client.get("/api/storage/audio-formats")).json()
        if "flac" not in formats["download_formats"]:
            self.skipTest("Codificador FLAC não instalado")
        with patch.object(audio_files, "convert", wraps=audio_files.convert) as convert:
            head = await self.client.head(endpoint, params={"format": "flac"})
            self.assertEqual(head.status_code, 200, head.text)
            self.assertIn(".flac", head.headers["content-disposition"])
            self.assertEqual(head.headers["content-type"], "audio/flac")
            convert.assert_not_called()
            response = await self.client.get(endpoint, params={"format": "flac"})
            self.assertEqual(response.status_code, 200, response.text if response.status_code != 200 else "")
            self.assertEqual(response.content[:4], b"fLaC")
            convert.assert_awaited_once()
        self.assertEqual(list((self.folder / "audio-exports").iterdir()), [])
        self.assertTrue(source.is_file())
        self.assertTrue(original.is_file())

    async def test_compaction_preserves_originals_and_skips_live_audio(self):
        if "flac" not in audio_files.storage_formats():
            self.skipTest("Codificador FLAC não instalado")
        eligible, original = await self.recording("eligible")
        leased, _ = await self.recording("leased")
        draft, _ = await self.recording("draft", status="DRAFT")
        shared, _ = await self.recording("shared", shared=True)
        release = audio_files.acquire(leased)
        try:
            result = await storage._compact_audio(self.settings, "flac", automatic=True)
        finally:
            release()
        self.assertEqual(result["converted"], 1, result)
        self.assertEqual(result["originals_removed"], 0)
        self.assertFalse(eligible.exists())
        self.assertTrue(all(path.is_file() for path in (original, draft, leased, shared)))
        endpoint = "/api/recordings/eligible/audio/download"
        self.assertEqual((await self.client.get(endpoint)).content[:4], b"RIFF")
        self.assertEqual((await self.client.get(endpoint, params={"format": "stored"})).content[:4], b"fLaC")
        self.settings.keep_original_upload = False
        self.assertEqual((await storage._compact_audio(self.settings, "flac", automatic=True))["originals_removed"], 3)
        result = await self.client.get(endpoint)
        self.assertEqual(result.content[:4], b"fLaC")
        self.assertIn(".flac", result.headers["content-disposition"])

    async def test_scheduled_compaction_waits_for_interval_and_persists_across_checks(self):
        self.settings.auto_compact_days = 2
        interval = 2 * 86400
        with (
            patch.object(audio_files, "storage_formats", return_value=["flac"]),
            patch.object(storage, "_compact_audio", new_callable=AsyncMock) as compact,
        ):
            self.assertFalse(await storage.run_scheduled_compaction(now=100))
            self.assertFalse(await storage.run_scheduled_compaction(now=100 + interval - 1))
            self.assertTrue(await storage.run_scheduled_compaction(now=100 + interval))
            self.assertFalse(await storage.run_scheduled_compaction(now=100 + interval + 1))
            compact.assert_awaited_once_with(self.settings, "flac", automatic=True)
            self.assertIsNotNone(storage.usage()["last_auto_compaction_at"])
            self.settings.auto_compact_days = 0
            self.assertFalse(await storage.run_scheduled_compaction(now=100 + 2 * interval))

    async def test_remove_model_only_from_managed_cache_and_reject_busy_cache(self):
        folder = model_cache.models_dir()
        folder.mkdir(exist_ok=True)
        model = folder / "ggml-tiny.bin"
        model.write_bytes(b"test-model")
        external = self.folder / "elsewhere.bin"
        external.write_bytes(b"external")
        endpoint = "/api/storage/models/whisper-cpp%3Atiny"
        with patch.object(model_cache, "_models_busy", return_value=True):
            self.assertTrue((await self.client.get("/api/storage/models")).json()["models"][0]["in_use"])
            self.assertEqual((await self.client.delete(endpoint)).status_code, 409)
            self.assertTrue(model.is_file())
        with patch.object(model_cache, "_models_busy", return_value=False):
            result = await self.client.delete(endpoint)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["freed_bytes"], len(b"test-model"))
        self.assertFalse(model.exists())
        self.assertTrue(external.is_file())


if __name__ == "__main__":
    unittest.main()
