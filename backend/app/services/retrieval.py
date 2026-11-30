"""Recuperação lexical de trechos relevantes (BM25 simplificado, sem dependências).

Usado para "focar" o contexto do chat: em vez de despejar transcrição/documentos
truncados, pontua os trechos mais relevantes para a pergunta atual.

É um RAG *léxico* (não embeddings) — rápido, offline e determinístico. Pode ser
trocado por embeddings/busca vetorial no futuro sem mudar a interface pública.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from typing import Any

_TOKEN = re.compile(r"[0-9a-zA-ZÀ-ÿ]{2,}", re.UNICODE)

# Stopwords pt-BR/en enxutas (evita ruído nos matches)
_STOPWORDS = frozenset(
    """
    a o e é de da do das dos em no na nos nas um uma uns umas para por com sem
    que qual quais quando onde como sobre entre até ao aos à às seu sua seus suas
    este esta isso isto esse essa aquilo aquele aquela de que não sim mas ou se
    the of and to in is it for on with that this as are be was were an at by
    """.split()
)


def _tokenize(text: str) -> list[str]:
    return [t.lower() for t in _TOKEN.findall(text or "") if t.lower() not in _STOPWORDS]


def _fmt_ts(seconds: float | int | None) -> str:
    total = int(float(seconds or 0))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def _transcript_chunks(segments: list[dict] | None, raw_text: str | None) -> list[dict[str, Any]]:
    chunks: list[dict[str, Any]] = []
    if segments:
        window = 4
        for i in range(0, len(segments), window):
            group = segments[i : i + window]
            text = " ".join(str(s.get("text", "")).strip() for s in group).strip()
            if not text:
                continue
            chunks.append({
                "source": "transcrição",
                "label": f"Transcrição [{_fmt_ts(group[0].get('start'))}]",
                "text": text,
            })
    elif raw_text and raw_text.strip():
        size = 900
        text = raw_text.strip()
        for i in range(0, len(text), size):
            piece = text[i : i + size].strip()
            if piece:
                chunks.append({"source": "transcrição", "label": "Transcrição", "text": piece})
    return chunks


def _document_chunks(documents: list[dict] | None) -> list[dict[str, Any]]:
    chunks: list[dict[str, Any]] = []
    for doc in documents or []:
        name = doc.get("filename") or "Documento"
        dtype = doc.get("doc_type") or "anexo"
        content = (doc.get("content_text") or "").strip()
        if not content:
            continue
        size = 900
        parts = [content[i : i + size] for i in range(0, len(content), size)]
        for idx, piece in enumerate(parts, start=1):
            piece = piece.strip()
            if piece:
                suffix = f" (parte {idx}/{len(parts)})" if len(parts) > 1 else ""
                chunks.append({
                    "source": "documento",
                    "label": f"{name} · {dtype}{suffix}",
                    "text": piece,
                })
    return chunks


def rank_chunks(query: str, chunks: list[dict[str, Any]], top_k: int = 6) -> list[dict[str, Any]]:
    """BM25 (k1=1.5, b=0.75) sobre os chunks. Retorna os top_k com score > 0."""
    if not query.strip() or not chunks:
        return []
    docs_tokens = [_tokenize(c["text"]) for c in chunks]
    n_docs = len(docs_tokens)
    avg_len = sum(len(t) for t in docs_tokens) / max(1, n_docs)

    df: Counter[str] = Counter()
    for tokens in docs_tokens:
        df.update(set(tokens))

    query_terms = _tokenize(query)
    if not query_terms:
        return []

    k1, b = 1.5, 0.75
    scored: list[tuple[float, dict[str, Any]]] = []
    for chunk, tokens in zip(chunks, docs_tokens):
        if not tokens:
            continue
        tf = Counter(tokens)
        score = 0.0
        for term in set(query_terms):
            if term not in tf:
                continue
            idf = math.log(1 + (n_docs - df[term] + 0.5) / (df[term] + 0.5))
            norm = k1 * (1 - b + b * (len(tokens) / max(1.0, avg_len)))
            score += idf * (tf[term] * (k1 + 1)) / (tf[term] + norm)
        if score > 0:
            scored.append((score, chunk))

    scored.sort(key=lambda item: item[0], reverse=True)
    return [chunk for _score, chunk in scored[:top_k]]


def collect_chunks(
    *,
    transcript_segments: list[dict] | None = None,
    raw_transcript: str | None = None,
    documents: list[dict] | None = None,
) -> list[dict[str, Any]]:
    """Junta os trechos indexáveis da transcrição + documentos."""
    return _transcript_chunks(transcript_segments, raw_transcript) + _document_chunks(documents)


def build_context(
    query: str,
    *,
    transcript_segments: list[dict] | None = None,
    raw_transcript: str | None = None,
    documents: list[dict] | None = None,
    top_k: int = 6,
    max_chars: int = 6000,
) -> str:
    """Trechos mais relevantes formatados para o prompt do chat (ou "" se nada)."""
    chunks = collect_chunks(
        transcript_segments=transcript_segments,
        raw_transcript=raw_transcript,
        documents=documents,
    )
    ranked = rank_chunks(query, chunks, top_k=top_k)
    if not ranked:
        return ""

    lines = [
        f"#### TRECHOS MAIS RELEVANTES PARA A PERGUNTA ATUAL (busca lexical em {len(chunks)} trechos):"
    ]
    used = 0
    for chunk in ranked:
        block = f"- [{chunk['label']}] {chunk['text']}"
        if used + len(block) > max_chars:
            break
        used += len(block)
        lines.append(block)
    return "\n".join(lines)
