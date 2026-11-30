"""Ponte Python <-> Kotlin para recursos nativos do app Android.

No app Android não existe ffmpeg nem pymupdf: áudio é decodificado com
MediaExtractor/MediaCodec e o Whisper roda via whisper.cpp (JNI, compilado no
app). Este módulo expõe funções equivalentes às do ffmpeg.py para o backend
reutilizar todo o pipeline original.

Só é ativo quando a variável de ambiente ``HIANOTER_ANDROID=1`` (definida pelo
android_boot.py). No desktop/web estes caminhos nunca são usados.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import threading
from pathlib import Path
from typing import Any, Callable

logger = logging.getLogger("hinoter.android")

ProgressCallback = Callable[[int], None]

# ------------------------------------------------------------------ modelos GGML

GGML_MODELS: dict[str, str] = {
    "tiny": "ggml-tiny.bin",
    "base": "ggml-base.bin",
    "small": "ggml-small.bin",
    "medium": "ggml-medium.bin",
    "large-v3": "ggml-large-v3.bin",
    "large-v3-turbo": "ggml-large-v3-turbo.bin",
}

# Tamanhos aproximados (para a UI de configuração)
GGML_SIZES_MB: dict[str, int] = {
    "tiny": 75,
    "base": 142,
    "small": 466,
    "medium": 1500,
    "large-v3": 3100,
    "large-v3-turbo": 1600,
}

GGML_BASE_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/"

_bridge_lock = threading.Lock()
_bridge: Any = None
_download_lock = threading.Lock()


def is_android() -> bool:
    return bool(os.getenv("HIANOTER_ANDROID"))


def _bridge_class() -> Any:
    """Classe Kotlin/JNI do app (carregada preguiçosamente)."""
    global _bridge
    if _bridge is None:
        with _bridge_lock:
            if _bridge is None:
                from java import jclass  # type: ignore[import-not-found]

                _bridge = jclass("com.hianoter.app.HianoterNative")
    return _bridge


def available() -> bool:
    if not is_android():
        return False
    try:
        _bridge_class()
        return True
    except Exception as exc:  # noqa: BLE001
        logger.warning("[android] ponte nativa indisponível: %s", exc)
        return False


# ------------------------------------------------------------------ áudio


def _decode_mp3_shim(*_args: Any, **_kwargs: Any) -> None:
    raise RuntimeError("ffmpeg indisponível no Android; use a ponte nativa.")


async def audio_duration(src: Path) -> float:
    """Duração em segundos via MediaMetadataRetriever."""
    bridge = _bridge_class()
    value = await asyncio.to_thread(lambda: bridge.durationSeconds(str(src)))
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


async def decode_to_wav(src: Path, dst: Path) -> Path:
    """Decodifica qualquer formato para WAV 16 kHz mono (MediaCodec nativo)."""
    bridge = _bridge_class()
    dst.parent.mkdir(parents=True, exist_ok=True)
    ok = await asyncio.to_thread(lambda: bridge.decodeToWav16kMono(str(src), str(dst)))
    if not ok or not dst.exists() or dst.stat().st_size == 0:
        raise RuntimeError("Falha ao decodificar o áudio no app Android.")
    return dst


async def compress_for_api(
    src: Path,
    dst: Path,
    start_sec: float | None = None,
    duration_sec: float | None = None,
    bitrate_kbps: int = 32,
) -> Path:
    """Reencoda para M4A/AAC mono 16 kHz (aceito pelas APIs de transcrição)."""
    bridge = _bridge_class()
    start_ms = int((start_sec or 0.0) * 1000)
    dur_ms = int((duration_sec or 0.0) * 1000)
    dst.parent.mkdir(parents=True, exist_ok=True)
    written = await asyncio.to_thread(
        lambda: bridge.compressForApi(str(src), str(dst), start_ms, dur_ms, int(bitrate_kbps))
    )
    actual = str(written or "")
    if not actual:
        raise RuntimeError("Falha ao compactar o áudio no app Android.")
    path = Path(actual)
    if not path.exists() or path.stat().st_size == 0:
        raise RuntimeError("Falha ao compactar o áudio no app Android.")
    return path


# ------------------------------------------------------------------ PDF


async def pdf_page_count(src: Path) -> int:
    bridge = _bridge_class()
    return int(await asyncio.to_thread(lambda: bridge.pdfPageCount(str(src))))


def render_pdf_page_sync(src: Path, page_index: int, out_png: Path, target_width: int = 1240) -> Path:
    """Renderiza uma página do PDF em PNG (PdfRenderer nativo) — chamada síncrona
    (o processamento de documentos roda dentro de uma thread)."""
    bridge = _bridge_class()
    out_png.parent.mkdir(parents=True, exist_ok=True)
    ok = bridge.renderPdfPage(str(src), int(page_index), str(out_png), int(target_width))
    if not ok or not out_png.exists():
        raise RuntimeError(f"Falha ao renderizar a página {page_index + 1} do PDF.")
    return out_png


# ------------------------------------------------------------------ modelos


def model_path_for(model: str, models_dir: Path) -> Path:
    filename = GGML_MODELS.get((model or "base").strip().lower(), GGML_MODELS["base"])
    return models_dir / filename


def download_model_sync(model: str, models_dir: Path, on_progress: ProgressCallback | None = None) -> Path:
    """Baixa (uma única vez) o arquivo GGML do modelo informado."""
    import httpx

    models_dir.mkdir(parents=True, exist_ok=True)
    dest = model_path_for(model, models_dir)
    if dest.exists() and dest.stat().st_size > 1024 * 1024:
        return dest

    with _download_lock:
        if dest.exists() and dest.stat().st_size > 1024 * 1024:
            return dest
        url = GGML_BASE_URL + dest.name
        tmp = dest.with_suffix(dest.suffix + ".part")
        logger.info("[android] baixando modelo %s de %s", dest.name, url)
        try:
            with httpx.stream("GET", url, follow_redirects=True, timeout=60.0) as resp:
                resp.raise_for_status()
                total = int(resp.headers.get("content-length") or 0)
                done = 0
                report_every = max(1, total // 100) if total else 0
                last_reported = -1
                with open(tmp, "wb") as fh:
                    for chunk in resp.iter_bytes(chunk_size=1024 * 512):
                        fh.write(chunk)
                        done += len(chunk)
                        if on_progress and total and report_every:
                            pct = min(100, int(done / total * 100))
                            if pct != last_reported:
                                last_reported = pct
                                on_progress(pct)
            os.replace(tmp, dest)
        except Exception:
            if tmp.exists():
                try:
                    tmp.unlink()
                except OSError:
                    pass
            raise
    return dest


# ------------------------------------------------------------------ transcrição


def transcribe_sync(
    audio_path: Path,
    model: str,
    models_dir: Path,
    language: str | None,
    threads: int,
    on_progress: ProgressCallback | None = None,
) -> tuple[str, list[dict], float]:
    """Transcreve usando o Whisper nativo (whisper.cpp) embarcado no app.

    Estratégia de progresso: download do modelo ocupa 0–20%; a transcrição
    janelada ocupa 20–100%.
    """
    bridge = _bridge_class()

    model_file = model_path_for(model, models_dir)
    if not model_file.exists() or model_file.stat().st_size < 1024 * 1024:
        def dl_progress(pct: int) -> None:
            if on_progress:
                on_progress(int(pct * 0.2))

        download_model_sync(model, models_dir, dl_progress)

    def report(pct: int) -> None:
        if on_progress:
            on_progress(20 + int(pct * 0.8))

    work_dir = models_dir.parent / "tmp"
    work_dir.mkdir(parents=True, exist_ok=True)

    result_json = bridge.transcribe(
        str(audio_path),
        str(model_file),
        (language or "").strip(),
        int(threads),
        str(work_dir),
        _ProgressRelay(report),
    )

    data = json.loads(str(result_json))
    if data.get("error"):
        raise RuntimeError(f"Falha na transcrição local do Android: {data['error']}")
    segments = [
        {
            "start": round(float(s.get("start", 0.0)), 2),
            "end": round(float(s.get("end", 0.0)), 2),
            "text": str(s.get("text", "")).strip(),
        }
        for s in data.get("segments", [])
        if str(s.get("text", "")).strip()
    ]
    text = str(data.get("text", "")).strip()
    duration = float(data.get("duration", 0.0) or 0.0)
    if duration <= 0 and segments:
        duration = segments[-1]["end"]
    return text, segments, duration


def _ProgressRelay(callback: ProgressCallback):  # noqa: N802 — nome intencional (classe Java-like)
    """Cria um `dynamic_proxy` de ProgressCallback para o Kotlin chamar de volta."""
    from java import dynamic_proxy  # type: ignore[import-not-found]

    class _Relay(dynamic_proxy(_CallbackInterface())):
        def onProgress(self, pct: int) -> None:  # noqa: N802 — método Java
            try:
                callback(int(pct))
            except Exception:  # noqa: BLE001
                pass

    return _Relay()


def _CallbackInterface() -> Any:
    from java import jclass  # type: ignore[import-not-found]

    return jclass("com.hianoter.app.HianoterNative$ProgressCallback")


def whisper_ready() -> bool:
    try:
        return available()
    except Exception:  # noqa: BLE001
        return False
