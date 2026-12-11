import datetime as dt
import io
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Base, Recording, SummaryVersion, TranscriptionVersion
from app.routes import library, recordings


def audio_part(value: bytes) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as audio:
        audio.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        audio.writeframes(value * 16000)
    return buffer.getvalue()


class ProjectStudyTests(unittest.IsolatedAsyncioTestCase):
    async def test_project_filters_context_visual_edits_and_review(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        engine = create_async_engine(f"sqlite+aiosqlite:///{folder / 'test.sqlite3'}")
        self.addAsyncCleanup(engine.dispose)
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        factory = async_sessionmaker(engine, expire_on_commit=False)

        async def database():
            async with factory() as session:
                yield session

        app = FastAPI()
        app.include_router(library.router)
        app.include_router(recordings.router)
        app.dependency_overrides[recordings.get_db] = database
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            group = (await client.post("/api/library/groups", json={"name": "Faculdade"})).json()
            project = (await client.post("/api/library/projects", json={
                "name": "Biologia", "group_id": group["id"], "glossary": ["citocinese", "mitose", "mitose"],
            })).json()
            self.assertEqual(project["glossary"], ["citocinese", "mitose"])
            created = dt.datetime.fromisoformat(project["created_at"])
            self.assertIsNotNone(created.tzinfo)
            with patch.object(recordings.get_settings().__class__, "uploads_path", folder):
                upload = await client.post("/api/recordings/upload", params={
                    "project_id": project["id"], "deferred": True, "transcription_provider": "local",
                }, data={"transcription_context": "Divisão celular", "transcription_terms": "Ana, cromossomo"},
                    files=[
                        ("file", ("biologia.wav", audio_part(b"\x01\x00"), "audio/wav")),
                        ("audio_parts", ("continuacao.wav", audio_part(b"\x02\x00"), "audio/wav")),
                    ])
            self.assertEqual(upload.status_code, 201, upload.text)
            rid = upload.json()["id"]
            async with factory() as session:
                recording = await session.get(Recording, rid)
                with wave.open(recording.original_file_path, "rb") as audio:
                    self.assertEqual(audio.readframes(32000), b"\x01\x00" * 16000 + b"\x02\x00" * 16000)
                recording.raw_transcript = "As células dividem seu material genético durante a mitose.\r\n \r\nA --> B & x < y."
                recording.summary_markdown = "## Divisão celular\n\nA mitose separa as cromátides."
                recording.mindmap_json = '{"name":"Original","subbranches":[{"name":"Mitose"}]}'
                recording.transcription_provider = "hianoter"
                recording.whisper_model = "internal-progress-model"
                session.add_all([
                    TranscriptionVersion(recording_id=rid, engine="hianoter", model_name="internal-audio-model"),
                    SummaryVersion(recording_id=rid, provider="hianoter", model_name="internal-summary-model"),
                    SummaryVersion(recording_id=rid, provider="openrouter", model_name="user-model"),
                ])
                session.add(Recording(title="Sem vínculo"))
                session.add(Recording(title="Relatório 100% conferido", status="QUEUED"))
                await session.commit()
            literal = await client.get("/api/recordings", params={"q": "%", "active_only": True})
            self.assertEqual([recording["title"] for recording in literal.json()], ["Relatório 100% conferido"])
            self.assertEqual((await client.get("/api/recordings", params={"q": "_"})).json(), [])
            subtitles = await client.get(f"/api/recordings/{rid}/export/srt")
            self.assertEqual(subtitles.status_code, 200)
            self.assertIn("mitose.\nA --> B & x < y.", subtitles.text)
            subtitles = await client.get(f"/api/recordings/{rid}/export/vtt")
            self.assertEqual(subtitles.status_code, 200)
            self.assertIn("mitose.\nA --&gt; B &amp; x &lt; y.", subtitles.text)
            filtered = await client.get("/api/recordings", params={
                "group_id": group["id"], "project_id": project["id"], "start_date": created.date().isoformat(),
            })
            self.assertEqual([item["id"] for item in filtered.json()], [rid])
            detail = (await client.get(f"/api/recordings/{rid}")).json()
            self.assertEqual(detail["transcription_context"], "Divisão celular")
            self.assertEqual(detail["transcription_terms"], "Ana, cromossomo")
            self.assertIsNone(detail["whisper_model"])
            self.assertEqual(detail["transcription_versions"][0]["model_name"], "")
            history = (await client.get(f"/api/recordings/{rid}/history")).json()
            self.assertEqual(history["transcriptions"][0]["model_name"], "")
            self.assertEqual({item["provider"]: item["model_name"] for item in history["summaries"]}, {
                "hianoter": "", "openrouter": "user-model",
            })
            path = f"/api/library/sessions/{rid}"
            override = await client.patch(path, json={
                "mindmap": {"name": "Editado", "subbranches": [{"name": "Citocinese", "annotation": "Final da divisão"}]},
                "chart": [{"name": "Citocinese", "value": 2}],
            })
            self.assertEqual(override.status_code, 200, override.text)
            self.assertIn("Original", override.json()["mindmap_json"])
            self.assertEqual(override.json()["visual_overrides"]["chart"][0]["value"], 2)
            restored = (await client.patch(path, json={"mindmap": None})).json()
            self.assertNotIn("mindmap", restored["visual_overrides"])
            self.assertIn("chart", restored["visual_overrides"])
            with patch("app.services.summarize._call_llm", return_value=(
                '[{"front":"O que a mitose separa?","back":"As cromátides."}]', {},
            )) as call_llm:
                first_response = await client.post(path + "/cards/generate", json={"llm_provider": "openrouter"})
                self.assertEqual(first_response.status_code, 200, first_response.text)
                first = first_response.json()
                second = (await client.post(path + "/cards/generate", json={"llm_provider": "openrouter"})).json()
                self.assertIn("A mitose separa as cromátides", call_llm.await_args.args[1])
                self.assertEqual(call_llm.await_args.kwargs["llm_provider"], "openrouter")
            self.assertEqual(first, second)
            card_id = first[0]["id"]
            review = (await client.post(f"/api/library/cards/{card_id}/review", params={"rating": "good"})).json()
            self.assertEqual(review["interval_days"], 1)
            self.assertGreater(dt.datetime.fromisoformat(review["due_at"]), created + dt.timedelta(hours=23))


if __name__ == "__main__":
    unittest.main()
