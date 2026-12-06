"""Transcrição unificada: escolhe o motor e expõe ``(text, segments, duration)``.

* ``faster-whisper`` (CTranslate2) — NVIDIA/CUDA ou CPU/int8.
* ``whisper-cpp``   (whisper.cpp/GGML via pywhispercpp) — GPU não-NVIDIA
  (Metal/Vulkan conforme build) ou CPU.

Ambos entregam progresso real (0..100) alimentado por segmento decodificado.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Callable

from .. import device as device_mod
from ..config import get_settings, is_real_secret

logger = logging.getLogger("hinoter.transcribe")

ProgressCallback = Callable[[int], None]

CLOUD_MAX_ATTEMPTS = 3
CLOUD_RETRY_BASE_SECONDS = 1.0
CLOUD_MAX_RETRY_WAIT_SECONDS = 30.0


def _cloud_retry_delay(attempt: int, retry_after: str | None = None) -> float:
    """Honor Retry-After; the caller stops automatic retries when the wait is too long."""
    import math
    if retry_after:
        try:
            seconds = float(retry_after)
        except ValueError:
            try:
                from datetime import datetime, timezone
                from email.utils import parsedate_to_datetime
                instant = parsedate_to_datetime(retry_after)
                if instant.tzinfo is None:
                    instant = instant.replace(tzinfo=timezone.utc)
                seconds = (instant - datetime.now(timezone.utc)).total_seconds()
            except (ValueError, TypeError, OverflowError):
                seconds = float("nan")
        if math.isfinite(seconds):
            return max(0.0, seconds)
    return min(CLOUD_MAX_RETRY_WAIT_SECONDS, CLOUD_RETRY_BASE_SECONDS * 2 ** attempt)

# Presets de velocidade: reparametrizam beam/temperature/threads de uma vez.
MODE_PRESETS: dict[str, dict] = {
    "fast": {"beam": 1, "fallback": False, "threads": 0},
    "balanced": {"beam": 2, "fallback": False, "threads": 0},
    "quality": {"beam": 5, "fallback": True, "threads": 0},
}


def _speed_params() -> dict:
    """Retorna {beam, fallback, threads} conforme modo (preset ou custom)."""
    s = get_settings()
    mode = (s.whisper_mode or "fast").strip().lower()
    preset = MODE_PRESETS.get(mode)
    if preset:
        return dict(preset)
    return {
        "beam": max(1, int(s.whisper_beam_size)),
        "fallback": bool(s.whisper_temperature_fallback),
        "threads": int(s.whisper_cpu_threads or 0),
    }


def _resolve_threads() -> int:
    """Threads para whisper.cpp/CPU: presets/custom decide."""
    s = get_settings()
    mode = (s.whisper_mode or "fast").strip().lower()
    if mode in MODE_PRESETS:
        threads = MODE_PRESETS[mode]["threads"]
    else:
        threads = int(s.whisper_cpu_threads or 0)
    if threads and threads > 0:
        return threads
    import os as _os

    from .. import platform

    cores = _os.cpu_count() or 4
    threads = max(4, min(cores, 16))
    return platform.clamp_whisper_threads(threads)

_fw_lock: asyncio.Lock | None = None
_fw_model: Any | None = None
_fw_model_name: str | None = None

_wcpp_lock: asyncio.Lock | None = None
_wcpp_model: Any | None = None
_wcpp_model_name: str | None = None
_active_jobs = 0
_active_model_loads = 0


def _load_with_cache_guard(load, *args):
    global _active_model_loads
    _active_model_loads += 1
    try:
        return load(*args)
    finally:
        _active_model_loads -= 1


def model_cache_busy() -> bool:
    return bool(_active_jobs or _active_model_loads)


def _l1() -> asyncio.Lock:
    global _fw_lock
    if _fw_lock is None:
        _fw_lock = asyncio.Lock()
    return _fw_lock


def _l2() -> asyncio.Lock:
    global _wcpp_lock
    if _wcpp_lock is None:
        _wcpp_lock = asyncio.Lock()
    return _wcpp_lock


# ---------------------------------------------------------------- faster-whisper

def _load_fw(device: str, compute_type: str, model_name: str) -> Any:
    from faster_whisper import WhisperModel
    from .ggml_models import faster_whisper_model_name

    s = get_settings()
    resolved_name = faster_whisper_model_name(model_name)
    logger.info(
        "[whisper] faster-whisper: modelo '%s' (resolvido='%s', device=%s, compute_type=%s)",
        model_name, resolved_name, device, compute_type,
    )
    return WhisperModel(
        resolved_name,
        device=device,
        compute_type=compute_type,
        download_root=str(s.data_path / "models"),
        cpu_threads=_speed_params()["threads"] or 4,
    )


async def _fw_ensure(model_name: str) -> Any:
    global _fw_model, _fw_model_name
    if _fw_model is not None and _fw_model_name == model_name:
        return _fw_model
    target = device_mod.get_current()
    async with _l1():
        if _fw_model is not None and _fw_model_name == model_name:
            return _fw_model
        try:
            model = await asyncio.to_thread(_load_with_cache_guard, _load_fw, target.device, target.compute_type, model_name)
        except Exception as exc:  # noqa: BLE001
            if target.device in ("cuda", "vulkan"):
                logger.error(
                    "[whisper] falha ao carregar faster-whisper em %s (%s). Fallback silencioso para CPU/int8.",
                    target.device, exc,
                )
                cur = device_mod.get_current()
                cur.engine = "faster-whisper"
                cur.device = "cpu"
                cur.compute_type = "int8"
                cur.backend = "cpu"
                cur.notes = f"Falha no carregamento {target.device} ({type(exc).__name__}); fallback p/ CPU/int8"
                device_mod.set_current(cur)
                try:
                    model = await asyncio.to_thread(_load_with_cache_guard, _load_fw, "cpu", "int8", model_name)
                except Exception as exc2:  # noqa: BLE001
                    raise RuntimeError(
                        f"Falha ao carregar o modelo Whisper ({get_settings().whisper_model}): {exc2}."
                    ) from exc2
                _fw_model = model
                _fw_model_name = model_name
                return model
            raise RuntimeError(
                f"Falha ao carregar o modelo Whisper ({get_settings().whisper_model}): {exc}."
            ) from exc
        _fw_model = model
        _fw_model_name = model_name
        return model


# ---------------------------------------------------------------- whisper.cpp

def _load_wcpp(model_name: str) -> Any:
    from pywhispercpp.model import Model
    from .ggml_models import download_ggml_model_sync

    s = get_settings()
    models_dir = s.data_path / "models"
    ggml_path = download_ggml_model_sync(model_name, models_dir)
    logger.info(
        "[whisper] whisper.cpp: modelo '%s' -> %s (GGML, threads=%d)",
        model_name, ggml_path.name, _resolve_threads(),
    )
    return Model(str(ggml_path), models_dir=str(models_dir), n_threads=_resolve_threads())


async def _wcpp_ensure(model_name: str) -> Any:
    global _wcpp_model, _wcpp_model_name
    if _wcpp_model is not None and _wcpp_model_name == model_name:
        return _wcpp_model
    async with _l2():
        if _wcpp_model is not None and _wcpp_model_name == model_name:
            return _wcpp_model
        try:
            _wcpp_model = await asyncio.to_thread(_load_with_cache_guard, _load_wcpp, model_name)
            _wcpp_model_name = model_name
        except Exception as exc:  # noqa: BLE001
            raise RuntimeError(
                "Falha ao carregar whisper.cpp. Instale o binding: "
                f"pip install pywhispercpp. Detalhe: {exc}"
            ) from exc
        return _wcpp_model


def _wav_duration(path: str) -> float:
    import wave

    try:
        with wave.open(path, "rb") as w:
            return w.getnframes() / float(w.getframerate())
    except Exception:
        return 0.0


def _transcribe_wc(model: Any, path: str, on_progress: ProgressCallback | None, language: str | None = None,
                   should_stop: Callable[[], bool] | None = None, prompt: str = "") -> tuple[str, list[dict], float]:
    wav_dur = _wav_duration(path)

    def new_segment(seg: Any) -> None:
        try:
            t1 = int(getattr(seg, "t1", 0) or 0)
        except Exception:
            t1 = 0
        if on_progress is not None and wav_dur > 0:
            # whisper.cpp reporta t1 em centésimos de segundo → progresso real
            on_progress(max(0, min(100, int(t1 / (wav_dur * 100) * 100))))

    segments = model.transcribe(
        path,
        language=language or "auto",
        new_segment_callback=new_segment,
        abort_callback=should_stop,
        **({"initial_prompt": prompt} if prompt else {}),
    )
    if not segments:
        return "", [], wav_dur

    last_t1 = int(getattr(segments[-1], "t1", 0) or 0)
    scale = (wav_dur / last_t1) if last_t1 > 0 else 1.0
    collected: list[dict] = []
    parts: list[str] = []
    for raw in segments:
        text = (getattr(raw, "text", "") or "").strip()
        t0 = _seg_sec(getattr(raw, "t0", 0) or 0, scale)
        t1 = _seg_sec(getattr(raw, "t1", 0) or 0, scale)
        collected.append({"start": round(t0, 2), "end": round(t1, 2), "text": text})
        parts.append(text)

    return (
        "\n".join(p for p in parts if p),
        collected,
        wav_dur if wav_dur else (collected[-1]["end"] if collected else 0.0),
    )


def _seg_sec(ticks: float, scale: float) -> float:
    return ticks * scale


import gc as _gc
import time as _time

_last_activity_time: float = 0.0
_unload_task: asyncio.Task | None = None
IDLE_UNLOAD_SECONDS = 180  # 3 minutos de inatividade para descarregar o modelo da RAM


def _touch_activity() -> None:
    global _last_activity_time
    _last_activity_time = _time.time()


def unload_models() -> None:
    """Libera os modelos Whisper locais da memória RAM e executa coleta de lixo."""
    global _fw_model, _wcpp_model, _fw_model_name, _wcpp_model_name
    had_models = _fw_model is not None or _wcpp_model is not None
    _fw_model = None
    _wcpp_model = None
    _fw_model_name = None
    _wcpp_model_name = None
    if had_models:
        _gc.collect()
        logger.info("[whisper] modelos descarregados da RAM (memória liberada com sucesso)")


async def _idle_unload_watcher() -> None:
    """Monitor em background que descarrega modelos locais ociosos após IDLE_UNLOAD_SECONDS."""
    while True:
        await asyncio.sleep(30)
        if _last_activity_time > 0 and (_fw_model is not None or _wcpp_model is not None):
            elapsed = _time.time() - _last_activity_time
            if elapsed >= IDLE_UNLOAD_SECONDS and _active_jobs == 0:
                unload_models()


def start_idle_watcher(loop: asyncio.AbstractEventLoop | None = None) -> None:
    global _unload_task
    if _unload_task is None or _unload_task.done():
        try:
            _unload_task = asyncio.create_task(_idle_unload_watcher())
        except RuntimeError:
            pass


def reset_models() -> None:
    """Zera as caches de modelo (necessário após mudar whisper_* em runtime)."""
    unload_models()
    logger.info("[whisper] modelos resetados (próxima transcrição recarregará sob demanda)")


async def ensure_model(model_name: str | None = None) -> Any:
    _touch_activity()
    start_idle_watcher()
    cur = device_mod.get_current()
    model_name = model_name or str(get_settings().whisper_model)
    if cur.engine == "whisper-android":
        # App Android: o download do modelo GGML acontece dentro da própria
        # transcrição (reportando progresso real ao job).
        return
    if cur.engine == "whisper-cpp":
        return await _wcpp_ensure(model_name)
    else:
        return await _fw_ensure(model_name)


def loaded_model_keys() -> set[str]:
    """Chaves ``engine:modelo`` atualmente carregadas em memória (não expirar)."""
    keys: set[str] = set()
    from .ggml_models import canonical_ggml_stem, faster_whisper_model_name

    if _fw_model is not None:
        keys.add(f"faster-whisper:{_fw_model_name}")
        keys.add(f"faster-whisper:{faster_whisper_model_name(_fw_model_name)}")
    if _wcpp_model is not None:
        keys.add(f"whisper-cpp:{_wcpp_model_name}")
        keys.add(f"whisper-cpp:{canonical_ggml_stem(_wcpp_model_name)}")
    return keys


def normalize_language(language: str | None) -> str | None:
    value = get_settings().whisper_language if language is None else language
    value = (value or "").strip().lower().replace("_", "-")
    return None if value in ("", "auto") else value.split("-")[0]


def transcribe_sync(path: str, on_progress: ProgressCallback | None = None, **options: Any) -> tuple[str, list[dict], float]:
    global _active_jobs
    _active_jobs += 1
    try:
        return _transcribe_sync(path, on_progress, **options)
    finally:
        _active_jobs -= 1
        _touch_activity()


def _transcribe_sync(
    path: str, on_progress: ProgressCallback | None = None, *,
    language: str | None = None, model: Any = None,
    model_name: str | None = None, engine: str | None = None,
    should_stop: Callable[[], bool] | None = None,
    prompt: str = "",
) -> tuple[str, list[dict], float]:
    """Blocante — roda dentro de asyncio.to_thread (ver pipeline)."""
    _touch_activity()
    cur = device_mod.get_current()
    engine = engine or cur.engine
    language = normalize_language(language)
    model_name = model_name or str(get_settings().whisper_model)

    # Registra o uso do modelo para a política de expiração (mantém os usados)
    try:
        from .model_cache import mark_used

        mark_used(str(engine), model_name)
    except Exception:  # noqa: BLE001
        pass

    if engine == "whisper-android":
        from pathlib import Path as _Path

        from . import android_native

        s = get_settings()
        return android_native.transcribe_sync(
            _Path(path),
            model_name,
            s.data_path / "models",
            language,
            _resolve_threads(),
            on_progress,
            should_stop=should_stop,
            prompt=prompt,
        )

    if engine == "whisper-cpp":
        model = model if model is not None else _wcpp_model
        if model is None:
            raise RuntimeError("Modelo whisper.cpp não inicializado.")
        return _transcribe_wc(model, str(path), on_progress, language, should_stop, prompt)

    model = model if model is not None else _fw_model
    if model is None:
        raise RuntimeError("Modelo faster-whisper não inicializado.")

    speed = _speed_params()

    def run_with(vad: bool) -> Any:
        kwargs: dict[str, Any] = {
            "beam_size": speed["beam"],
            "language": language,
            "vad_filter": vad,
        }
        if not speed["fallback"]:
            kwargs["temperature"] = 0.0  # uma passada só = mais rápido
        if prompt:
            kwargs["initial_prompt"] = prompt
        return model.transcribe(str(path), **kwargs)

    try:
        segments_iter, meta = run_with(True)
    except Exception:  # noqa: BLE001
        logger.warning("[whisper] VAD indisponível; transcrevendo sem filtrar silêncio")
        segments_iter, meta = run_with(False)

    total = float(getattr(meta, "duration", 0) or 0.0)
    collected: list[dict] = []
    parts: list[str] = []
    for seg in segments_iter:
        if should_stop and should_stop():
            raise InterruptedError("Transcrição cancelada")
        collected.append({"start": round(seg.start, 2), "end": round(seg.end, 2), "text": seg.text.strip()})
        parts.append(seg.text.strip())
        if on_progress is not None and total > 0:
            on_progress(max(0, min(100, int(seg.end / total * 100))))
    return "\n".join(p for p in parts if p), collected, total


async def transcribe_cloud(
    path: str,
    model: str | None = None,
    language: str | None = None,
    on_progress: ProgressCallback | None = None,
    *,
    provider: str = "openrouter",
    prompt: str = "",
) -> tuple[str, list[dict], float]:
    """Transcrição em APIs de áudio compatíveis com OpenAI, com compressão e divisão em blocos."""
    import math
    import httpx
    from contextlib import AsyncExitStack
    from pathlib import Path
    from tempfile import TemporaryDirectory
    from .ffmpeg import compress_for_api, extract_audio_chunk, get_audio_duration

    s = get_settings()
    cfg = s.get_effective_transcription_config(provider, model)
    api_key, model_name, base_url = cfg["api_key"], cfg["model"], cfg["base_url"]
    if provider not in ("custom", "hianoter") and not is_real_secret(api_key):
        raise RuntimeError(f"Configure a chave de {provider} nas configurações de transcrição.")
    if not base_url or not model_name:
        raise RuntimeError("Configure a URL base e o modelo da API de áudio personalizada.")
    endpoint = f"{base_url}/audio/transcriptions"

    p = Path(path)
    if not p.exists():
        raise RuntimeError(f"Arquivo de áudio não encontrado: {path}")

    if on_progress:
        on_progress(10)

    # 1. Obtém duração total do áudio
    total_duration = await get_audio_duration(p)

    # OpenRouter's upstream can terminate requests after 60 seconds of processing.
    uses_openrouter = provider in ("openrouter", "hianoter")
    CHUNK_SEC = 120.0 if uses_openrouter else 600.0
    request_deadline = 90.0 if uses_openrouter else 180.0
    cloud_timeout = httpx.Timeout(request_deadline, connect=15.0, write=60.0, pool=15.0)
    fallback_seconds = 30.0

    class AudioResponseInterrupted(RuntimeError):
        """A smaller request may succeed when the provider cannot finish a long one."""

    def api_error(response: httpx.Response) -> str:
        detail = response.text.strip()
        try:
            payload = response.json()
            if isinstance(payload, dict):
                error = payload.get("error") or payload.get("detail")
                if isinstance(error, dict):
                    detail = str(error.get("message") or error.get("detail") or detail)
                elif error is not None:
                    detail = str(error)
        except ValueError:
            pass
        if api_key:
            detail = detail.replace(api_key, "[chave ocultada]")
        return detail[:600]

    def failure_message(response: httpx.Response) -> str:
        code = response.status_code
        if provider == "hianoter":
            if code == 429:
                return "O limite do modo patrocinado foi atingido. O áudio continua salvo; tente novamente mais tarde."
            return f"A API do HiAnoter não pôde transcrever o áudio (HTTP {code}). O áudio continua salvo; tente novamente mais tarde."
        common = {
            401: f"A chave da API de {provider} está inválida ou expirada. Confira as configurações.",
            402: f"O provedor {provider} recusou a transcrição por saldo ou cota. Confira os limites da conta.",
            403: f"O provedor {provider} não autorizou este modelo. Confira as permissões da chave.",
            404: f"Modelo ou endpoint de {provider} não encontrado. Atualize a lista de modelos nas configurações.",
            413: f"O provedor {provider} recusou o tamanho do trecho de áudio. Tente um trecho menor.",
            429: f"O provedor {provider} está limitando as requisições. Aguarde e clique em Tentar novamente; o áudio continua salvo.",
        }
        if code in common:
            return common[code]
        if code >= 500 or code == 408:
            return f"O provedor {provider} está temporariamente indisponível (HTTP {code}). O áudio continua salvo; tente novamente mais tarde."
        return f"O provedor {provider} recusou a transcrição (HTTP {code}): {api_error(response)}"

    async def _transcribe_single_file(
        client: httpx.AsyncClient, file_path: Path, offset_sec: float = 0.0, expected_duration: float = 0.0
    ) -> tuple[str, list[dict], float]:
        mime = {".m4a": "audio/mp4", ".mp4": "audio/mp4", ".wav": "audio/wav"}.get(
            file_path.suffix.lower(), "audio/mpeg"
        )
        data: dict[str, Any] = {
            "model": model_name,
            "response_format": "diarized_json" if provider == "openai" and "diarize" in model_name else "json" if provider == "openai" and "whisper" not in model_name else "verbose_json",
        }
        if data["response_format"] == "diarized_json":
            data["chunking_strategy"] = "auto"
        elif prompt:
            data["prompt"] = prompt
        effective_language = normalize_language(language)
        if effective_language:
            language_field = "languages[]" if provider == "openai" and model_name.startswith("gpt-transcribe") else "language"
            data[language_field] = effective_language

        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        if provider == "openrouter":
            headers.update({"HTTP-Referer": "https://github.com/hinoter/hinoter-lite", "X-Title": "HiAnoter"})

        result: dict | None = None
        transient_statuses = {408, 429, 500, 502, 503, 504, 520, 522, 524}
        if provider == "hianoter":
            transient_statuses.discard(429)
        for attempt in range(CLOUD_MAX_ATTEMPTS):
            try:
                # A retry must reopen the file; the previous multipart stream has been consumed.
                with open(file_path, "rb") as audio:
                    async with asyncio.timeout(request_deadline):
                        resp = await client.post(endpoint, headers=headers, files={"file": (file_path.name, audio, mime)}, data=data)
            except (TimeoutError, httpx.TimeoutException, httpx.NetworkError, httpx.RemoteProtocolError, httpx.DecodingError) as exc:
                logger.warning("[transcribe-cloud] %s %s, tentativa %d/%d, trecho %.1fs", provider, type(exc).__name__, attempt + 1, CLOUD_MAX_ATTEMPTS, offset_sec)
                if attempt + 1 == CLOUD_MAX_ATTEMPTS:
                    failure = AudioResponseInterrupted if isinstance(
                        exc, (TimeoutError, httpx.ReadTimeout, httpx.ReadError, httpx.RemoteProtocolError)
                    ) else RuntimeError
                    raise failure(f"A conexão com {provider} foi interrompida ou excedeu o tempo limite após {CLOUD_MAX_ATTEMPTS} tentativas. O áudio continua salvo. Clique em Tentar novamente; se persistir, confira a conexão e a disponibilidade do provedor.") from exc
                await asyncio.sleep(_cloud_retry_delay(attempt))
                continue

            if resp.status_code in (400, 422) and "prompt" in data and "prompt" in api_error(resp).lower() and attempt + 1 < CLOUD_MAX_ATTEMPTS:
                data.pop("prompt")
                continue
            if resp.status_code in (400, 422) and data.get("response_format") == "verbose_json" and any(term in api_error(resp).lower() for term in ("response_format", "verbose_json", "response format")) and attempt + 1 < CLOUD_MAX_ATTEMPTS:
                data["response_format"] = "json"
                logger.info("[transcribe-cloud] %s rejeitou verbose_json; tentando json", provider)
                continue
            if resp.status_code in transient_statuses:
                delay = _cloud_retry_delay(attempt, resp.headers.get("Retry-After"))
                if attempt + 1 == CLOUD_MAX_ATTEMPTS or delay > CLOUD_MAX_RETRY_WAIT_SECONDS:
                    if resp.status_code in (408, 504, 524) and delay <= CLOUD_MAX_RETRY_WAIT_SECONDS:
                        raise AudioResponseInterrupted(failure_message(resp))
                    raise RuntimeError(failure_message(resp))
                logger.warning("[transcribe-cloud] %s HTTP %d, tentativa %d/%d, repetindo em %.1fs", provider, resp.status_code, attempt + 1, CLOUD_MAX_ATTEMPTS, delay)
                await asyncio.sleep(delay)
                continue
            if resp.status_code != 200:
                if resp.status_code == 413:
                    raise AudioResponseInterrupted(failure_message(resp))
                raise RuntimeError(failure_message(resp))
            try:
                decoded = resp.json()
                if not isinstance(decoded, dict) or not isinstance(decoded.get("text"), str):
                    raise ValueError("Resposta sem campo text válido")
                result = decoded
                break
            except ValueError as exc:
                if attempt + 1 == CLOUD_MAX_ATTEMPTS:
                    raise RuntimeError(f"O provedor {provider} retornou uma resposta incompleta ou inválida após {CLOUD_MAX_ATTEMPTS} tentativas. O áudio continua salvo; tente novamente.") from exc
                logger.warning("[transcribe-cloud] %s retornou JSON inválido, tentativa %d/%d", provider, attempt + 1, CLOUD_MAX_ATTEMPTS)
                await asyncio.sleep(_cloud_retry_delay(attempt))

        if result is None:
            raise RuntimeError(f"Não foi possível obter uma transcrição válida de {provider}. O áudio continua salvo.")
        chunk_text = result.get("text", "").strip()
        usage = result.get("usage") if isinstance(result.get("usage"), dict) else {}
        chunk_dur = expected_duration
        if not chunk_dur:
            try:
                reported = float(result.get("duration") or usage.get("seconds") or 0)
                if math.isfinite(reported) and reported > 0:
                    chunk_dur = reported
            except (TypeError, ValueError, OverflowError):
                pass

        chunk_segments: list[dict] = []
        # verbose_json retorna "segments", mas o formato json simples não —
        # nesse caso sintetizamos um segmento único.
        raw_segs = result.get("segments", [])
        if isinstance(raw_segs, list):
            for seg in raw_segs:
                if not isinstance(seg, dict) or not isinstance(seg.get("text"), str):
                    continue
                text = seg["text"].strip()
                try:
                    start = float(seg["start"])
                    end = float(seg["end"])
                except (KeyError, TypeError, ValueError, OverflowError):
                    continue
                if not text or not math.isfinite(start) or not math.isfinite(end):
                    continue
                start = max(0.0, start)
                if chunk_dur:
                    end = min(end, chunk_dur)
                if end <= start:
                    continue
                chunk_segments.append({
                    "start": round(start + offset_sec, 2),
                    "end": round(end + offset_sec, 2),
                    "text": text,
                })
        if chunk_text and (not chunk_segments or len(chunk_segments) != len(raw_segs)):
            # Use the full text when timestamps are missing or would leave out part of the transcript.
            chunk_segments = [{
                "start": offset_sec,
                "end": offset_sec + chunk_dur,
                "text": chunk_text,
            }]
        return chunk_text, chunk_segments, chunk_dur

    async def transcribe_with_smaller_chunks(
        client: httpx.AsyncClient, compressed: Path, offset: float = 0.0, duration: float = 0.0,
    ) -> tuple[str, list[dict], float]:
        try:
            return await _transcribe_single_file(client, compressed, offset, duration)
        except AudioResponseInterrupted:
            if not uses_openrouter or duration <= fallback_seconds:
                raise

        count = math.ceil(duration / fallback_seconds)
        chunk_size = duration / count
        texts, segments = [], []
        logger.info("[transcribe-cloud] %s: dividindo trecho %.1fs em %d partes após falha", provider, offset, count)
        with TemporaryDirectory(prefix="cloud-retry-", dir=compressed.parent) as folder:
            for index in range(count):
                start = offset + index * chunk_size
                end = offset + (index + 1) * chunk_size
                chunk = await extract_audio_chunk(
                    p, Path(folder) / f"part-{index}.mp3", start_sec=start, duration_sec=end - start, bitrate="32k",
                )
                text, timestamps, _ = await _transcribe_single_file(client, chunk, start, end - start)
                if text:
                    texts.append(text)
                segments.extend(timestamps)
        return " ".join(texts), segments, duration

    all_texts: list[str] = []
    all_segments: list[dict] = []
    if not math.isfinite(total_duration):
        total_duration = 0.0
    async with AsyncExitStack() as stack:
        folder = Path(stack.enter_context(TemporaryDirectory(prefix="cloud-transcription-", dir=p.parent)))
        client = await stack.enter_async_context(httpx.AsyncClient(timeout=cloud_timeout))
        if total_duration <= CHUNK_SEC:
            compressed = await compress_for_api(p, folder / "complete.mp3", bitrate="32k")
            if total_duration <= 0:
                measured = await get_audio_duration(compressed)
                total_duration = measured if math.isfinite(measured) and measured > 0 else 0.0
            if total_duration <= CHUNK_SEC:
                if on_progress:
                    on_progress(40)
                result = await transcribe_with_smaller_chunks(client, compressed, duration=total_duration)
                if on_progress:
                    on_progress(100)
                return result
            compressed.unlink(missing_ok=True)

        num_chunks = math.ceil(total_duration / CHUNK_SEC)
        for i in range(num_chunks):
            start_sec = i * CHUNK_SEC
            duration_sec = min(CHUNK_SEC, total_duration - start_sec)
            if duration_sec <= 0:
                break

            chunk_file = folder / f"chunk-{i}.mp3"
            try:
                chunk_file = await extract_audio_chunk(
                    p, chunk_file, start_sec=start_sec, duration_sec=duration_sec, bitrate="32k"
                )
                c_text, c_segs, _ = await transcribe_with_smaller_chunks(client, chunk_file, start_sec, duration_sec)
                if c_text:
                    all_texts.append(c_text)
                all_segments.extend(c_segs)

                if on_progress:
                    pct = int(((i + 1) / num_chunks) * 85) + 10
                    on_progress(min(98, pct))
            finally:
                chunk_file.unlink(missing_ok=True)

    final_text = " ".join(all_texts).strip()
    if on_progress:
        on_progress(100)

    logger.info(
        "[transcribe-cloud] %s transcrito em %d chunk(s) via %s model=%s (%.1fs / %d segmentos)",
        p.name, num_chunks, provider, model_name, total_duration, len(all_segments),
    )
    return final_text, all_segments, total_duration


async def transcribe_openrouter(path: str, model: str | None = None, language: str | None = None, on_progress: ProgressCallback | None = None) -> tuple[str, list[dict], float]:
    return await transcribe_cloud(path, model, language, on_progress, provider="openrouter")
