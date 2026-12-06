"""Cloud requests and summary contracts; no external API calls or user data."""
import asyncio
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

DATA = Path(tempfile.mkdtemp(prefix="hianoter_cloud_tests_"))
os.environ["DATA_DIR"] = str(DATA)
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{DATA / 'test.db'}"
os.environ["AUTH_TOKEN"] = ""
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx
from app.config import Settings
from app.database import init_db, engine, async_session
from app.main import app
from app.models import Recording
from app.services import transcription, model_list, summarize
from app.services.summary_prompts import STYLE_PROMPTS, SYSTEM_CHUNK


def config(**overrides):
    return Settings(_env_file=None, data_dir=str(DATA), openrouter_api_key="test-openrouter-credential",
                    openai_api_key="test-openai-credential", groq_api_key="test-groq-credential",
                    custom_transcription_base_url="http://audio.local/v1", custom_transcription_model="custom-asr", **overrides)


OUTPUT = '# Resultado\n\nSíntese fiel.\n<icon>📚</icon>\n<action_items>[]</action_items>\n<mindmap>{"name":"Tema","subbranches":[]}</mindmap>'


class ConfigurationTests(unittest.TestCase):
    def test_provider_defaults_and_credentials_are_independent(self):
        s = config(llm_provider="custom", llm_api_key="test-other-credential")
        self.assertEqual(s.transcription_provider, "openrouter")
        for provider, key, model in [
            ("openrouter", "test-openrouter-credential", "openai/whisper-large-v3-turbo"),
            ("openai", "test-openai-credential", "gpt-transcribe"),
            ("groq", "test-groq-credential", "whisper-large-v3-turbo"),
            ("custom", "", "custom-asr"),
        ]:
            selected = s.get_effective_transcription_config(provider)
            self.assertEqual(selected["api_key"], key)
            self.assertEqual(selected["model"], model)
        self.assertEqual(s.get_effective_transcription_config("local")["model"], "large-v3-turbo-q5_0")
        with self.assertRaises(ValueError): s.get_effective_transcription_config("unknown")

    def test_llm_provider_override_selects_requested_provider(self):
        s = config(
            llm_provider="openrouter",
            openrouter_model="openai/gpt-4o-mini",
            gemini_api_key="test-gemini-credential",
            freellmapi_api_key="freellmapi-test-unified-key",
            usage_mode="own",
        )
        or_cfg = s.get_effective_llm_config("openrouter")
        self.assertEqual(or_cfg["provider"], "openrouter")
        self.assertEqual(or_cfg["api_key"], "test-openrouter-credential")

        oai_cfg = s.get_effective_llm_config("openai")
        self.assertEqual(oai_cfg["provider"], "openai")
        self.assertEqual(oai_cfg["api_key"], "test-openai-credential")

        gem_cfg = s.get_effective_llm_config("gemini")
        self.assertEqual(gem_cfg["provider"], "gemini")
        self.assertEqual(gem_cfg["api_key"], "test-gemini-credential")

        free_cfg = s.get_effective_llm_config("freellmapi")
        self.assertEqual(free_cfg["provider"], "freellmapi")
        self.assertEqual(free_cfg["mode"], "embedded")
        self.assertEqual(free_cfg["api_key"], "")
        self.assertEqual(free_cfg["base_url"], "embedded://freellmapi/v1")
        self.assertEqual(free_cfg["model"], "auto")

        custom_free = config(
            freellmapi_mode="external",
            freellmapi_api_key="freellmapi-lan-key",
            freellmapi_base_url="http://192.168.1.50:3001/v1/",
            freellmapi_model="auto:fast",
            usage_mode="own",
        ).get_effective_llm_config("freellmapi")
        self.assertEqual(custom_free["mode"], "external")
        self.assertEqual(custom_free["api_key"], "freellmapi-lan-key")
        self.assertEqual(custom_free["base_url"], "http://192.168.1.50:3001/v1")
        self.assertEqual(custom_free["model"], "auto:fast")

        with self.assertRaises(ValueError):
            s.get_effective_llm_config("unknown-llm")

    def test_all_summary_styles_render_valid_machine_readable_contracts(self):
        for style, template in STYLE_PROMPTS.items():
            with self.subTest(style=style):
                rendered = template.format(open="<action_items>", close="</action_items>", icon_open="<icon>", icon_close="</icon>", mindmap_open="<mindmap>", mindmap_close="</mindmap>")
                self.assertIn("Não invente", rendered)
                self.assertIn("não os deduza", rendered)
                self.assertEqual(summarize.extract_action_items(rendered), [])
                self.assertIsInstance(summarize.extract_mindmap(rendered), dict)
                self.assertIn("60 nós", rendered)
        self.assertNotIn("6 bullets", SYSTEM_CHUNK)

    def test_quantized_ggml_resolution_legacy_reuse_and_faster_whisper_mapping(self):
        from app.services import ggml_models

        self.assertEqual(ggml_models.canonical_ggml_filename("base"), "ggml-base-q5_1.bin")
        self.assertEqual(ggml_models.canonical_ggml_filename("small"), "ggml-small-q5_1.bin")
        self.assertEqual(ggml_models.canonical_ggml_filename("large-v3-turbo"), "ggml-large-v3-turbo-q5_0.bin")
        self.assertEqual(ggml_models.canonical_ggml_filename("large-v3-turbo-q8_0"), "ggml-large-v3-turbo-q8_0.bin")

        self.assertEqual(ggml_models.faster_whisper_model_name("large-v3-turbo-q5_0"), "large-v3-turbo")
        self.assertEqual(ggml_models.faster_whisper_model_name("large-v3-turbo-q8_0"), "large-v3-turbo")
        self.assertEqual(ggml_models.faster_whisper_model_name("small-q5_1"), "small")
        self.assertEqual(ggml_models.faster_whisper_model_name("base-q5_1"), "base")

        with tempfile.TemporaryDirectory() as tmp:
            models_dir = Path(tmp)
            # Novo download usa o arquivo quantizado compacto
            self.assertEqual(
                ggml_models.resolve_ggml_path("small", models_dir).name,
                "ggml-small-q5_1.bin",
            )
            # Se um arquivo FP16 legado já existe (>1 MB), reaproveita sem forçar re-download
            legacy = models_dir / "ggml-small.bin"
            legacy.write_bytes(b"\x00" * (1024 * 1024 + 16))
            self.assertEqual(
                ggml_models.resolve_ggml_path("small", models_dir).name,
                "ggml-small.bin",
            )
            # Pedir explicitamente small-q5_1 sempre aponta para o quantizado
            self.assertEqual(
                ggml_models.resolve_ggml_path("small-q5_1", models_dir).name,
                "ggml-small-q5_1.bin",
            )

    def test_context_truncation_is_explicit_and_keeps_both_ends(self):
        content = "INICIO " + "conteudo " * 200 + " FIM"
        result = summarize.format_context_documents([{"filename": "Fonte A", "content_text": content}], max_total_tokens=30)
        self.assertIn("Anexo 1: Fonte A", result)
        self.assertIn("INICIO", result)
        self.assertIn("FIM", result)
        self.assertIn("Trecho omitido", result)
        tiny = summarize.format_context_documents([{"content_text": content}], max_total_tokens=1)
        self.assertNotIn(" FIM", tiny, 'a zero-sized tail must not include the entire source')

    def test_oversized_segments_are_split_without_losing_words(self):
        text = " ".join(f"palavra{index}" for index in range(100))
        chunks = summarize._chunk_segments([{"start": 1, "end": 20, "text": text}], 35)
        self.assertGreater(len(chunks), 1)
        self.assertEqual(" ".join(segment["text"] for chunk in chunks for segment in chunk).split(), text.split())
        self.assertTrue(all(sum(summarize.estimate_tokens(segment["text"]) for segment in chunk) <= 35 for chunk in chunks))


class AsyncTests(unittest.IsolatedAsyncioTestCase):
    async def test_audio_catalog_uses_modality_and_separate_text_cache(self):
        calls = []
        class Client:
            def __init__(self, **kwargs): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *args): pass
            async def get(self, url, headers):
                calls.append((url, headers))
                return httpx.Response(200, json={"data": [
                    {"id": "vendor/speech", "name": "Speech", "architecture": {"output_modalities": ["transcription"]}},
                    {"id": "openai/whisper-large-v3-turbo"},
                    {"id": "text-model", "architecture": {"output_modalities": ["text"]}},
                    {"id": "gpt-audio", "architecture": {"input_modalities": ["audio"], "output_modalities": ["text", "audio"]}},
                ]})
        with patch.object(model_list, "get_settings", return_value=config()), patch.object(model_list.httpx, "AsyncClient", Client):
            audio = await model_list.fetch_models("openrouter", purpose="transcription", force=True)
            text = await model_list.fetch_models("openrouter", purpose="text", force=True)
            cached = await model_list.fetch_models("openrouter", purpose="transcription")
        self.assertIn("output_modalities=transcription", calls[0][0])
        self.assertNotIn("output_modalities", calls[1][0])
        self.assertEqual({item["id"] for item in audio["models"]}, {"vendor/speech", "openai/whisper-large-v3-turbo"})
        self.assertNotIn("vendor/speech", {item["id"] for item in text["models"]})
        self.assertEqual(cached["models"], audio["models"])
        self.assertEqual(len(calls), 2)

    async def test_groq_catalog_uses_own_key_and_excludes_chat_and_realtime(self):
        calls = []
        class Client:
            def __init__(self, **kwargs): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *args): pass
            async def get(self, url, headers):
                calls.append((url, headers))
                return httpx.Response(200, json={"data": [{"id": mid} for mid in ["whisper-large-v3", "whisper-large-v3-turbo", "llama-3.3-70b", "gpt-realtime-transcribe"]]})
        with patch.object(model_list, "get_settings", return_value=config()), patch.object(model_list.httpx, "AsyncClient", Client):
            result = await model_list.fetch_models("groq", purpose="transcription", force=True)
        self.assertEqual(len(result["models"]), 2)
        self.assertEqual(calls[0], ("https://api.groq.com/openai/v1/models", {"Authorization": "Bearer test-groq-credential"}))

    async def test_freellmapi_catalog_uses_ready_filter_and_bearer_auth(self):
        calls = []
        class Client:
            def __init__(self, **kwargs): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *args): pass
            async def get(self, url, headers):
                calls.append((url, headers))
                return httpx.Response(200, json={"object": "list", "data": [
                    {"id": "auto", "object": "model"},
                    {"id": "fusion", "object": "model"},
                    {"id": "gemini-2.5-flash", "object": "model"},
                ]})
        s = config(freellmapi_mode="external", freellmapi_api_key="freellmapi-test-key", freellmapi_base_url="http://localhost:3001/v1")
        with patch.object(model_list, "get_settings", return_value=s), patch.object(model_list.httpx, "AsyncClient", Client):
            result = await model_list.fetch_models("freellmapi", purpose="text", force=True)
        self.assertEqual(calls[0], ("http://localhost:3001/v1/models?execution_status=ready", {"Authorization": "Bearer freellmapi-test-key"}))
        self.assertEqual({item["id"] for item in result["models"]}, {"auto", "fusion", "gemini-2.5-flash"})

    async def test_each_cloud_provider_receives_its_model_key_language_and_audio(self):
        source = DATA / "audio.wav"; source.write_bytes(b"audio")
        for provider in ["openrouter", "openai", "groq", "custom"]:
            calls = []
            class Client:
                def __init__(self, **kwargs): pass
                async def __aenter__(self): return self
                async def __aexit__(self, *args): pass
                async def post(self, url, **kwargs):
                    calls.append((url, kwargs["headers"], dict(kwargs["data"]), kwargs["files"]["file"][1].read()))
                    return httpx.Response(200, json={"text": "Olá mundo"})
            async def compress(_source, target, **kwargs): target.write_bytes(b"compressed"); return target
            s = config()
            with self.subTest(provider=provider), patch.object(transcription, "get_settings", return_value=s), patch.object(httpx, "AsyncClient", Client), patch("app.services.ffmpeg.compress_for_api", side_effect=compress), patch("app.services.ffmpeg.get_audio_duration", new=AsyncMock(return_value=12)):
                text, segments, duration = await transcription.transcribe_cloud(str(source), provider=provider, language="pt-BR")
            selected = s.get_effective_transcription_config(provider)
            self.assertEqual(calls[0][0], selected["base_url"] + "/audio/transcriptions")
            self.assertEqual(calls[0][2]["model"], selected["model"])
            language_field = "languages[]" if provider == "openai" else "language"
            self.assertEqual(calls[0][2][language_field], "pt")
            self.assertNotIn("language" if provider == "openai" else "languages[]", calls[0][2])
            if provider == "openai": self.assertEqual(calls[0][2]["response_format"], "json")
            self.assertEqual(calls[0][3], b"compressed")
            self.assertEqual(calls[0][1].get("Authorization"), f"Bearer {selected['api_key']}" if selected["api_key"] else None)
            self.assertEqual((text, duration, segments[0]["end"]), ("Olá mundo", 12, 12))

    async def test_plain_json_fallback_keeps_model_and_file(self):
        source = DATA / "fallback.wav"; source.write_bytes(b"audio")
        formats = []
        class Client:
            def __init__(self, **kwargs): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *args): pass
            async def post(self, url, **kwargs):
                formats.append(kwargs["data"]["response_format"])
                self_test.assertEqual(kwargs["files"]["file"][1].read(), b"compressed")
                return httpx.Response(400, json={"error": {"message": "verbose_json unsupported"}}) if len(formats) == 1 else httpx.Response(200, json={"text": "Recuperado"})
        self_test = self
        async def compress(_source, target, **kwargs): target.write_bytes(b"compressed"); return target
        with patch.object(transcription, "get_settings", return_value=config()), patch.object(httpx, "AsyncClient", Client), patch("app.services.ffmpeg.compress_for_api", side_effect=compress), patch("app.services.ffmpeg.get_audio_duration", new=AsyncMock(return_value=9)):
            result = await transcription.transcribe_cloud(str(source), provider="groq", language="")
        self.assertEqual(formats, ["verbose_json", "json"])
        self.assertEqual(result[0], "Recuperado")

    async def test_upload_retranscribe_and_pipeline_preserve_provider_choice(self):
        await init_db()
        s = config(usage_mode="sponsored", sponsored_api_url="https://service.example.com/v1")
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            with patch("app.routes.recordings.get_settings", return_value=s):
                uploaded = await client.post("/api/recordings/upload?deferred=true&transcription_provider=groq&llm_provider=hianoter", files={"file": ("voice.wav", b"audio", "audio/wav")})
                self.assertEqual(uploaded.status_code, 201, uploaded.text)
                self.assertEqual(uploaded.json()["llm_provider"], "hianoter")
                rid = uploaded.json()["id"]
                with patch("app.routes.recordings.queue.enqueue", return_value=True) as enqueue:
                    response = await client.post(f"/api/recordings/{rid}/transcribe", json={
                        "provider": "groq", "language": "fr", "llm_provider": "gemini",
                    })
                    self.assertEqual(response.json()["llm_provider"], "gemini")
                    self.assertEqual(response.status_code, 200, response.text)
                    self.assertEqual(response.json()["whisper_model"], "whisper-large-v3-turbo")
                    self.assertEqual(enqueue.call_args.kwargs["provider"], "groq")
            from app import pipeline
            async with async_session() as db:
                recording = await db.get(Recording, rid)
                self.assertEqual(recording.llm_provider, "gemini")
                from app.models import Project
                project = Project(name="Biologia", glossary=["mitose", "citocinese"])
                db.add(project)
                await db.flush()
                recording.project_id = project.id
                recording.transcription_context = "Divisão celular"
                recording.transcription_terms = "cromátide"
                recording.file_path = str(DATA / "not-read-by-mock.wav")
                with patch.object(pipeline, "get_settings", return_value=s), patch.object(pipeline, "ensure_model", new=AsyncMock(side_effect=AssertionError("must not load a local model"))), patch.object(pipeline, "publish_state", new=AsyncMock()), patch.object(pipeline, "POLL_INTERVAL", 0), patch.object(transcription, "transcribe_cloud", new=AsyncMock(return_value=("Fala", [{"start": 0, "end": 2, "text": "Fala"}], 2))) as cloud:
                    await pipeline._run_transcription(recording, db, provider="groq", language="fr")
                    self.assertEqual(cloud.call_args.kwargs["provider"], "groq")
                    self.assertEqual(cloud.call_args.kwargs["language"], "fr")
                    self.assertEqual(cloud.call_args.kwargs["prompt"], "Divisão celular. cromátide, mitose, citocinese")
        await engine.dispose()

    async def test_automatic_summary_uses_the_session_provider_and_can_be_skipped(self):
        from app import pipeline

        recording = Recording(id="mixed-audio", execution_mode="IMMEDIATE", summary_style="ANNOTATED", llm_provider="gemini")
        gather = AsyncMock()
        with (
            patch.object(pipeline, "get_settings", return_value=config(usage_mode="sponsored")),
            patch("app.services.summary_job.gather_and_run_summary", gather),
        ):
            pipeline._maybe_auto_summarize(recording)
            recording.llm_provider = "none"
            pipeline._maybe_auto_summarize(recording)
            await asyncio.sleep(0)

        gather.assert_awaited_once_with("mixed-audio", style="ANNOTATED", llm_provider="gemini")

    async def test_stalled_transcription_marks_failure_and_releases_the_queue(self):
        from app import pipeline
        from app.queue import PipelineQueue

        await init_db()
        settings = config(auto_summarize=False, pipeline_concurrency=1)
        stalled = DATA / "stalled.wav"
        healthy = DATA / "healthy.wav"
        for path in (stalled, healthy):
            path.write_bytes(b"original")
        async with async_session() as db:
            for path in (stalled, healthy):
                db.add(Recording(id=path.stem, title=path.stem, original_file_path=str(path),
                                 file_path=str(path), status="QUEUED", transcription_provider="groq"))
            await db.commit()

        async def provider(path, **kwargs):
            if path == str(stalled):
                await asyncio.Event().wait()
            return "Fala", [{"start": 0, "end": 2, "text": "Fala"}], 2

        queue = PipelineQueue()
        with (
            patch.object(pipeline, "get_settings", return_value=settings),
            patch.object(pipeline, "POLL_INTERVAL", 0.005),
            patch.object(pipeline, "TRANSCRIPTION_STALL_SECONDS", 0.03),
            patch.object(transcription, "transcribe_cloud", side_effect=provider),
        ):
            await queue.start()
            try:
                queue.enqueue(stalled.stem)
                queue.enqueue(healthy.stem)
                await asyncio.wait_for(queue._queue.join(), 2)
            finally:
                await queue.stop()
        async with async_session() as db:
            failed = await db.get(Recording, stalled.stem)
            completed = await db.get(Recording, healthy.stem)
            self.assertEqual(failed.status, "FAILED")
            self.assertIn("O áudio está salvo", failed.error_message)
            self.assertEqual((completed.status, completed.progress_pct), ("COMPLETED", 100))
            self.assertEqual(stalled.read_bytes(), b"original")
        await engine.dispose()

    async def test_single_summary_preserves_sources_customization_and_json_parsing(self):
        for style in STYLE_PROMPTS:
            call = AsyncMock(return_value=(OUTPUT, {"total_tokens": 10}))
            with patch.object(summarize, "get_settings", return_value=config()), patch.object(summarize, "_call_llm", call), patch.object(summarize, "_estimate_cost", return_value=0.01):
                result = await summarize.summarize_transcript("Orçamento de R$ 250, sem prazo definido.", [], style=style, context_docs=[{"filename": "Apoio", "content_text": "Não atribuir esta fonte à fala."}], additional_instructions="Foque nas decisões")
            system, user = call.call_args.args
            self.assertIn("Foque nas decisões", user)
            self.assertIn("R$ 250", user)
            self.assertIn("<context_documents>", user)
            self.assertIn("<transcript>", user)
            self.assertEqual(result["action_items"], [])
            self.assertEqual(json.loads(result["mindmap_json"])["name"], "Tema")
            self.assertNotIn("<mindmap>", result["summary_markdown"])

    async def test_long_raw_transcript_is_chunked_and_usage_includes_every_call(self):
        calls = []
        async def llm(system, user):
            calls.append((system, user))
            return ("Notas do trecho" if system == SYSTEM_CHUNK else OUTPUT, {"total_tokens": 7})
        text = " ".join(f"tema{index}" for index in range(80))
        for segments in ([], [{"text": ""}]):
            calls.clear()
            with patch.object(summarize, "get_settings", return_value=config(llm_chunk_token_limit=45)), patch.object(summarize, "_call_llm", side_effect=llm), patch.object(summarize, "_estimate_cost", return_value=0.02):
                result = await summarize.summarize_transcript(text, segments, context_docs=[{"filename": "Anexo", "content_text": "Contexto só do anexo"}])
            self.assertGreater(len(calls), 2)
            self.assertTrue(all("Contexto só do anexo" not in user for _, user in calls[:-1]))
            self.assertIn("Contexto só do anexo", calls[-1][1])
            self.assertEqual(result["total_tokens"], len(calls) * 7)
            self.assertAlmostEqual(result["llm_cost_usd"], len(calls) * 0.02)

    async def test_empty_input_never_calls_the_model(self):
        call = AsyncMock()
        with patch.object(summarize, "_call_llm", call):
            with self.assertRaises(ValueError): await summarize.summarize_transcript(" ", [])
            with self.assertRaises(ValueError): await summarize.summarize_materials([])
        call.assert_not_called()

    async def test_standalone_map_uses_factual_contract_and_marks_omitted_input(self):
        response = {"name": "Tema", "subbranches": [{"name": "Conceito", "subbranches": []}]}
        call = AsyncMock(return_value=(json.dumps(response), {"total_tokens": 3}))
        with patch.object(summarize, "get_settings", return_value=config()), patch.object(summarize, "_call_llm", call), patch.object(summarize, "_estimate_cost", return_value=0.01):
            result = await summarize.generate_standalone_mindmap("conteúdo " * 2000, llm_provider="gemini")
        self.assertEqual(call.call_args.kwargs["llm_provider"], "gemini")
        self.assertEqual(result["mindmap"], response)
        self.assertIn("60 nós", call.call_args.args[0])
        self.assertIn("Trecho omitido", call.call_args.args[1])


if __name__ == "__main__":
    unittest.main(verbosity=2)
