"""Publish a session snapshot to its page in the configured Notion database."""

from __future__ import annotations

import json
import logging
import re
from itertools import count
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

from notion_client.errors import APIResponseError

from ..config import get_settings
from ..models import Recording

logger = logging.getLogger("hinoter.notion")

MAX_CHILDREN_PER_REQUEST = 100
MAX_TEXT = 2000
MAX_TITLE = 190
MAX_BATCH_BYTES = 450_000
EXPORT_SECTION = "Conteúdo do HiAnoter"


class NotionConfigError(RuntimeError):
    pass


class NotionExportError(RuntimeError):
    pass


# ------------------------------- inline markdown -------------------------------

_INLINE_RE = re.compile(r"(\*\*\S.*?\*\*|`[^`]+`|\$[^\$]+?\$|\b_[^_]+_\b)")


def _chunk_text(text: str, limit: int = MAX_TEXT) -> list[str]:
    """Divide uma string longa em pedaços de no máximo `limit` caracteres."""
    if not text:
        return []
    return [text[i : i + limit] for i in range(0, len(text), limit)]


def _rich_text(text: str) -> list[dict]:
    out: list[dict] = []
    for part in _INLINE_RE.split(text):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**") and len(part) > 4:
            content = part[2:-2]
            for c in _chunk_text(content):
                out.append({"type": "text", "text": {"content": c}, "annotations": {"bold": True}})
        elif part.startswith("`") and part.endswith("`") and len(part) > 2:
            content = part[1:-1]
            for c in _chunk_text(content):
                out.append({"type": "text", "text": {"content": c}, "annotations": {"code": True}})
        elif part.startswith("$") and part.endswith("$") and len(part) > 2 and not part.startswith("$$"):
            content = part[1:-1]
            if len(content) <= 1000:
                out.append({"type": "equation", "equation": {"expression": content}})
            else:
                out.extend(_plain_text(part))
        elif part.startswith("_") and part.endswith("_") and len(part) > 2:
            content = part[1:-1]
            for c in _chunk_text(content):
                out.append({"type": "text", "text": {"content": c}, "annotations": {"italic": True}})
        else:
            for c in _chunk_text(part):
                out.append({"type": "text", "text": {"content": c}})
    return out or [{"type": "text", "text": {"content": ""}}]


def _paragraph_block(text: str) -> list[dict]:
    chunks = _chunk_text(text, MAX_TEXT)
    if not chunks:
        return []
    return [{"object": "block", "type": "paragraph", "paragraph": {"rich_text": _rich_text(c)}} for c in chunks]


def _plain_text(text: str) -> list[dict]:
    return [{"type": "text", "text": {"content": chunk}} for chunk in _chunk_text(text)]


def _plain_paragraphs(text: str) -> list[dict]:
    return [{"type": "paragraph", "paragraph": {"rich_text": [item]}} for item in _plain_text(text)]


def _code_blocks(text: str, language: str) -> list[dict]:
    return [
        {"type": "code", "code": {"language": language, "rich_text": _plain_text(chunk)}}
        for chunk in _chunk_text(text, MAX_TEXT * 40)
    ]


def _simple_block(block_type: str, text: str) -> dict:
    return {
        "object": "block",
        "type": block_type,
        block_type: {"rich_text": _rich_text(text[:MAX_TEXT])},
    }


# ------------------------------- markdown -> blocks -------------------------------

def build_blocks(markdown: str, action_items: list[str] | None) -> list[dict]:
    blocks: list[dict] = []
    code_language: str | None = None
    code_lines: list[str] = []

    def flush_code() -> None:
        nonlocal code_lines
        if code_lines:
            blocks.extend(_code_blocks("\n".join(code_lines), code_language or "plain text"))
            code_lines = []

    for raw_line in (markdown or "").splitlines():
        line = raw_line.rstrip()
        if line.strip().startswith("```"):
            if code_language is not None:
                flush_code()
                code_language = None
            else:
                code_language = "mermaid" if line.strip()[3:].strip().lower() == "mermaid" else "plain text"
            continue
        if code_language is not None:
            code_lines.append(line)
            continue
        if not line.strip():
            continue
        if line.startswith("# "):
            blocks.append(_simple_block("heading_1", line[2:]))
        elif line.startswith("## "):
            blocks.append(_simple_block("heading_2", line[2:]))
        elif line.startswith("### "):
            blocks.append(_simple_block("heading_3", line[2:]))
        elif line.startswith("- ") or line.startswith("* "):
            blocks.append(_simple_block("bulleted_list_item", line[2:]))
        elif re.match(r"^\d+\. ", line):
            blocks.append(_simple_block("numbered_list_item", re.sub(r"^\d+\.\s*", "", line)))
        elif line.startswith("$$") and line.endswith("$$") and len(line) > 4:
            expr = line[2:-2].strip()
            if expr and len(expr) <= 1000:
                blocks.append({"object": "block", "type": "equation", "equation": {"expression": expr}})
            else:
                blocks.extend(_plain_paragraphs(line))
        elif line.startswith("> "):
            blocks.append(_simple_block("quote", line[2:]))
        elif line.strip() == "---":
            blocks.append({"object": "block", "type": "divider", "divider": {}})
        else:
            blocks.extend(_paragraph_block(line))
    flush_code()

    if action_items:
        blocks.append({"object": "block", "type": "heading_2", "heading_2": {"rich_text": [{"type": "text", "text": {"content": "Ações"}}]}})
        for item in action_items:
            blocks.append(
                {
                    "object": "block",
                    "type": "to_do",
                    "to_do": {"rich_text": _rich_text(item[:MAX_TEXT]), "checked": False},
                }
            )
    return blocks


# ------------------------------- session content -------------------------------

def _active_version(versions: list, active_id: str | None) -> Any:
    return next((version for version in versions if version.id == active_id), versions[0] if versions else None)


def _chart_blocks(weights: list[tuple[str, float]]) -> list[dict]:
    if not weights or not any(value > 0 for _, value in weights):
        return []
    chart = ["pie showData"]
    for index, (name, value) in enumerate(weights, 1):
        label = re.sub(r'["<>#\r\n]', lambda m: f"#{ord(m[0])};", " ".join(name.split())[:140])
        chart.append(f'  "{index}. {label}" : {value}')
    source = "\n".join(chart)
    return [_simple_block("heading_2", "Distribuição de tópicos")] + _code_blocks(
        source, "mermaid" if len(source) <= MAX_TEXT * 40 else "plain text",
    )


def _diagram_blocks(raw_map: str, chart_override: list[dict] | None = None) -> list[dict]:
    custom_weights = [(row["name"], row["value"]) for row in chart_override] if chart_override is not None else None
    try:
        root = json.loads(re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", raw_map))
    except (ValueError, RecursionError):
        return _chart_blocks(custom_weights or [])

    diagram = ["flowchart LR"]
    ids = count()
    weights: list[tuple[str, int]] = []

    def children(node: Any) -> list:
        items = node.get("subbranches", node.get("children", [])) if isinstance(node, dict) else []
        return items if isinstance(items, list) else []

    def visit(node: Any, parent: str | None = None, depth: int = 0) -> int:
        index = next(ids)
        if depth > 12 or index >= 2000:
            return 0
        name = (node.get("name") or node.get("label") or node.get("title")) if isinstance(node, dict) else node
        if not isinstance(name, str) or not name.strip():
            return 0
        label = " ".join(name.split())[:140]
        label = re.sub(r'["<>#\r\n]', lambda m: f"#{ord(m[0])};", label)
        diagram.append(f'  N{index}["{label}"]')
        if parent:
            diagram.append(f"  {parent} --> N{index}")
        weight = 1 + sum(visit(child, f"N{index}", depth + 1) for child in children(node))
        if depth == 1:
            weights.append((name, weight))
        return weight

    if visit(root) <= 1:
        return _chart_blocks(custom_weights or [])

    blocks = [_simple_block("heading_2", "Mapa mental")]
    graph = "\n".join(diagram)
    blocks.extend(_code_blocks(graph, "mermaid" if len(graph) <= MAX_TEXT * 40 else "plain text"))
    blocks.extend(_chart_blocks(custom_weights if custom_weights is not None else weights))
    return blocks


def _session_blocks(recording: Recording) -> list[dict]:
    summary = _active_version(recording.summary_versions, recording.active_summary_id)
    transcript = _active_version(recording.transcription_versions, recording.active_transcription_id)
    markdown = recording.summary_markdown or (summary.summary_markdown if summary else None)
    actions = recording.action_items if recording.action_items is not None else (summary.action_items if summary else None)
    raw_map = recording.mindmap_json or (summary.mindmap_json if summary else None)
    overrides = recording.visual_overrides or {}
    if overrides.get("mindmap"):
        raw_map = json.dumps(overrides["mindmap"], ensure_ascii=False)
    text = recording.raw_transcript or (transcript.raw_transcript if transcript else None)

    blocks = []
    if markdown and markdown.strip():
        blocks.append(_simple_block("heading_2", "Resumo"))
    blocks.extend(build_blocks(markdown or "", actions))
    if raw_map or overrides.get("chart"):
        blocks.extend(_diagram_blocks(raw_map or "null", overrides.get("chart")))
    if text and text.strip():
        blocks.append(_simple_block("heading_2", "Transcrição"))
        blocks.extend(_plain_paragraphs(text.strip()))

    notes = [doc for doc in recording.documents if doc.doc_type == "text" and (doc.content_text or "").strip()]
    if notes:
        blocks.append(_simple_block("heading_2", "Notas"))
        for note in notes:
            blocks.append(_simple_block("heading_3", note.filename or "Nota"))
            blocks.extend(_plain_paragraphs(note.content_text.strip()))
    return blocks


# ------------------------------- client -------------------------------

def _destination_id(value: str) -> str:
    value = value.strip()
    if value.startswith("https://"):
        url = urlsplit(value)
        if not url.hostname or not (
            url.hostname == "notion.so" or url.hostname.endswith((".notion.so", ".notion.site"))
        ):
            raise NotionConfigError("Informe um ID ou link válido do Notion.")
        value = url.path.rstrip("/").rsplit("/", 1)[-1]
        match = re.search(r"([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{32})$", value, re.I)
        value = match[1] if match else ""
    try:
        return str(UUID(value))
    except ValueError as exc:
        raise NotionConfigError("Informe o ID ou link do banco de dados do Notion.") from exc

def _notion_client() -> Any:
    s = get_settings()
    if not s.notion_api_key:
        raise NotionConfigError(
            "Chave do Notion (NOTION_API_KEY) nao configurada. Defina em Configurações ou em backend/.env."
        )
    if not s.notion_database_id:
        raise NotionConfigError(
            "NOTION_DATABASE_ID nao configurada. Compartilhe o banco com a integration e cole o ID em Configurações."
        )
    from notion_client import Client

    client = Client(auth=s.notion_api_key, timeout_ms=30_000)
    client.client.headers["Notion-Version"] = "2025-09-03"
    return client


def _page_destination(client: Any, destination_id: str) -> tuple[str, str]:
    try:
        database = client.databases.retrieve(database_id=destination_id)
    except APIResponseError as exc:
        if exc.code != "object_not_found":
            raise
        source_id = destination_id
    else:
        sources = database.get("data_sources") or []
        if len(sources) != 1:
            raise NotionConfigError("Informe o ID da fonte de dados desejada neste banco do Notion.")
        source_id = sources[0]["id"]
    source = client.request(path=f"data_sources/{source_id}", method="GET")
    for name, prop in source.get("properties", {}).items():
        if prop.get("type") == "title":
            return source_id, name
    raise NotionConfigError("A fonte de dados do Notion precisa ter uma propriedade de título.")


def _batches(blocks: list[dict]):
    batch: list[dict] = []
    size = 0
    for block in blocks:
        block_size = len(json.dumps(block).encode("utf-8")) + 2
        if batch and (len(batch) >= MAX_CHILDREN_PER_REQUEST or size + block_size > MAX_BATCH_BYTES):
            yield batch
            batch, size = [], 0
        batch.append(block)
        size += block_size
    if batch:
        yield batch


def _previous_sections(client: Any, page_id: str, integration_id: str) -> list[str]:
    result = []
    cursor = None
    while True:
        response = client.blocks.children.list(block_id=page_id, start_cursor=cursor)
        for block in response["results"]:
            if block["type"] != "toggle" or block.get("created_by", {}).get("id") != integration_id:
                continue
            text = block["toggle"]["rich_text"]
            if len(text) == 1 and text[0].get("plain_text") == EXPORT_SECTION and not text[0].get("href"):
                result.append(block["id"])
        cursor = response.get("next_cursor")
        if not cursor:
            return result


def export_to_notion(recording: Recording) -> tuple[str, str]:
    """Create or refresh the managed section of a Notion page."""
    s = get_settings()
    with _notion_client() as client:
        blocks = _session_blocks(recording)
        if not blocks:
            raise NotionConfigError("Gere uma transcrição, um resumo ou adicione uma nota antes de exportar.")
        page = None
        section = None
        new_page = not recording.notion_page_id
        try:
            if new_page:
                source_id, title_prop = _page_destination(client, _destination_id(s.notion_database_id))
                page = client.pages.create(
                    parent={"type": "data_source_id", "data_source_id": source_id},
                    properties={title_prop: {"title": _plain_text((recording.title or "HiAnoter")[:MAX_TITLE])}},
                )
            else:
                page = client.pages.retrieve(page_id=recording.notion_page_id)
            page_id = page["id"]
            old_sections = [] if new_page else _previous_sections(client, page_id, client.users.me()["id"])
            section = client.blocks.children.append(
                block_id=page_id,
                children=[{"type": "toggle", "toggle": {"rich_text": _plain_text(EXPORT_SECTION)}}],
            )["results"][0]["id"]
            for batch in _batches(blocks):
                client.blocks.children.append(block_id=section, children=batch)
        except NotionConfigError:
            raise
        except Exception as exc:
            try:
                if new_page and page:
                    client.pages.update(page_id=page["id"], archived=True)
                elif section:
                    client.blocks.delete(block_id=section)
            except Exception as cleanup_error:
                logger.warning("[notion] não foi possível limpar a exportação incompleta (%s)", type(cleanup_error).__name__)
            if isinstance(exc, APIResponseError) and exc.code in {"unauthorized", "restricted_resource", "object_not_found"}:
                raise NotionConfigError("Revise o token e as permissões da integração no banco de dados do Notion.") from exc
            logger.warning("[notion] falha durante a exportação (%s)", type(exc).__name__)
            raise NotionExportError("O Notion não recebeu o conteúdo completo. Tente novamente.") from exc

        for old_id in old_sections:
            # Keep the newly published section if cleaning up an older section fails.
            try:
                client.blocks.delete(block_id=old_id)
            except Exception as exc:
                if not isinstance(exc, APIResponseError) or exc.code != "object_not_found":
                    logger.warning("[notion] não foi possível arquivar a versão anterior (%s)", type(exc).__name__)

    url = page.get("url") or f"https://www.notion.so/{page_id.replace('-', '')}"
    return page_id, url
