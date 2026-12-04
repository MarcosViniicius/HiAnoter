import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from app.config import SPONSORED_AUDIO_MODEL, SPONSORED_TEXT_MODEL, Settings, preview_settings
from sponsored_gateway import app


class SponsoredModeTests(unittest.TestCase):
    def test_mode_changes_routing_without_changing_personal_providers(self):
        own = Settings(
            _env_file=None,
            transcription_provider="groq",
            groq_api_key="personal-audio",
            llm_provider="openai",
            openai_api_key="personal-text",
            sponsored_api_url="https://service.example.com/v1/",
        )
        sponsored = own.model_copy(update={"usage_mode": "sponsored"})
        self.assertEqual(sponsored.get_new_transcription_config(None, None), {
            "base_url": "https://service.example.com/v1",
            "model": SPONSORED_AUDIO_MODEL, "api_key": "", "provider": "hianoter",
        })
        self.assertEqual(sponsored.get_effective_llm_config()["api_key"], "")
        self.assertEqual(sponsored.get_effective_llm_config()["model"], SPONSORED_TEXT_MODEL)
        self.assertEqual(sponsored.get_new_transcription_config("local", "tiny")["provider"], "local")
        self.assertEqual(sponsored.get_new_transcription_config("groq", None)["api_key"], "personal-audio")
        self.assertEqual(own.get_new_transcription_config("hianoter", None)["provider"], "hianoter")
        self.assertEqual(sponsored.get_effective_llm_config("openai")["api_key"], "personal-text")
        self.assertEqual(own.get_effective_llm_config()["api_key"], "personal-text")

    def test_independent_defaults_and_provider_specific_settings(self):
        settings = Settings(
            _env_file=None, usage_mode="sponsored",
            default_transcription_provider="local", default_llm_provider="gemini",
            llm_provider="openai", llm_model="legacy-openai",
            gemini_llm_model="my-gemini", gemini_api_key="gemini-key",
            custom_llm_base_url="http://localhost:1234/v1", custom_llm_model="my-local-model",
        )
        self.assertEqual(settings.get_new_transcription_config(None, None)["provider"], "local")
        self.assertEqual(settings.get_effective_llm_config()["model"], "my-gemini")
        self.assertEqual(settings.get_effective_llm_config("openai")["model"], "legacy-openai")
        custom = settings.get_effective_llm_config("custom")
        self.assertEqual(custom["model"], "my-local-model")
        self.assertEqual(custom["base_url"], "http://localhost:1234/v1")
        self.assertEqual(custom["api_key"], "local")

    def test_missing_or_non_https_service_cannot_be_used(self):
        for url in ("", "http://localhost", "https://user:secret@service.example"):
            settings = Settings(_env_file=None, usage_mode="sponsored", sponsored_api_url=url)
            self.assertFalse(settings.sponsored_available)
            with self.assertRaisesRegex(ValueError, "API do HiAnoter está indisponível"):
                settings.get_effective_llm_config()

    def test_android_bundled_key_targets_openrouter_and_does_not_override_personal_mode(self):
        settings = Settings(_env_file=None, usage_mode="sponsored", openai_api_key="personal-key", llm_provider="openai")
        with patch.dict("os.environ", {"HIANOTER_ANDROID_OPENROUTER_API_KEY": "build-test-key", "HIANOTER_ANDROID": "1"}):
            self.assertTrue(settings.sponsored_available)
            with patch("app.services.android_native.ads_working", return_value=True):
                for config, model in (
                    (settings.get_effective_transcription_config(), "openai/whisper-large-v3-turbo"),
                    (settings.get_effective_llm_config(), "~deepseek/deepseek-flash-latest"),
                ):
                    self.assertEqual(config["base_url"], "https://openrouter.ai/api/v1")
                    self.assertEqual(config["api_key"], "build-test-key")
                    self.assertEqual(config["model"], model)
            self.assertNotIn("build-test-key", settings.model_dump_json())
            self.assertEqual(settings.get_personal_llm_config()["api_key"], "personal-key")
            with patch.dict("os.environ", {"HIANOTER_ANDROID": ""}):
                self.assertFalse(settings.sponsored_available)

    def test_android_sponsored_mode_blocks_transcription_and_llm_when_ads_are_not_working(self):
        settings = Settings(_env_file=None, usage_mode="sponsored", openai_api_key="personal-key", llm_provider="openai")
        with patch.dict("os.environ", {"HIANOTER_ANDROID_OPENROUTER_API_KEY": "build-test-key", "HIANOTER_ANDROID": "1"}):
            with patch("app.services.android_native.ads_working", return_value=False), patch(
                "app.services.android_native.ads_status_reason", return_value="failed"
            ):
                with self.assertRaisesRegex(ValueError, "anúncios não estão funcionando"):
                    settings.get_effective_transcription_config()
                with self.assertRaisesRegex(ValueError, "anúncios não estão funcionando"):
                    settings.get_effective_llm_config()
            with patch("app.services.android_native.ads_working", return_value=False), patch(
                "app.services.android_native.ads_status_reason", return_value="consent_required"
            ):
                with self.assertRaisesRegex(ValueError, "Autorize os anúncios"):
                    settings.get_effective_llm_config()
            with patch("app.services.android_native.ads_working", return_value=False), patch(
                "app.services.android_native.ads_status_reason", return_value="loading"
            ):
                with self.assertRaisesRegex(ValueError, "Aguarde os anúncios carregarem"):
                    settings.get_effective_transcription_config()
            own_mode = settings.model_copy(update={"usage_mode": "own"})
            self.assertEqual(own_mode.get_effective_llm_config()["api_key"], "personal-key")

    def test_automatic_language_overrides_an_environment_default(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict("os.environ", {
            "DATA_DIR": directory, "WHISPER_LANGUAGE": "en",
        }):
            self.assertEqual(preview_settings({"whisper_language": ""}).whisper_language, "")

    def test_gateway_uses_fixed_models_and_enforces_its_quota(self):
        requests = []
        async_client = httpx.AsyncClient

        async def handle_openrouter(request):
            requests.append((request, await request.aread()))
            return httpx.Response(200, json={"text": "Teste", "segments": [{"start": 0, "end": 2}]})

        def mock_client(**kwargs):
            return async_client(transport=httpx.MockTransport(handle_openrouter), **kwargs)

        with tempfile.TemporaryDirectory() as directory:
            with patch.dict("os.environ", {
                "SPONSORED_OPENROUTER_API_KEY": "unit-test-secret",
                "SPONSORED_DAILY_REQUESTS": "2",
                "SPONSORED_DAILY_REQUESTS_PER_IP": "2",
                "SPONSORED_QUOTA_DB": str(Path(directory) / "quota.sqlite3"),
            }), patch("sponsored_gateway.httpx.AsyncClient", side_effect=mock_client):
                with TestClient(app) as client:
                    audio = client.post("/v1/audio/transcriptions", files={"file": ("clip.wav", b"audio")}, data={
                        "model": "arbitrary", "language": "pt", "response_format": "verbose_json",
                    })
                    self.assertEqual(audio.status_code, 200)
                    self.assertEqual(audio.json()["segments"][0]["end"], 2)
                    self.assertNotIn("unit-test-secret", audio.text)
                    request, body = requests[0]
                    self.assertEqual(str(request.url), "https://openrouter.ai/api/v1/audio/transcriptions")
                    self.assertEqual(request.headers["Authorization"], "Bearer unit-test-secret")
                    for field, value in {"model": SPONSORED_AUDIO_MODEL, "language": "pt", "response_format": "verbose_json"}.items():
                        self.assertIn(f'name="{field}"\r\n\r\n{value}\r\n'.encode(), body)
                    chat_body = {"model": "arbitrary", "messages": [{"role": "user", "content": "Teste"}], "stream": True}
                    chat = client.post("/v1/chat/completions", json=chat_body)
                    self.assertEqual(chat.status_code, 200)
                    request, body = requests[1]
                    self.assertEqual(str(request.url), "https://openrouter.ai/api/v1/chat/completions")
                    self.assertEqual(json.loads(body)["model"], SPONSORED_TEXT_MODEL)
                    self.assertFalse(json.loads(body)["stream"])
                    self.assertEqual(client.post("/v1/chat/completions", json=chat_body).status_code, 429)
                    self.assertEqual(len(requests), 2)
