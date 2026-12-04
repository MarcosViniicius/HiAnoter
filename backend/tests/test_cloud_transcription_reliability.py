"""Real HTTPX response/body handling with local transports; no external API calls."""
import asyncio
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

DATA = Path(tempfile.mkdtemp(prefix="hianoter_cloud_reliability_"))
os.environ["DATA_DIR"] = str(DATA)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx
from app.config import Settings
from app.services import ffmpeg, transcription

HTTP_CLIENT = httpx.AsyncClient


class InterruptedBody(httpx.AsyncByteStream):
    async def __aiter__(self):
        yield b'{"text":"incomplete'
        raise httpx.RemoteProtocolError("peer closed connection without sending complete message body (incomplete chunked read)")


class CloudReliabilityTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(dir=DATA)
        self.addCleanup(self.directory.cleanup)
        self.source = Path(self.directory.name) / "recording.wav"
        self.source.write_bytes(b"original audio")
        self.settings = Settings(_env_file=None, data_dir=str(DATA), openrouter_api_key="test-openrouter-credential", groq_api_key="test-groq-credential")

    async def transcribe(self, handler, *, duration=12, provider="openrouter", progress=None, retry_base=0, jobs=1):
        async def compress(_source, target, **kwargs):
            target.write_bytes(b"complete compressed audio")
            return target

        def client(**kwargs):
            return HTTP_CLIENT(transport=httpx.MockTransport(handler), verify=False, trust_env=False, **kwargs)

        with patch.object(transcription, "get_settings", return_value=self.settings), patch.object(transcription, "CLOUD_RETRY_BASE_SECONDS", retry_base), patch.object(httpx, "AsyncClient", client), patch("app.services.ffmpeg.compress_for_api", side_effect=compress), patch("app.services.ffmpeg.get_audio_duration", new=AsyncMock(return_value=duration)):
            async def run():
                return await transcription.transcribe_cloud(
                    str(self.source), provider=provider, language="pt-BR", on_progress=progress,
                )

            if jobs == 1:
                return await run()
            return await asyncio.gather(*(run() for _ in range(jobs)))

    async def test_incomplete_body_retries_the_complete_audio_without_partial_text(self):
        bodies = []

        async def handler(request):
            bodies.append(await request.aread())
            if len(bodies) == 1:
                return httpx.Response(200, stream=InterruptedBody())
            return httpx.Response(200, json={"text": "Transcrição completa", "duration": 12})

        result = await self.transcribe(handler)
        self.assertEqual(result[0], "Transcrição completa")
        self.assertEqual(len(bodies), 2)
        self.assertTrue(all(body.count(b"complete compressed audio") == 1 for body in bodies))
        self.assertEqual(self.source.read_bytes(), b"original audio")

    async def test_sponsored_transcription_keeps_language_progress_and_segments(self):
        self.settings.sponsored_api_url = "https://sponsored.example/v1"
        progress = []

        async def handler(request):
            self.assertEqual(str(request.url), "https://sponsored.example/v1/audio/transcriptions")
            self.assertNotIn("authorization", request.headers)
            body = await request.aread()
            self.assertIn(b'name="language"\r\n\r\npt\r\n', body)
            return httpx.Response(200, json={
                "text": "Gravação de teste", "duration": 12,
                "segments": [{"start": 1.5, "end": 5, "text": "Gravação de teste"}],
            })

        _, segments, _ = await self.transcribe(handler, provider="hianoter", progress=progress.append)
        self.assertEqual((segments[0]["start"], segments[0]["end"]), (1.5, 5))
        self.assertEqual(progress[-1], 100)
        self.assertEqual(self.source.read_bytes(), b"original audio")

    async def test_persistent_disconnect_has_a_readable_error_and_preserves_the_source(self):
        attempts = 0

        async def handler(request):
            nonlocal attempts
            attempts += 1
            return httpx.Response(200, stream=InterruptedBody())

        progress = []
        with self.assertRaisesRegex(RuntimeError, "conexão.*interrompida.*3 tentativas"):
            await self.transcribe(handler, progress=progress.append)
        self.assertEqual(attempts, 3)
        self.assertEqual(self.source.read_bytes(), b"original audio")
        self.assertEqual(list(self.source.parent.glob("*_api_compressed.*")), [])
        self.assertNotIn(100, progress)

    async def test_transient_http_statuses_retry_without_empty_uploads(self):
        for status in (408, 429, 500, 502, 503, 504, 524):
            bodies = []

            async def handler(request):
                bodies.append(await request.aread())
                if len(bodies) == 1:
                    return httpx.Response(status, headers={"Retry-After": "0"}, json={"error": "temporary"})
                return httpx.Response(200, json={"text": "Recuperado"})

            with self.subTest(status=status):
                result = await self.transcribe(handler, provider="groq")
                self.assertEqual(result[0], "Recuperado")
                self.assertEqual(len(bodies), 2)
                self.assertTrue(all(b"complete compressed audio" in body for body in bodies))

    async def test_permanent_errors_do_not_retry_or_change_format_and_secrets_are_redacted(self):
        for status in (400, 401, 402, 403, 404, 413, 422):
            attempts = 0

            async def handler(request):
                nonlocal attempts
                attempts += 1
                return httpx.Response(status, json={"error": {"message": "model unavailable " + self.settings.openrouter_api_key}})

            with self.subTest(status=status), self.assertRaises(RuntimeError) as failure:
                await self.transcribe(handler)
            self.assertEqual(attempts, 1)
            self.assertNotIn(self.settings.openrouter_api_key, str(failure.exception))

    async def test_long_retry_after_stops_instead_of_ignoring_the_provider_wait(self):
        attempts = 0

        async def handler(request):
            nonlocal attempts
            attempts += 1
            return httpx.Response(429, headers={"Retry-After": "300"}, json={"error": "rate limited"})

        with self.assertRaisesRegex(RuntimeError, "limitando as requisições"):
            await self.transcribe(handler)
        self.assertEqual(attempts, 1)

    async def test_malformed_json_is_retried_and_invalid_success_is_not_saved_as_empty_text(self):
        attempts = 0

        async def handler(request):
            nonlocal attempts
            attempts += 1
            return httpx.Response(200, content=b'{"text":') if attempts == 1 else httpx.Response(200, json={"text": "Resposta completa"})

        self.assertEqual((await self.transcribe(handler))[0], "Resposta completa")
        self.assertEqual(attempts, 2)

        async def invalid(request):
            return httpx.Response(200, json={"text": {"wrong": "type"}})

        with self.assertRaisesRegex(RuntimeError, "resposta incompleta ou inválida"):
            await self.transcribe(invalid)

    async def test_openrouter_splits_long_audio_and_retries_only_the_failed_piece(self):
        extracted, sent = [], []

        async def extract(source, target, start_sec, duration_sec, **kwargs):
            extracted.append((start_sec, duration_sec))
            target.write_bytes(f"__chunk_{int(start_sec)}__".encode())
            return target

        async def handler(request):
            body = await request.aread()
            start = next(value for value in (0, 120, 240) if f"__chunk_{value}__".encode() in body)
            sent.append(start)
            if start == 120 and sent.count(120) == 1:
                return httpx.Response(200, stream=InterruptedBody())
            text = {0: "Primeiro", 120: "Segundo", 240: "Terceiro"}[start]
            duration = 61 if start == 240 else 120
            return httpx.Response(200, json={"text": text, "duration": duration, "segments": [{"start": 0, "end": duration, "text": text}]})

        progress = []
        with patch("app.services.ffmpeg.extract_audio_chunk", side_effect=extract):
            text, segments, duration = await self.transcribe(handler, duration=301, progress=progress.append)
        self.assertEqual(extracted, [(0, 120), (120, 120), (240, 61)])
        self.assertEqual(sent, [0, 120, 120, 240])
        self.assertEqual(text, "Primeiro Segundo Terceiro")
        self.assertEqual([segment["start"] for segment in segments], [0, 120, 240])
        self.assertEqual(segments[-1]["end"], 301)
        self.assertEqual(duration, 301)
        self.assertEqual(progress[-1], 100)
        self.assertEqual(progress, sorted(progress))
        self.assertEqual(list(self.source.parent.glob("*_chunk_*.mp3")), [])

    async def test_openrouter_splits_a_persistently_interrupted_request_without_losing_offsets(self):
        sent = []

        async def extract(source, target, start_sec, duration_sec, **kwargs):
            self.assertEqual(source, self.source)
            self.assertLessEqual(duration_sec, 30)
            target = target.with_suffix(".wav")
            target.write_bytes(f"window:{int(start_sec)}".encode())
            return target

        async def handler(request):
            body = await request.aread()
            if b"complete compressed audio" in body:
                sent.append("full")
                return httpx.Response(200, stream=InterruptedBody())
            self.assertIn(b"Content-Type: audio/wav", body)
            start = 30 if b"window:30" in body else 0
            sent.append(start)
            return httpx.Response(200, json={"text": f"Trecho {start}"})

        with patch("app.services.ffmpeg.extract_audio_chunk", side_effect=extract):
            text, segments, duration = await self.transcribe(handler, duration=60)
        self.assertEqual(sent, ["full", "full", "full", 0, 30])
        self.assertEqual(text, "Trecho 0 Trecho 30")
        self.assertEqual(duration, 60)
        self.assertEqual([(segment["start"], segment["end"]) for segment in segments], [(0, 30), (30, 60)])
        self.assertEqual(list(self.source.parent.iterdir()), [self.source])

    async def test_connection_failure_does_not_split_the_audio(self):
        async def handler(request):
            raise httpx.ConnectTimeout("offline")

        with patch("app.services.ffmpeg.extract_audio_chunk", new=AsyncMock()) as extract:
            with self.assertRaisesRegex(RuntimeError, "3 tentativas"):
                await self.transcribe(handler, duration=60)
            extract.assert_not_awaited()

    async def test_unknown_duration_sends_all_audio_and_uses_reported_usage_duration(self):
        async def handler(request):
            self.assertIn(b"complete compressed audio", await request.aread())
            return httpx.Response(200, json={"text": "Áudio inteiro", "usage": {"seconds": 27}})

        with patch("app.services.ffmpeg.extract_audio_chunk", new=AsyncMock(side_effect=AssertionError("must not truncate unknown audio to one second"))):
            text, segments, duration = await self.transcribe(handler, duration=0)
        self.assertEqual((text, duration, segments[0]["end"]), ("Áudio inteiro", 27, 27))
        self.assertEqual(list(self.source.parent.glob("*_api_compressed.*")), [])

    async def test_malformed_timestamps_do_not_discard_transcript(self):
        async def handler(request):
            return httpx.Response(200, json={
                "text": "Transcrição válida",
                "duration": 99,
                "segments": [None, {"text": "erro", "start": "nan", "end": 2},
                             {"text": "erro", "start": 6, "end": 2},
                             {"text": "Transcrição", "start": 1, "end": 2}],
            })

        text, segments, duration = await self.transcribe(handler)
        self.assertEqual((text, duration), ("Transcrição válida", 12))
        self.assertEqual(segments, [{"start": 0.0, "end": 12, "text": text}])

    async def test_concurrent_transcriptions_do_not_share_temporary_files(self):
        arrived = 0
        both = asyncio.Event()

        async def handler(request):
            nonlocal arrived
            arrived += 1
            if arrived == 2:
                files = list(self.source.parent.glob("cloud-transcription-*/complete.mp3"))
                self.assertEqual(len(files), 2)
                both.set()
            await asyncio.wait_for(both.wait(), 2)
            return httpx.Response(200, json={"text": "OK"})

        results = await self.transcribe(handler, jobs=2)
        self.assertEqual([result[0] for result in results], ["OK", "OK"])
        self.assertEqual(list(self.source.parent.iterdir()), [self.source])

    async def test_cancellation_during_backoff_is_not_retried_and_releases_temporary_audio(self):
        started = asyncio.Event()
        attempts = 0

        async def handler(request):
            nonlocal attempts
            attempts += 1
            started.set()
            return httpx.Response(200, stream=InterruptedBody())

        task = asyncio.create_task(self.transcribe(handler, retry_base=20))
        await asyncio.wait_for(started.wait(), 2)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual(attempts, 1)
        self.assertTrue(self.source.exists())
        self.assertEqual(list(self.source.parent.iterdir()), [self.source])

    async def test_timed_out_subprocess_is_reaped(self):
        process = await asyncio.create_subprocess_exec(
            sys.executable, "-c", "import time; time.sleep(30)",
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
        try:
            with self.assertRaises(TimeoutError):
                await asyncio.wait_for(ffmpeg._communicate(process, 0.05), 3)
            self.assertIsNotNone(process.returncode)
        finally:
            if process.returncode is None:
                process.kill()
                await process.communicate()


if __name__ == "__main__":
    unittest.main(verbosity=2)
