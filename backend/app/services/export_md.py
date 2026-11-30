"""Exportação de conteúdo para Markdown, Obsidian e Anki.

Tudo determinístico (sem chamadas externas): reaproveita resumo, itens de ação,
transcrição com timestamps e o histórico do chat já persistidos.
"""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import quote

ANKI_SEPARATOR = "\t"


def content_disposition(filename: str) -> str:
    """Header seguro para nomes com acentos (RFC 5987), mantendo fallback ASCII."""
    ascii_name = filename.encode("ascii", "ignore").decode("ascii").replace('"', "").strip()
    if not ascii_name or ascii_name in (".md", ".txt", ".srt", ".vtt"):
        ascii_name = "download" + (filename[filename.rfind("."):] if "." in filename else "")
    return f'attachment; filename="{ascii_name}"; filename*=UTF-8\'\'{quote(filename)}'


def _fmt_ts(seconds: float | int | None) -> str:
    total = int(float(seconds or 0))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    if h:
        return f"{h:02d}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


def _safe_title(recording: Any, default: str = "hianoter") -> str:
    raw = (getattr(recording, "title", "") or default).strip()
    cleaned = "".join(c for c in raw if c not in '\\/:*?"<>|\r\n\t').strip()
    return cleaned[:120] or default


def markdown_filename(recording: Any) -> str:
    return f"{_safe_title(recording, 'resumo')}.md"


def anki_filename(recording: Any) -> str:
    return f"{_safe_title(recording, 'flashcards')}.txt"


def chat_filename(recording: Any) -> str:
    return f"{_safe_title(recording, 'conversa')}-chat.md"


def _transcript_lines(recording: Any) -> list[str]:
    segments = getattr(recording, "transcript_segments", None) or []
    if segments:
        out: list[str] = []
        for seg in segments:
            text = str(seg.get("text", "")).strip()
            if text:
                out.append(f"**[{_fmt_ts(seg.get('start'))}]** {text}")
        if out:
            return out
    raw = (getattr(recording, "raw_transcript", None) or "").strip()
    return [raw] if raw else []


def build_markdown(recording: Any, *, obsidian: bool = False) -> str:
    """Documento consolidado: resumo + action items + transcrição completa."""
    title = getattr(recording, "title", "") or "Gravação"
    created = getattr(recording, "created_at", None)
    created_iso = created.isoformat() if created is not None else ""
    duration = _fmt_ts(getattr(recording, "duration_seconds", 0))

    lines: list[str] = []
    if obsidian:
        lines += [
            "---",
            f"title: {title}",
            f"created: {created_iso}",
            f"duration: {duration}",
            f"style: {getattr(recording, 'summary_style', 'ABSTRACT')}",
            "tags:",
            "  - hianoter",
            "  - resumo",
            "---",
            "",
        ]
    lines.append(f"# {title}")
    lines.append("")
    lines.append(f"> Duração: {duration} · Estilo: {getattr(recording, 'summary_style', 'ABSTRACT')} · Gerado por HiAnoter-Lite")
    lines.append("")

    summary = (getattr(recording, "summary_markdown", None) or "").strip()
    if summary:
        lines += ["## Resumo", "", summary, ""]

    action_items = getattr(recording, "action_items", None) or []
    if action_items:
        lines += ["## Itens de Ação", ""]
        for item in action_items:
            lines.append(f"- [ ] {str(item).strip()}")
        lines.append("")

    transcript = _transcript_lines(recording)
    if transcript:
        lines += ["## Transcrição", ""]
        lines += transcript
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def build_chat_markdown(recording: Any, messages: list[Any]) -> str:
    """Converte o histórico persistido em Markdown legível."""
    title = getattr(recording, "title", "") or "Gravação"
    lines = [f"# Conversa — {title}", ""]
    if not messages:
        lines.append("_Nenhuma mensagem registrada._")
    for msg in messages:
        role = getattr(msg, "role", "user")
        who = "Você" if role == "user" else "Assistente"
        lines += [f"### {who}", "", str(getattr(msg, "content", "")).strip(), ""]
    return "\n".join(lines).rstrip() + "\n"


# ---------------------------------------------------------------- Anki

_MD_STRIP = re.compile(r"[*_`>#]+")
_FENCE = re.compile(r"```.*?```", re.DOTALL)


def _md_to_card_text(text: str, limit: int = 900) -> str:
    """Markdown → texto simples com parágrafos em <br> (aceito pelo Anki)."""
    text = _FENCE.sub("", text)
    text = _MD_STRIP.sub("", text)
    text = re.sub(r"\[(.*?)\]\(.*?\)", r"\1", text)  # links → texto
    lines = [ln.strip() for ln in text.splitlines()]
    paragraphs = [ln for ln in lines if ln]
    joined = "<br>".join(paragraphs)
    joined = re.sub(r"(<br>\s*){3,}", "<br><br>", joined)
    return joined[:limit].strip()


def _summary_sections(summary: str) -> list[tuple[str, str]]:
    """Divide o resumo em (título, conteúdo) por cabeçalhos ## ou ###."""
    if not summary.strip():
        return []
    sections: list[tuple[str, str]] = []
    current_title: str | None = None
    buffer: list[str] = []
    for line in summary.splitlines():
        m = re.match(r"^\s{0,3}#{2,3}\s+(.*)$", line)
        if m:
            if current_title and any(b.strip() for b in buffer):
                sections.append((current_title, "\n".join(buffer)))
            current_title = m.group(1).strip()
            buffer = []
        elif current_title is not None:
            buffer.append(line)
    if current_title and any(b.strip() for b in buffer):
        sections.append((current_title, "\n".join(buffer)))
    return sections


def _escape_field(value: str) -> str:
    return value.replace("\t", " ").replace("\r", "").replace("\n", "<br>").strip()


def build_anki(recording: Any) -> str:
    """TSV pronto para importar no Anki (conceito → explicação + tarefas)."""
    header = ["#separator:tab", "#html:true", "#columns:Front\tBack\tTags"]
    rows: list[str] = []

    summary = (getattr(recording, "summary_markdown", None) or "").strip()
    for section_title, content in _summary_sections(summary):
        back = _md_to_card_text(content)
        if len(back) < 12:
            continue
        rows.append(
            ANKI_SEPARATOR.join([
                _escape_field(f"Explique: {section_title}"),
                _escape_field(back),
                "hianoter resumo",
            ])
        )

    action_items = getattr(recording, "action_items", None) or []
    for item in action_items:
        text = _md_to_card_text(str(item), limit=400)
        if not text:
            continue
        rows.append(
            ANKI_SEPARATOR.join([
                _escape_field(f"Qual o encaminhamento/tarefa: {text}?"),
                _escape_field(text),
                "hianoter tarefas",
            ])
        )

    if not rows:
        rows.append(
            ANKI_SEPARATOR.join([
                "Resumo indisponível",
                _escape_field("Gere um resumo para exportar flashcards."),
                "hianoter",
            ])
        )
    return "\n".join(header + rows) + "\n"
