import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Base
from app.routes import recordings


class OfflineCaptureTests(unittest.IsolatedAsyncioTestCase):
    async def test_upload_retains_materials_and_replays_without_duplicate_transcription(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        uploads = root / "uploads"
        docs = root / "documents"
        uploads.mkdir()
        docs.mkdir()
        engine = create_async_engine(f"sqlite+aiosqlite:///{root / 'test.sqlite3'}")
        self.addAsyncCleanup(engine.dispose)
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        factory = async_sessionmaker(engine, expire_on_commit=False)

        async def test_db():
            async with factory() as session:
                yield session

        app = FastAPI()
        app.include_router(recordings.router)
        app.dependency_overrides[recordings.get_db] = test_db
        capture_id = str(uuid4())
        notes = [{"doc_type": "text", "filename": "Uma nota", "content_text": "Texto guardado offline."}]
        settings = recordings.get_settings()
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            with (
                patch.object(settings.__class__, "uploads_path", uploads),
                patch.object(settings.__class__, "documents_path", docs),
                patch.object(recordings.queue, "enqueue", return_value=True) as enqueue,
            ):
                async def upload():
                    return await client.post(
                        "/api/recordings/upload",
                        params={"offline_id": capture_id, "deferred": "true", "transcription_provider": "local"},
                        files=[("file", ("aula.wav", b"audio", "audio/wav")),
                               ("attachments", ("texto.txt", b"anexo", "text/plain"))],
                        data={"notes_json": json.dumps(notes)},
                    )

                replies = await asyncio.gather(upload(), upload())
                for response in replies:
                    self.assertEqual(response.status_code, 201, response.text)
                    self.assertEqual(response.json()["id"], capture_id)
                self.assertEqual(len(list(uploads.iterdir())), 1)
                self.assertEqual(len(list(docs.iterdir())), 1)
                materials = await client.get(f"/api/recordings/{capture_id}/documents")
                self.assertEqual({doc["filename"] for doc in materials.json()}, {"Uma nota", "texto.txt"})
                doc_id = next(doc["id"] for doc in materials.json() if doc["filename"] == "texto.txt")
                asset = await client.get(f"/api/recordings/{capture_id}/documents/{doc_id}/original")
                self.assertEqual(asset.content, b"anexo")
                for response in await asyncio.gather(*(
                    client.post(f"/api/recordings/{capture_id}/process", json={"only_draft": True, "llm_provider": "none"})
                    for _ in range(2)
                )):
                    self.assertEqual(response.status_code, 200, response.text)
                    self.assertEqual(response.json()["status"], "QUEUED")
                self.assertEqual(enqueue.call_count, 1)


if __name__ == "__main__":
    unittest.main()
