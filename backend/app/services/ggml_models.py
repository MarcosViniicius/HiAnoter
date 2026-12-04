"""Catálogo unificado de modelos GGML quantizados (whisper.cpp — Android + Desktop).

Mantém uma única tabela de download e resolução de arquivos GGML para:
- App Android (`whisper.cpp` via JNI)
- Desktop (`pywhispercpp` via Vulkan/Metal/CPU)
- Normalização de nome para `faster-whisper` (CTranslate2 no Desktop)

Todos os novos downloads usam quantização `q5_1` / `q5_0` / `q8_0` (~60–65% menores
que FP16, com perda < 1% de WER), preservando automaticamente arquivos FP16 legados
caso o usuário já os tenha baixado anteriormente.
"""

from __future__ import annotations

import logging
import os
import re
import threading
from pathlib import Path
from typing import Callable

logger = logging.getLogger("hinoter.ggml_models")

ProgressCallback = Callable[[int], None]

GGML_BASE_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/"

# Aliases canônicos -> arquivo GGML quantizado oficial (verificado no HuggingFace)
GGML_MODELS: dict[str, str] = {
    "tiny-q5_1": "ggml-tiny-q5_1.bin",
    "base-q5_1": "ggml-base-q5_1.bin",
    "small-q5_1": "ggml-small-q5_1.bin",
    "medium-q5_0": "ggml-medium-q5_0.bin",
    "large-v3-turbo-q5_0": "ggml-large-v3-turbo-q5_0.bin",
    "large-v3-turbo-q8_0": "ggml-large-v3-turbo-q8_0.bin",
    "large-v3-q5_0": "ggml-large-v3-q5_0.bin",
    # Aliases legados/curtos mapeiam para a versão quantizada equivalente
    "tiny": "ggml-tiny-q5_1.bin",
    "base": "ggml-base-q5_1.bin",
    "small": "ggml-small-q5_1.bin",
    "medium": "ggml-medium-q5_0.bin",
    "large-v3-turbo": "ggml-large-v3-turbo-q5_0.bin",
    "large-v3": "ggml-large-v3-q5_0.bin",
}

# Arquivos FP16 antigos (reaproveitados apenas se já existirem no disco para aliases curtos)
LEGACY_FP16_MODELS: dict[str, str] = {
    "tiny": "ggml-tiny.bin",
    "base": "ggml-base.bin",
    "small": "ggml-small.bin",
    "medium": "ggml-medium.bin",
    "large-v3-turbo": "ggml-large-v3-turbo.bin",
    "large-v3": "ggml-large-v3.bin",
}

# Tamanhos aproximados em MB (decimais, alinhados ao Content-Length do HuggingFace)
GGML_SIZES_MB: dict[str, int] = {
    "tiny-q5_1": 32,
    "base-q5_1": 60,
    "small-q5_1": 190,
    "medium-q5_0": 539,
    "large-v3-turbo-q5_0": 574,
    "large-v3-turbo-q8_0": 874,
    "large-v3-q5_0": 1081,
    "tiny": 32,
    "base": 60,
    "small": 190,
    "medium": 539,
    "large-v3-turbo": 574,
    "large-v3": 1081,
}

_QUANT_SUFFIX_RE = re.compile(r"-q\d+_\d+$", re.IGNORECASE)
_download_lock = threading.Lock()


def canonical_ggml_filename(model: str) -> str:
    key = (model or "small-q5_1").strip().lower()
    return GGML_MODELS.get(key, GGML_MODELS["small-q5_1"])


def canonical_ggml_stem(model: str) -> str:
    filename = canonical_ggml_filename(model)
    return filename[len("ggml-") : -len(".bin")]


def faster_whisper_model_name(model: str) -> str:
    """Normaliza IDs GGML quantizados para nomes aceitos pelo faster-whisper (CTranslate2)."""
    key = (model or "large-v3-turbo").strip()
    return _QUANT_SUFFIX_RE.sub("", key) or "large-v3-turbo"


def resolve_ggml_path(model: str, models_dir: Path) -> Path:
    """Resolve o arquivo GGML preferindo quantizado e reaproveitando FP16 legado se já baixado."""
    key = (model or "small-q5_1").strip().lower()
    quantized = models_dir / canonical_ggml_filename(key)
    if quantized.exists() and quantized.stat().st_size > 1024 * 1024:
        return quantized
    legacy_name = LEGACY_FP16_MODELS.get(key)
    if legacy_name:
        legacy_path = models_dir / legacy_name
        if legacy_path.exists() and legacy_path.stat().st_size > 1024 * 1024:
            return legacy_path
    return quantized


def download_ggml_model_sync(
    model: str,
    models_dir: Path,
    on_progress: ProgressCallback | None = None,
) -> Path:
    """Baixa (uma única vez) o arquivo GGML quantizado do modelo informado."""
    import httpx

    models_dir.mkdir(parents=True, exist_ok=True)
    dest = resolve_ggml_path(model, models_dir)
    if dest.exists() and dest.stat().st_size > 1024 * 1024:
        return dest

    with _download_lock:
        dest = resolve_ggml_path(model, models_dir)
        if dest.exists() and dest.stat().st_size > 1024 * 1024:
            return dest
        url = GGML_BASE_URL + dest.name
        tmp = dest.with_suffix(dest.suffix + ".part")
        logger.info("[ggml] baixando modelo %s de %s", dest.name, url)
        try:
            with httpx.stream(
                "GET",
                url,
                headers={"Accept-Encoding": "identity"},
                follow_redirects=True,
                timeout=60.0,
            ) as resp:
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
                if done <= 1024 * 1024 or (total and done != total):
                    raise RuntimeError("Download incompleto do modelo Whisper. Tente novamente com internet.")
            os.replace(tmp, dest)
        except Exception:
            if tmp.exists():
                try:
                    tmp.unlink()
                except OSError:
                    pass
            raise
    return dest
