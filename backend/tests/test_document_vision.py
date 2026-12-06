"""Attachment uploads and image-capable generation with a simulated provider."""

import asyncio
import base64
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import httpx
import pymupdf
from PIL import Image

DATA = tempfile.TemporaryDirectory(prefix="hianoter-vision-")
os.environ.update(
    DATA_DIR=DATA.name,
    DATABASE_URL=f"sqlite+aiosqlite:///{Path(DATA.name).as_posix()}/test.db",
    AUTH_TOKEN="",
    USAGE_MODE="own",
    DEFAULT_LLM_PROVIDER="openrouter",
    OPENROUTER_API_KEY="test-vision-api-key",
    LLM_MAX_RETRIES="0",
)

from app.config import get_settings
from app.database import engine, init_db
from app.main import app
from app.models import RecordingDocument
from app.services import extractors, summarize
from app.services.document_processors.vision import image_content_parts, snapshot_document


def make_png(color):
    output = io.BytesIO()
    Image.new("RGB", (16, 16), color).save(output, format="PNG")
    return output.getvalue()


PNG = make_png("red")
OTHER_PNG = make_png("blue")


class DocumentVisionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await init_db()
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)
        self.addAsyncCleanup(engine.dispose)
        self.requests = []
        self.reject_images = False
        transport = httpx.MockTransport(self._provider)
        client_type = httpx.AsyncClient
        mocks = [
            patch.object(summarize.httpx, "AsyncClient", side_effect=lambda **kwargs: client_type(transport=transport, **kwargs)),
            patch.object(extractors, "extract_text_from_image", return_value=""),
        ]
        for mock in mocks:
            mock.start()
            self.addCleanup(mock.stop)

    def _provider(self, request):
        payload = json.loads(request.content)
        self.requests.append(payload)
        if self.reject_images and self.image_urls(payload):
            return httpx.Response(404, json={"error": {"message": "No endpoints found that support image input"}})
        output = '# Síntese\nA imagem mostra um exemplo.\n<mindmap>{"name":"Imagem","subbranches":[]}</mindmap>'
        return httpx.Response(200, json={"choices": [{"message": {"content": output}}], "usage": {"total_tokens": 7}})

    @staticmethod
    def image_urls(payload):
        return [part["image_url"]["url"] for message in payload["messages"] if isinstance(message["content"], list)
                for part in message["content"] if part["type"] == "image_url"]

    async def create_session(self):
        result = await self.client.post("/api/recordings/materials", json={"title": "Lousa", "auto_generate": False})
        self.assertEqual(result.status_code, 201, result.text)
        return "/api/recordings/" + result.json()["id"]

    async def wait_for(self, path, predicate):
        for _ in range(100):
            detail = (await self.client.get(path)).json()
            if predicate(detail):
                return detail
            await asyncio.sleep(0.02)
        self.fail(f"Job did not finish: {detail.get('summary_error_message')}")

    async def test_upload_batch_and_selected_summary_then_map_and_chat(self):
        path = await self.create_session()
        first = await self.client.post(path + "/documents/upload", files={"file": ("quadro.png", PNG, "image/png")})
        batch = await self.client.post(path + "/documents/batch", files=[("files", ("segundo.png", OTHER_PNG, "image/png"))])
        self.assertEqual(first.status_code, 201, first.text)
        self.assertEqual(batch.status_code, 201, batch.text)
        self.assertEqual(first.json()["doc_type"], "image")
        self.assertFalse(first.json()["content_text"])

        await self.client.post(path + "/summarize", json={"selected_document_ids": [first.json()["id"]]})
        detail = await self.wait_for(path, lambda data: data["status"] == "COMPLETED")
        self.assertIn("A imagem mostra", detail["summary_markdown"])
        self.assertEqual(self.image_urls(self.requests[0]), ["data:image/png;base64," + base64.b64encode(PNG).decode()])
        self.assertNotIn("segundo.png", json.dumps(self.requests[0]))

        result = await self.client.post(path + "/mindmap", json={})
        self.assertEqual(result.status_code, 200, result.text)
        await self.wait_for(path, lambda data: not data["mindmap_generating"])
        self.assertEqual(len(self.image_urls(self.requests[-1])), 2)

        result = await self.client.post(path + "/chat", json={"messages": [{"role": "user", "content": "O que está na lousa?"}]})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(len(self.image_urls(self.requests[-1])), 2)
        self.assertIn("O que está na lousa?", self.requests[-1]["messages"][-1]["content"][0]["text"])

    async def test_scanned_pdf_uses_rendered_page_during_material_synthesis(self):
        path = await self.create_session()
        with pymupdf.open() as pdf:
            page = pdf.new_page(width=150, height=150)
            page.insert_image(page.rect, stream=PNG)
            data = pdf.tobytes()
        result = await self.client.post(path + "/documents/upload", files={"file": ("caderno.pdf", data, "application/pdf")})
        self.assertEqual(result.status_code, 201, result.text)
        self.assertEqual(result.json()["diagnostics"]["scanned_pages"], 1)
        await self.client.post(path + "/process", json={})
        detail = await self.wait_for(path, lambda data: data["status"] == "COMPLETED")
        self.assertIsNone(detail["summary_error_message"])
        self.assertTrue(self.image_urls(self.requests[-1])[0].startswith("data:image/png;base64,"))

    async def test_text_fallback_uses_ocr_and_image_only_fails_clearly(self):
        root = get_settings().documents_path
        path = root / "legado.png"
        path.write_bytes(PNG)
        legacy = RecordingDocument(id="old", doc_type="image", filename="legado.png", file_path=str(path), content_text="Texto legível do OCR")
        self.reject_images = True
        await summarize.summarize_materials([snapshot_document(legacy)])
        self.assertEqual(len(self.requests), 2)
        self.assertTrue(self.image_urls(self.requests[0]))
        self.assertFalse(self.image_urls(self.requests[1]))
        self.assertIn("Texto legível do OCR", self.requests[1]["messages"][-1]["content"])

        legacy.content_text = "[Imagem / Foto anexada: legado.png]"
        self.requests.clear()
        with self.assertRaisesRegex(ValueError, "modelo de geração com entrada de imagem"):
            await summarize.summarize_materials([snapshot_document(legacy)])
        self.assertEqual(len(self.requests), 1)

    def test_visual_assets_stay_inside_documents_and_each_request_is_bounded(self):
        root = get_settings().documents_path
        valid = root / "amostra.png"
        valid.write_bytes(PNG)
        outside = root.parent / "fora.png"
        outside.write_bytes(PNG)
        docs = [{"visual_assets": [("Fora do diretório", outside)] + [(str(i), valid) for i in range(7)]}]
        parts, omitted = image_content_parts(docs, root)
        self.assertEqual(len(parts), 12)
        self.assertEqual(omitted, 2)


class OCRTests(unittest.TestCase):
    def test_ocr_prioritizes_portuguese_and_retries_sparse_rotated_text(self):
        fake = SimpleNamespace(get_languages=Mock(return_value=["eng", "por"]), image_to_string=Mock(side_effect=["", "Atenção"]))
        output = io.BytesIO()
        exif = Image.Exif()
        exif[274] = 6
        Image.new("RGB", (60, 40)).save(output, format="JPEG", exif=exif)
        extractors._ocr_languages.cache_clear()
        self.addCleanup(extractors._ocr_languages.cache_clear)
        with patch.dict("sys.modules", {"pytesseract": fake}):
            self.assertEqual(extractors.extract_text_from_image(output.getvalue()), "Atenção")
        first, second = fake.image_to_string.call_args_list
        self.assertEqual(first.args[0].size, (40, 60))
        self.assertEqual(first.kwargs["lang"], "por+eng")
        self.assertEqual(second.kwargs["config"], "--psm 11")


if __name__ == "__main__":
    unittest.main(verbosity=2)
