"""Camada única de abstração de plataforma (Desktop/Web vs. Android embarcado).

Todo o código de negócio do backend deve consultar este módulo em vez de verificar
`os.getenv("HIANOTER_ANDROID")` diretamente. Assim, novas funcionalidades funcionam
de forma idêntica na web/desktop e no aplicativo Android sem código duplicado.
"""

from __future__ import annotations

import importlib.util
import os
import shutil
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Literal

StageCallback = Callable[[str, int], Awaitable[None]]
DesktopPreprocessRunner = Callable[[], Awaitable[bool]]


def is_android() -> bool:
    """Retorna True apenas quando rodando embarcado no app Android (Chaquopy)."""
    return bool(os.getenv("HIANOTER_ANDROID"))


def platform_name() -> Literal["android", "desktop"]:
    return "android" if is_android() else "desktop"


def embedded_sponsored_api_key() -> str:
    """Retorna a chave patrocinada embutida no APK Android (vazio no desktop)."""
    if not is_android():
        return ""
    return os.getenv("HIANOTER_ANDROID_OPENROUTER_API_KEY", "").strip()


def sponsored_ads_ready() -> tuple[bool, str]:
    """Verifica se os anúncios obrigatórios do modo patrocinado estão ativos.

    No Android embarcado, o modo patrocinado só pode executar transcrição e IA
    quando o SDK AdMob carregou ao menos um banner ativo na sessão atual.
    """
    if not is_android():
        return True, "web"
    from .services import android_native

    if android_native.ads_working():
        return True, "active"
    return False, android_native.ads_status_reason()


def media_backend_available() -> bool:
    """Verifica se o motor de mídia da plataforma (MediaCodec ou FFmpeg) está disponível."""
    if is_android():
        try:
            from .services import android_native

            return android_native.available()
        except Exception:  # noqa: BLE001
            return False
    return shutil.which("ffmpeg") is not None


def media_backend_diagnostic(available: bool | None = None) -> tuple[bool, str]:
    """Mensagem de diagnóstico de áudio para Configurações → Testar configuração."""
    ok = media_backend_available() if available is None else available
    if is_android():
        return (
            ok,
            "MediaCodec disponível no aparelho." if ok else "A ponte nativa de áudio não está disponível.",
        )
    return (
        ok,
        "ffmpeg disponível." if ok else "ffmpeg não encontrado no PATH. Instale-o para converter o áudio.",
    )


def audio_preprocessing_engine() -> Literal["android-pcm", "ffmpeg"]:
    return "android-pcm" if is_android() else "ffmpeg"


def audio_preprocessing_available() -> bool:
    """Indica se o pré-processamento de melhoria de voz está disponível nesta plataforma."""
    if is_android():
        return media_backend_available()
    return bool(shutil.which("ffmpeg")) and all(
        importlib.util.find_spec(module) is not None
        for module in ("faster_whisper", "numpy", "onnxruntime")
    )


async def run_audio_preprocessing(
    source: Path,
    target: Path,
    stage: StageCallback,
    recording_id: str,
    filters: frozenset[str],
    desktop_runner: DesktopPreprocessRunner,
) -> bool:
    """Executa o pré-processamento de áudio usando o motor apropriado da plataforma."""
    if is_android():
        from .services.android_audio_preprocessing import prepare

        return "gain" in filters and await prepare(source, target, stage, recording_id)
    return await desktop_runner()


def supports_storage_transcoding() -> bool:
    """Desktop compacta arquivos antigos com FFmpeg; Android preserva o original."""
    return not is_android()


def should_reuse_original_audio() -> bool:
    """Android reutiliza o arquivo enviado/gravado sem re-encodar em audio/."""
    return is_android()


def sync_background_transcription_queue(pending: int) -> None:
    """Sincroniza o Foreground Service de transcrição no Android (no-op no desktop)."""
    if is_android():
        from .services.android_native import sync_transcription_queue

        sync_transcription_queue(pending)


def notify_background_transcription_result(recording_id: str, success: bool) -> None:
    """Dispara notificação nativa de conclusão/erro no Android (no-op no desktop)."""
    if is_android():
        from .services.android_native import notify_transcription_result

        notify_transcription_result(recording_id, success)


def process_pdf_document_for_platform(
    doc_id: str,
    recording_id: str,
    filename: str,
    pdf_bytes: bytes,
    output_dir: Path,
):
    """Seleciona o processador de PDF da plataforma (pypdf+PdfRenderer no Android; PyMuPDF no desktop)."""
    if is_android():
        from .services.document_processors.android_pdf import process_pdf_document_android

        return process_pdf_document_android(
            doc_id=doc_id,
            recording_id=recording_id,
            filename=filename,
            pdf_bytes=pdf_bytes,
            output_dir=output_dir,
        )
    from .services.document_processors.pdf_processor import process_pdf_document

    return process_pdf_document(
        doc_id=doc_id,
        recording_id=recording_id,
        filename=filename,
        pdf_bytes=pdf_bytes,
        output_dir=output_dir,
    )


def clamp_whisper_threads(base_threads: int) -> int:
    """Ajusta o limite de threads do Whisper local considerando restrições térmicas no Android."""
    if is_android():
        return max(2, min(base_threads, 6))
    return base_threads
