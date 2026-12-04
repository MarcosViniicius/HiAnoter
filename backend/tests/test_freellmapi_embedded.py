"""Testes do roteador FreeLLMAPI embutido (Desktop/Android, zero chave, failover e endpoints /v1)."""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

DATA = Path(tempfile.mkdtemp(prefix="hianoter_freellmapi_tests_"))
os.environ["DATA_DIR"] = str(DATA)
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{DATA / 'test.db'}"
os.environ["AUTH_TOKEN"] = ""
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx
from app.config import Settings
from app.database import engine, init_db
from app.main import app
from app.services import diagnostics, freellmapi_router, model_list, summarize
from app.services.freellmapi_router import EmbeddedFreeLLMRouter, KeylessRoute


def _sample_routes() -> tuple[KeylessRoute, ...]:
    return (
        KeylessRoute(
            id="ovh/llama-70b",
            provider="ovh",
            provider_label="OVH AI Endpoints",
            base_url="https://ovh.test/v1",
            model="Meta-Llama-3_3-70B-Instruct",
            display_name="OVH Llama",
            smart_rank=10,
            fast_rank=30,
            balanced_rank=15,
            default_cooldown_s=60.0,
        ),
        KeylessRoute(
            id="llm7/default",
            provider="llm7",
            provider_label="LLM7.io",
            base_url="https://llm7.test/v1",
            model="default",
            display_name="LLM7 Default",
            smart_rank=30,
            fast_rank=10,
            balanced_rank=10,
            default_cooldown_s=15.0,
        ),
        KeylessRoute(
            id="kilo/kilo-auto/free",
            provider="kilo",
            provider_label="Kilo Gateway",
            base_url="https://kilo.test/v1",
            model="kilo-auto/free",
            display_name="Kilo Free",
            smart_rank=15,
            fast_rank=25,
            balanced_rank=20,
            min_max_tokens=1024,
            is_reasoning=True,
        ),
    )


class EmbeddedFreeLLMTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await init_db()
        freellmapi_router.router_service.deactivate()
        freellmapi_router.router_service.reset_health()

    async def asyncTearDown(self):
        await engine.dispose()

    async def test_failover_on_429_and_empty_reasoning_content_sets_cooldown(self):
        router = EmbeddedFreeLLMRouter(_sample_routes())
        router.activate()
        calls: list[tuple[str, dict]] = []

        class MockClient:
            def __init__(self, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return None

            async def post(self, url, headers=None, json=None):
                calls.append((url, json))
                if "llm7.test" in url:
                    return httpx.Response(
                        429,
                        headers={"Retry-After": "45"},
                        json={"error": {"message": "Rate limited"}},
                        request=httpx.Request("POST", url),
                    )
                if "ovh.test" in url:
                    # Simula resposta vazia de modelo com raciocínio
                    return httpx.Response(
                        200,
                        json={"choices": [{"message": {"role": "assistant", "content": "<think>pensando</think>"}}]},
                        request=httpx.Request("POST", url),
                    )
                return httpx.Response(
                    200,
                    json={
                        "model": "nvidia/nemotron-free",
                        "choices": [{"message": {"role": "assistant", "content": "Resumo pronto sem chave."}}],
                        "usage": {"prompt_tokens": 12, "completion_tokens": 8, "total_tokens": 20},
                    },
                    request=httpx.Request("POST", url),
                )

        with patch.object(freellmapi_router.httpx, "AsyncClient", MockClient):
            result = await router.chat_completion(
                [{"role": "user", "content": "Resuma"}],
                model="auto",
                max_tokens=64,
            )

        self.assertEqual(result["choices"][0]["message"]["content"], "Resumo pronto sem chave.")
        self.assertEqual(result["freellmapi"]["route_id"], "kilo/kilo-auto/free")
        self.assertEqual(result["freellmapi"]["attempts"], 3)
        # Kilo exige piso de min_max_tokens=1024
        self.assertEqual(calls[2][1]["max_tokens"], 1024)

        status = router.get_status()
        by_id = {item["id"]: item for item in status["routes"]}
        self.assertFalse(by_id["llm7/default"]["healthy"])
        self.assertGreater(by_id["llm7/default"]["cooldown_seconds"], 0)
        self.assertTrue(by_id["kilo/kilo-auto/free"]["healthy"])

        # Na segunda chamada, a rota saudável (kilo) deve ser tentada primeiro!
        calls.clear()
        with patch.object(freellmapi_router.httpx, "AsyncClient", MockClient):
            second = await router.chat_completion([{"role": "user", "content": "Oi"}], model="auto")
        self.assertEqual(second["freellmapi"]["attempts"], 1)
        self.assertEqual(calls[0][0], "https://kilo.test/v1/chat/completions")

    async def test_fusion_picks_richest_response_across_distinct_providers(self):
        router = EmbeddedFreeLLMRouter(_sample_routes())

        class MockClient:
            def __init__(self, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return None

            async def post(self, url, headers=None, json=None):
                content = "Resposta curta." if "llm7.test" in url else "Resposta detalhada e completa com síntese."
                return httpx.Response(
                    200,
                    json={"choices": [{"message": {"role": "assistant", "content": content}}]},
                    request=httpx.Request("POST", url),
                )

        with patch.object(freellmapi_router.httpx, "AsyncClient", MockClient):
            result = await router.chat_completion([{"role": "user", "content": "Explique"}], model="fusion")

        self.assertEqual(result["choices"][0]["message"]["content"], "Resposta detalhada e completa com síntese.")
        self.assertEqual(result["freellmapi"]["strategy"], "fusion")
        self.assertEqual(result["freellmapi"]["candidates_succeeded"], 2)

    async def test_local_server_stays_inactive_until_user_selects_freellmapi(self):
        inactive_settings = Settings(
            _env_file=None,
            data_dir=str(DATA),
            usage_mode="own",
            default_llm_provider="openrouter",
            llm_provider="openrouter",
            freellmapi_mode="embedded",
        )
        external_settings = Settings(
            _env_file=None,
            data_dir=str(DATA),
            usage_mode="own",
            default_llm_provider="freellmapi",
            freellmapi_mode="external",
        )
        active_settings = Settings(
            _env_file=None,
            data_dir=str(DATA),
            usage_mode="own",
            default_llm_provider="freellmapi",
            freellmapi_mode="embedded",
        )

        # Inativo quando outro provedor está selecionado
        with patch("app.routes.freellmapi.get_settings", return_value=inactive_settings):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                st = await client.get("/api/freellmapi/status")
                self.assertEqual(st.status_code, 200)
                self.assertFalse(st.json()["active"])
                self.assertEqual(st.json()["routes"], [])

                mods = await client.get("/api/freellmapi/v1/models")
                self.assertEqual(mods.status_code, 503)

                comp = await client.post(
                    "/api/freellmapi/v1/chat/completions",
                    json={"model": "auto", "messages": [{"role": "user", "content": "Oi"}]},
                )
                self.assertEqual(comp.status_code, 503)

        # Continua inativo quando o modo é externo
        self.assertFalse(freellmapi_router.router_service.sync_with_settings(external_settings))
        self.assertFalse(freellmapi_router.router_service.is_active)

        # Ativa imediatamente quando o usuário seleciona FreeLLMAPI embutido
        self.assertTrue(freellmapi_router.router_service.sync_with_settings(active_settings))
        self.assertTrue(freellmapi_router.router_service.is_active)

        # Desativa imediatamente ao trocar para outro provedor
        self.assertFalse(freellmapi_router.router_service.sync_with_settings(inactive_settings))
        self.assertFalse(freellmapi_router.router_service.is_active)

    async def test_local_http_endpoints_and_zero_key_diagnostics_and_summarize(self):
        s = Settings(
            _env_file=None,
            data_dir=str(DATA),
            usage_mode="own",
            default_llm_provider="freellmapi",
            freellmapi_mode="embedded",
            freellmapi_api_key="",
            freellmapi_model="auto:fast",
        )

        class MockClient:
            def __init__(self, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return None

            async def post(self, url, headers=None, json=None):
                return httpx.Response(
                    200,
                    json={
                        "model": "mistral-Nemo-Instruct-2407",
                        "choices": [{"message": {"role": "assistant", "content": "OK local"}}],
                        "usage": {"total_tokens": 18},
                    },
                    request=httpx.Request("POST", url),
                )

        RealAsyncClient = httpx.AsyncClient
        with (
            patch.object(freellmapi_router.httpx, "AsyncClient", MockClient),
            patch("app.routes.freellmapi.get_settings", return_value=s),
            patch.object(summarize, "get_settings", return_value=s),
            patch.object(model_list, "get_settings", return_value=s),
        ):
            # 1. Endpoints HTTP locais /api/freellmapi/*
            ordered_auto = freellmapi_router.router_service._ordered_routes("auto")
            self.assertGreaterEqual(len(ordered_auto), 4)
            self.assertNotEqual(ordered_auto[0].provider, "aihorde")
            async with RealAsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                st = await client.get("/api/freellmapi/status")
                self.assertEqual(st.status_code, 200)
                self.assertTrue(st.json()["active"])
                self.assertGreaterEqual(st.json()["total_routes"], 4)

                mods = await client.get("/api/freellmapi/v1/models?execution_status=ready")
                self.assertEqual(mods.status_code, 200)
                ids = {item["id"] for item in mods.json()["data"]}
                self.assertIn("auto", ids)
                self.assertIn("llm7/default", ids)

                comp = await client.post(
                    "/api/freellmapi/v1/chat/completions",
                    json={"model": "auto:fast", "messages": [{"role": "user", "content": "Oi"}]},
                )
                self.assertEqual(comp.status_code, 200, comp.text)
                self.assertEqual(comp.json()["choices"][0]["message"]["content"], "OK local")

            # 2. Catalogo via model_list sem chave
            catalog = await model_list.fetch_models("freellmapi", purpose="text", force=True)
            self.assertEqual(catalog["source"], "live")
            self.assertIsNone(catalog["error"])
            self.assertTrue(any(m["id"] == "auto" for m in catalog["models"]))

            # 3. Diagnostics sem chave
            ok, detail = await diagnostics._check_llm(s)
            self.assertTrue(ok, detail)
            self.assertIn("Roteador FreeLLMAPI local ativo", detail)

            # 4. Summarize & chat sem chave (custo $0)
            content, usage = await summarize._call_llm("sys", "user", llm_provider="freellmapi")
            self.assertEqual(content, "OK local")
            self.assertEqual(usage["total_tokens"], 18)

            chat = await summarize.chat_with_recording_context(
                messages=[{"role": "user", "content": "Resumo?"}],
                title="Teste",
                summary_markdown="Conteúdo",
                raw_transcript=None,
                llm_provider="freellmapi",
            )
            self.assertEqual(chat["reply"], "OK local")
            self.assertEqual(chat["llm_cost_usd"], 0.0)


if __name__ == "__main__":
    unittest.main()
