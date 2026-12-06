"""Regressões de idioma, fila, listagem e processamento, isoladas dos dados do usuário."""
import asyncio
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

DATA = Path(tempfile.mkdtemp(prefix="hianoter_responsiveness_"))
os.environ["DATA_DIR"] = str(DATA)
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{DATA / 'test.db'}"
os.environ["AUTH_TOKEN"] = ""
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx
from app.database import engine, init_db
from app.main import app
from app.services import transcription, model_list
from app.services.document_processors.models import DocumentManifest
from app.queue import PipelineQueue


class TranscriptionTests(unittest.TestCase):
    def test_provider_uses_its_own_saved_key(self):
        from app.config import Settings
        settings = Settings(_env_file=None, llm_provider="openai", llm_api_key="previous-key", openai_api_key="provider-key")
        self.assertEqual(settings.get_effective_llm_config()["api_key"], "provider-key")

    def test_language_overrides_and_auto_detect(self):
        with patch.object(transcription, "get_settings", return_value=SimpleNamespace(whisper_language="en")):
            self.assertEqual(transcription.normalize_language(None), "en")
            self.assertEqual(transcription.normalize_language("pt-BR"), "pt")
            self.assertEqual(transcription.normalize_language("FR"), "fr")
            self.assertIsNone(transcription.normalize_language(""))
            self.assertIsNone(transcription.normalize_language("auto"))

    def test_local_model_receives_selected_language_and_no_invalid_thread_argument(self):
        model = Mock()
        model.transcribe.return_value = ([], SimpleNamespace(duration=2))
        with patch.object(transcription, "get_settings", return_value=SimpleNamespace(whisper_language="en", whisper_model="base")), patch.object(transcription, "_speed_params", return_value={"beam": 1, "fallback": False, "threads": 8}), patch("app.services.model_cache.mark_used"):
            transcription.transcribe_sync("fake.wav", model=model, model_name="small", language="pt-br", engine="faster-whisper")
            self.assertEqual(model.transcribe.call_args.kwargs["language"], "pt")
            self.assertNotIn("cpu_threads", model.transcribe.call_args.kwargs)
            transcription.transcribe_sync("fake.wav", model=model, language="", engine="faster-whisper")
            self.assertIsNone(model.transcribe.call_args.kwargs["language"])
            self.assertEqual(transcription._active_jobs, 0)

    def test_whisper_cpp_receives_language(self):
        model = Mock()
        model.transcribe.return_value = []
        with patch.object(transcription, "_wav_duration", return_value=1):
            transcription._transcribe_wc(model, "fake.wav", None, "es")
        self.assertEqual(model.transcribe.call_args.kwargs["language"], "es")


class AsyncTests(unittest.IsolatedAsyncioTestCase):
    async def test_user_can_cancel_active_and_waiting_jobs_without_stopping_worker(self):
        queue = PipelineQueue()
        active = asyncio.Event()
        ran = []

        async def process(recording_id, **_options):
            ran.append(recording_id)
            if recording_id == "active":
                active.set()
                await asyncio.Event().wait()

        with patch("app.queue.process_recording", side_effect=process), \
             patch("app.pipeline.restore_cancelled_recording", new_callable=AsyncMock, return_value=True):
            await queue.start()
            try:
                self.assertTrue(queue.enqueue("active"))
                await asyncio.wait_for(active.wait(), 1)
                self.assertTrue(queue.enqueue("waiting"))
                self.assertTrue(await queue.cancel("waiting"))
                self.assertTrue(queue.enqueue("waiting"))
                self.assertTrue(await queue.cancel("active"))
                await asyncio.wait_for(queue._queue.join(), 1)
                self.assertEqual(ran, ["active", "waiting"])
                self.assertFalse(queue.is_pending("active"))
            finally:
                await queue.stop()

    async def test_queue_stop_balances_sentinels(self):
        queue = PipelineQueue()
        await queue.start()
        await queue.stop()
        await asyncio.wait_for(queue._queue.join(), timeout=0.1)

    async def test_queue_restart_drops_old_pending_jobs(self):
        queue = PipelineQueue()
        started = asyncio.Event()
        async def process(*args, **kwargs):
            started.set()
            await asyncio.Event().wait()
        with patch("app.queue.process_recording", side_effect=process):
            queue.enqueue("running")
            queue.enqueue("waiting")
            await queue.start()
            await started.wait()
            await queue.stop(timeout=0.01)
            self.assertTrue(queue.enqueue("waiting"), "previous pending jobs must not prevent re-enqueue after restart")
            await queue.start()
            await asyncio.sleep(0)
            self.assertTrue(all(not worker.done() for worker in queue._workers))
            await queue.stop(timeout=0.01)

    async def test_queue_cancel_now_allows_immediate_restart(self):
        queue = PipelineQueue()
        started = asyncio.Event()

        async def blocked(*args, **kwargs):
            started.set()
            await asyncio.Event().wait()

        with patch("app.queue.process_recording", side_effect=blocked):
            await queue.start()
            queue.enqueue("active")
            queue.enqueue("waiting")
            await started.wait()
            queue.cancel_worker_now()
            self.assertFalse(queue.enqueue("during-stop"))
            await queue.start()
            await asyncio.wait_for(queue._queue.join(), timeout=0.1)
            self.assertFalse(queue._pending)
            self.assertEqual(queue._order, [])
            self.assertTrue(all(not worker.done() for worker in queue._workers))
            self.assertTrue(queue.enqueue("waiting"))
            await queue.stop(timeout=0.01)
            await asyncio.wait_for(queue._queue.join(), timeout=0.1)

    async def test_queue_repeated_start_stop(self):
        queue = PipelineQueue()
        with patch("app.queue.process_recording", new_callable=AsyncMock) as process:
            for _ in range(4):
                await queue.start()
                workers = list(queue._workers)
                await queue.start()
                self.assertEqual(queue._workers, workers)
                self.assertTrue(queue.enqueue("same"))
                await asyncio.wait_for(queue._queue.join(), timeout=0.2)
                await queue.stop()
                await queue.stop()
                await asyncio.wait_for(queue._queue.join(), timeout=0.1)
                self.assertFalse(queue._pending)
                self.assertEqual(queue._order, [])
            self.assertEqual(process.await_count, 4)

    async def test_mindmap_job_is_deduplicated_and_releases_running_flag(self):
        from app.services import summary_job
        release = asyncio.Event()
        async def work(*args, **kwargs): await release.wait()
        with patch.object(summary_job, "run_mindmap_job", side_effect=work):
            first = summary_job.start_mindmap_job("map-test")
            self.assertTrue(summary_job.is_mindmap_running("map-test"))
            self.assertIs(summary_job.start_mindmap_job("map-test"), first)
            release.set()
            await first
            await asyncio.sleep(0)
            self.assertFalse(summary_job.is_mindmap_running("map-test"))

    async def test_model_cache_changes_only_when_model_changes(self):
        transcription.unload_models()
        transcription._fw_lock = None
        first, second = object(), object()
        with patch.object(transcription, "_load_fw", side_effect=[first, second]) as load:
            self.assertIs(await transcription._fw_ensure("tiny"), first)
            self.assertIs(await transcription._fw_ensure("tiny"), first)
            self.assertIs(await transcription._fw_ensure("small"), second)
            self.assertEqual(load.call_count, 2)
            self.assertIn("faster-whisper:small", transcription.loaded_model_keys())
        transcription.unload_models()

    async def test_running_queue_job_is_deduplicated(self):
        queue = PipelineQueue()
        started, release = asyncio.Event(), asyncio.Event()
        async def process(*args, **kwargs):
            started.set()
            await release.wait()
        with patch("app.queue.process_recording", side_effect=process):
            queue.enqueue("same", language="es")
            worker = asyncio.create_task(queue._run())
            await started.wait()
            self.assertFalse(queue.enqueue("same"))
            self.assertIsNone(queue.position_for("same"))
            release.set()
            await queue._queue.join()
            self.assertTrue(queue.enqueue("same"))
            worker.cancel()
            await asyncio.gather(worker, return_exceptions=True)

    async def test_model_list_uses_selected_provider_and_isolates_endpoints(self):
        calls = []
        class Client:
            def __init__(self, **kwargs): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *args): pass
            async def get(self, url, headers):
                calls.append((url, headers))
                return httpx.Response(200, json={"data": [{"id": "served-" + str(len(calls)), "context_length": "8192"}, None, {"id": "text-embedding-3-small"}]})
        with patch.object(model_list.httpx, "AsyncClient", Client):
            one = await model_list.fetch_models(provider="custom", base_url="http://first/v1/", api_key="fake-local")
            cached = await model_list.fetch_models(provider="custom", base_url="http://first/v1", api_key="fake-local")
            two = await model_list.fetch_models(provider="custom", base_url="http://second/v1", api_key="fake-local")
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][0], "http://first/v1/models")
        self.assertEqual(len(one["models"]), 1)
        self.assertEqual(one["models"][0]["context"], 8192)
        self.assertEqual(cached["source"], "cache")
        self.assertNotEqual(one["models"][0]["id"], two["models"][0]["id"])

    async def test_invalid_model_credentials_return_actionable_error(self):
        class Client:
            def __init__(self, **kwargs): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *args): pass
            async def get(self, url, headers): return httpx.Response(401)
        with patch.object(model_list.httpx, "AsyncClient", Client):
            result = await model_list.fetch_models(provider="custom", base_url="http://denied/v1", force=True)
        self.assertEqual(result["models"], [])
        self.assertIn("inválida", result["error"])

    async def test_failed_document_batch_keeps_only_previously_committed_documents(self):
        await init_db()

        def extract(**kwargs):
            if kwargs["filename"] == "failed.txt":
                raise ValueError("Falha simulada na extração do segundo arquivo")
            filename = kwargs["filename"]
            directory = kwargs["doc_dir"]
            directory.mkdir(parents=True, exist_ok=True)
            original = f"original_{filename}"
            (directory / original).write_bytes(kwargs["content"])
            return DocumentManifest(
                document_id=kwargs["doc_id"], recording_id=kwargs["recording_id"],
                filename=filename, mime_type="text/plain", original_rel_path=original,
                full_markdown="Conteúdo de teste",
            )

        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            audio = await client.post("/api/recordings/upload?deferred=true", files={"file": ("batch.wav", b"audio", "audio/wav")})
            self.assertEqual(audio.status_code, 201, audio.text)
            rid = audio.json()["id"]
            with patch("app.routes.recordings.process_universal_document", side_effect=extract):
                existing = await client.post(f"/api/recordings/{rid}/documents/upload", files={"file": ("existing.txt", b"already saved", "text/plain")})
                self.assertEqual(existing.status_code, 201, existing.text)
                batch = await client.post(f"/api/recordings/{rid}/documents/batch", files=[
                    ("files", ("first.txt", b"first", "text/plain")),
                    ("files", ("failed.txt", b"second", "text/plain")),
                ])
                self.assertEqual(batch.status_code, 500, batch.text)
            documents = await client.get(f"/api/recordings/{rid}/documents")
            self.assertEqual(documents.status_code, 200, documents.text)
            self.assertEqual([doc["id"] for doc in documents.json()], [existing.json()["id"]])
        await engine.dispose()

    async def test_m4a_upload_accepts_android_mime_variants_and_preserves_audio(self):
        await init_db()
        audio = (Path(__file__).resolve().parents[2] / "frontend/tests/fixtures/voice-note.m4a").read_bytes()
        self.assertIn(b"ftyp", audio[:32], "fixture must be a real M4A container")
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            for filename, mime in (
                ("gravacao.m4a", "audio/mp4"),
                ("gravacao.M4A", "audio/x-m4a"),
                ("gravacao.m4a", "application/octet-stream"),
            ):
                with self.subTest(filename=filename, mime=mime):
                    uploaded = await client.post("/api/recordings/upload?deferred=true", files={"file": (filename, audio, mime)})
                    self.assertEqual(uploaded.status_code, 201, uploaded.text)
                    result = uploaded.json()
                    self.assertEqual(result["status"], "DRAFT")
                    saved = await client.get(f"/api/recordings/{result['id']}/audio")
                    self.assertEqual(saved.status_code, 200, saved.text)
                    self.assertEqual(saved.content, audio)
        await engine.dispose()

    async def test_upload_process_language_and_queued_conflict(self):
        await init_db()
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            result = await client.post("/api/recordings/upload?deferred=true&language=es", files={"file": ("aula.wav", b"test audio", "audio/wav")})
            self.assertEqual(result.status_code, 201, result.text)
            rid = result.json()["id"]
            with patch("app.routes.recordings.queue.enqueue", return_value=True) as enqueue:
                started = await client.post(f"/api/recordings/{rid}/process", json={"language": ""})
                self.assertEqual(started.status_code, 200, started.text)
                self.assertEqual(started.json()["language"], "")
                self.assertEqual(enqueue.call_args.kwargs["language"], "")
                duplicate = await client.post(f"/api/recordings/{rid}/transcribe", json={"language": "fr"})
                self.assertEqual(duplicate.status_code, 409)
                self.assertEqual(enqueue.call_count, 1)
            listing = await client.get("/api/recordings")
            self.assertEqual(listing.status_code, 200, listing.text)
            self.assertEqual(listing.json()[0]["id"], rid)
            for extension in ("flac", "aac", "wma"):
                accepted = await client.post("/api/recordings/upload?deferred=true", files={"file": (f"audio.{extension}", b"fixture", "audio/octet-stream")})
                self.assertEqual(accepted.status_code, 201, accepted.text)
            with patch("app.routes.recordings.summary_job.is_mindmap_running", return_value=True):
                current = await client.get(f"/api/recordings/{rid}")
                self.assertTrue(current.json()["mindmap_generating"])
            with patch("app.routes.recordings.summary_job.start_summary_job") as job:
                materials = await client.post("/api/recordings/materials", json={
                    "title": "Materiais", "auto_generate": True,
                    "materials": [{"doc_type": "text", "title": "Nota", "content": "Conteúdo de estudo."}],
                })
                self.assertEqual(materials.status_code, 201, materials.text)
                self.assertEqual(materials.json()["status"], "SUMMARIZING")
                self.assertTrue(job.call_args.kwargs["is_materials_only"])
            saved = await client.patch("/api/settings", json={"values": {"theme": "dark"}})
            self.assertEqual(saved.status_code, 200, saved.text)
            configured = await client.get("/api/settings")
            self.assertEqual(next(item["value"] for item in configured.json()["settings"] if item["key"] == "theme"), "dark")
        await engine.dispose()


if __name__ == "__main__":
    unittest.main(verbosity=2)
