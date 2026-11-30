"""Extração de PDF no app Android (sem PyMuPDF).

Usa pypdf para o texto e o `PdfRenderer` nativo (via ponte Kotlin) para renderizar
páginas escaneadas como imagens, que alimentam o contexto multimodal do LLM.
Degrada com elegância: sem tabelas/formulas segmentadas por geometria.
"""

from __future__ import annotations

import io
import logging
import re
from pathlib import Path

from .. import android_native
from .models import (
    DocumentManifest,
    ExtractionDiagnostics,
    PageInfo,
    ParagraphElement,
)

logger = logging.getLogger("hinoter.android_pdf")

# 1240px ≈ 150 DPI numa página A4 — bom equilíbrio para leitura por LLM.
PAGE_RENDER_WIDTH = 1240


def _split_paragraphs(text: str) -> list[str]:
    blocks = [b.strip() for b in re.split(r"\n\s*\n", text) if b.strip()]
    if blocks:
        return blocks
    return [ln.strip() for ln in text.splitlines() if ln.strip()]


def process_pdf_document_android(
    doc_id: str,
    recording_id: str,
    filename: str,
    pdf_bytes: bytes,
    output_dir: Path,
) -> DocumentManifest:
    """Extrai texto (pypdf) + imagens de páginas (PdfRenderer) do PDF.

    Síncrona de propósito: as rotas chamam `process_universal_document` dentro de
    `asyncio.to_thread`, e a ponte nativa é bloqueante.
    """
    output_dir.mkdir(parents=True, exist_ok=True)
    pages_dir = output_dir / "pages"
    pages_dir.mkdir(parents=True, exist_ok=True)

    orig_path = output_dir / f"original_{filename}"
    with open(orig_path, "wb") as f:
        f.write(pdf_bytes)

    import pypdf

    reader = pypdf.PdfReader(io.BytesIO(pdf_bytes))
    total_pages = len(reader.pages)

    pages_info: list[PageInfo] = []
    markdown_parts: list[str] = []
    diag = ExtractionDiagnostics(total_pages=total_pages, processed_pages=0)

    elem_counter = 0
    warnings: list[str] = []

    for page_idx in range(total_pages):
        page_num = page_idx + 1
        try:
            raw_text = (reader.pages[page_idx].extract_text() or "").strip()
        except Exception as exc:  # noqa: BLE001
            logger.warning("[android_pdf] falha ao extrair texto da página %d: %s", page_num, exc)
            raw_text = ""

        elements = []
        for paragraph in _split_paragraphs(raw_text):
            elem_counter += 1
            elem = ParagraphElement(
                id=f"elem_{elem_counter:04d}",
                page_number=page_num,
                reading_order=elem_counter,
                text=paragraph,
            )
            elements.append(elem)
        diag.paragraphs_count += len(elements)
        diag.total_elements += len(elements)

        is_scanned = not raw_text
        page_image_rel: str | None = None

        if is_scanned or len(raw_text) < 40:
            # Página escaneada/imagem: renderiza para o contexto multimodal.
            rel = f"pages/{page_num:03d}.png"
            try:
                android_native.render_pdf_page_sync(
                    output_dir / f"original_{filename}",
                    page_idx,
                    output_dir / rel,
                    target_width=PAGE_RENDER_WIDTH,
                )
                page_image_rel = rel
                if is_scanned:
                    diag.scanned_pages += 1
            except Exception as exc:  # noqa: BLE001
                logger.warning("[android_pdf] falha ao renderizar a página %d: %s", page_num, exc)
                warnings.append(f"Página {page_num}: não foi possível renderizar a imagem.")

        page_md = raw_text if raw_text else f"_(página escaneada — imagem `{page_image_rel or 'indisponível'}`)_"
        markdown_parts.append(f"## Página {page_num}\n\n{page_md}")

        pages_info.append(
            PageInfo(
                page_number=page_num,
                width=595,
                height=842,
                page_image_rel_path=page_image_rel,
                has_text=bool(raw_text),
                is_scanned=is_scanned,
                elements=elements,
            )
        )
        diag.processed_pages += 1

    diag.confidence_score = 0.75
    diag.warnings = warnings + [
        "No app Android a extração de PDF é simplificada (texto + páginas renderizadas), "
        "sem segmentação geométrica de tabelas/fórmulas."
    ]

    manifest = DocumentManifest(
        document_id=doc_id,
        recording_id=recording_id,
        filename=filename,
        mime_type="application/pdf",
        file_size_bytes=len(pdf_bytes),
        original_rel_path=f"original_{filename}",
        pages=pages_info,
        full_markdown="\n\n".join(markdown_parts),
        diagnostics=diag,
    )
    logger.info(
        "[android_pdf] %s: %d página(s), %d parágrafos, %d escaneadas",
        filename,
        total_pages,
        diag.paragraphs_count,
        diag.scanned_pages,
    )
    return manifest
