"""Configuration diagnostics use isolated settings and mocked provider requests."""
import asyncio
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

DATA = Path(tempfile.mkdtemp(prefix="hianoter_diagnostics_"))
os.environ["DATA_DIR"] = str(DATA)
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{DATA / 'test.db'}"
os.environ["AUTH_TOKEN"] = ""
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx
from app.main import app
from app import config
from app.database import init_db, engine
from app.services import diagnostics


def saved_settings(**values):
    data = dict(_env_file=None, data_dir=str(DATA), llm_provider="openrouter", llm_api_key="", openrouter_api_key="", transcription_provider="local")
    data.update(values)
    return config.Settings(**data)


class DiagnosticsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await init_db()

    async def asyncTearDown(self):
        await engine.dispose()

    async def test_endpoint_checks_unsaved_values_without_persisting(self):
        saved = saved_settings()
        draft = {"llm_provider": "custom", "llm_base_url": "http://test-model/v1", "llm_model": "selected-model", "llm_api_key": "test-draft-credential"}
        with patch.object(diagnostics, "get_settings", return_value=saved), patch.object(config, "_read_overrides", return_value=saved.model_dump()), patch.object(config, "_write_overrides") as write, patch.object(diagnostics, "ffmpeg_available", return_value=True), patch("app.device.get_current", return_value=SimpleNamespace(engine="faster-whisper")), patch.object(diagnostics, "_ping_llm", new=AsyncMock(return_value=(True, "Modelo aceitou o teste"))) as ping:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                result = await client.post("/api/settings/test", json={"values": draft})
            self.assertEqual(result.status_code, 200, result.text)
            self.assertTrue(result.json()["ok"], result.text)
            self.assertEqual(ping.call_args.args[:3], ("http://test-model/v1", "test-draft-credential", "selected-model"))
            write.assert_not_called()

    async def test_legacy_request_uses_saved_settings(self):
        saved = saved_settings(llm_provider="custom", llm_base_url="http://saved/v1", llm_model="saved-model")
        with patch.object(config, "get_settings", return_value=saved), patch.object(diagnostics, "run_diagnostics", new=AsyncMock(return_value={"ok": True, "checks": []})) as run:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                response = await client.post("/api/settings/test")
        self.assertEqual(response.status_code, 200)
        self.assertIs(run.call_args.args[0], saved)

    async def test_sponsored_diagnostics_hide_model_choice_and_provider_error_details(self):
        settings = saved_settings(usage_mode="sponsored", sponsored_api_url="https://sponsored.test/v1")
        audio_ok, audio_detail = await diagnostics._check_transcription(settings)
        self.assertTrue(audio_ok)
        self.assertNotIn(config.SPONSORED_AUDIO_MODEL, audio_detail)
        for ok in (True, False):
            with patch.object(diagnostics, "_ping_llm", new=AsyncMock(return_value=(ok, "internal-model"))):
                check_ok, detail = await diagnostics._check_llm(settings)
            self.assertEqual(check_ok, ok)
            self.assertIn("API do HiAnoter", detail)
            self.assertNotIn("internal-model", detail)

    async def test_preview_rejects_invalid_settings_without_side_effects(self):
        with patch.object(config, "_read_overrides", return_value=saved_settings().model_dump()), patch.object(config, "_write_overrides") as write, patch.object(config, "_reset_runtime") as reset:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                for values in ({"unknown_setting": True}, {"pipeline_concurrency": "not-a-number"}):
                    response = await client.post("/api/settings/test", json={"values": values})
                    self.assertEqual(response.status_code, 400, response.text)
            write.assert_not_called(); reset.assert_not_called()

    async def test_preview_keeps_unchanged_secrets_and_respects_explicit_clear(self):
        saved = saved_settings(openai_api_key="test-saved-credential")
        with patch.object(config, "_read_overrides", return_value=saved.model_dump()), patch.dict(os.environ, {"OPENAI_API_KEY": ""}), patch.object(config, "_write_overrides") as write:
            for value in ("", None, config.UNCHANGED_SECRET):
                self.assertEqual(config.preview_settings({"openai_api_key": value}).openai_api_key, "test-saved-credential")
            self.assertEqual(config.preview_settings({"openai_api_key": config.UNSET_SECRET}).openai_api_key, "")
            write.assert_not_called()

    async def test_checks_run_independently_and_concurrently(self):
        started = set(); all_started = asyncio.Event()
        def operation(name):
            async def run(_settings):
                started.add(name)
                if len(started) == 3: all_started.set()
                await asyncio.wait_for(all_started.wait(), timeout=0.2)
                return True, name
            return run
        with patch.object(diagnostics, "_check_audio", side_effect=operation("audio")), patch.object(diagnostics, "_check_transcription", side_effect=operation("transcription")), patch.object(diagnostics, "_check_llm", side_effect=operation("llm")):
            result = await diagnostics.run_diagnostics(saved_settings())
        self.assertTrue(result["ok"], result)
        self.assertEqual(started, {"audio", "transcription", "llm"})

    async def test_slow_check_times_out_while_preserving_other_results(self):
        async def wait_forever(_settings): await asyncio.Event().wait()
        with patch.object(diagnostics, "CHECK_TIMEOUT", 0.02), patch.object(diagnostics, "_check_audio", new=AsyncMock(return_value=(True, "OK"))), patch.object(diagnostics, "_check_transcription", new=AsyncMock(return_value=(True, "OK"))), patch.object(diagnostics, "_check_llm", side_effect=wait_forever):
            result = await asyncio.wait_for(diagnostics.run_diagnostics(saved_settings()), timeout=0.5)
        self.assertFalse(result["ok"])
        self.assertEqual([item["ok"] for item in result["checks"]], [True, True, False])
        self.assertIn("Tempo limite", result["checks"][-1]["detail"])

    async def test_failed_check_does_not_hide_the_others(self):
        with patch.object(diagnostics, "_check_audio", new=AsyncMock(side_effect=RuntimeError("test-secret"))), patch.object(diagnostics, "_check_transcription", new=AsyncMock(return_value=(True, "OK"))), patch.object(diagnostics, "_check_llm", new=AsyncMock(return_value=(True, "OK"))):
            result = await diagnostics.run_diagnostics(saved_settings())
        self.assertEqual([item["ok"] for item in result["checks"]], [False, True, True])
        self.assertNotIn("test-secret", str(result))

    async def test_chat_probe_retries_only_incompatible_token_parameter(self):
        requests = []
        class Client:
            def __init__(self, **kwargs): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *args): pass
            async def post(self, url, **kwargs):
                requests.append(kwargs["json"].copy())
                if "max_tokens" in kwargs["json"]:
                    return httpx.Response(400, json={"error": {"message": "Unsupported parameter: max_tokens. Use max_completion_tokens.", "param": "max_tokens"}})
                return httpx.Response(200, json={"choices": [{"message": {"content": "OK"}}]})
        with patch.object(diagnostics.httpx, "AsyncClient", Client):
            ok, detail = await diagnostics._ping_llm("http://test-model/v1", "test-credential", "reasoning-model")
        self.assertTrue(ok, detail)
        self.assertEqual(len(requests), 2)
        self.assertIn("max_completion_tokens", requests[1])
        self.assertNotIn("max_tokens", requests[1])

    async def test_http_errors_are_readable_redacted_and_not_retried(self):
        requests = []
        class Client:
            def __init__(self, **kwargs): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *args): pass
            async def post(self, url, **kwargs):
                requests.append(kwargs)
                return httpx.Response(401, json={"error": {"message": "Invalid key: test-private-credential"}})
        with patch.object(diagnostics.httpx, "AsyncClient", Client):
            ok, detail = await diagnostics._ping_llm("https://api.openai.com/v1", "test-private-credential", "o3")
        self.assertFalse(ok)
        self.assertIn("401", detail)
        self.assertNotIn("test-private-credential", detail)
        self.assertEqual(len(requests), 1)
        self.assertIn("max_completion_tokens", requests[0]["json"])

    async def test_network_timeout_does_not_leak_connection_details(self):
        class Client:
            def __init__(self, **kwargs): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *args): pass
            async def post(self, *args, **kwargs): raise httpx.ReadTimeout("private-connection-information")
        with patch.object(diagnostics.httpx, "AsyncClient", Client):
            ok, detail = await diagnostics._ping_llm("http://test/v1", "test-key", "model")
        self.assertFalse(ok)
        self.assertIn("demorou", detail)
        self.assertNotIn("private-connection-information", detail)


if __name__ == "__main__":
    unittest.main(verbosity=2)
