"""Serviço público de processamento patrocinado. Execute separado do HiAnoter."""

import asyncio
import os
import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

import httpx
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.config import OPENROUTER_API_URL, SPONSORED_AUDIO_MODEL, SPONSORED_TEXT_MODEL

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
AUDIO_TYPES = {".m4a": "audio/mp4", ".mp4": "audio/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav"}
AUDIO_LIMIT = 20 * 1024 * 1024
TEXT_LIMIT = 768 * 1024


class Message(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str = Field(max_length=280_000)


class ChatRequest(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=12)
    max_tokens: int = Field(default=2000, ge=1, le=8192)
    temperature: float = Field(default=0.2, ge=0, le=1)


@app.middleware("http")
async def limit_request_size(request: Request, call_next):
    if request.method == "POST":
        length = request.headers.get("content-length", "")
        limit = AUDIO_LIMIT + 8192 if request.url.path == "/v1/audio/transcriptions" else TEXT_LIMIT
        if not length.isascii() or not length.isdecimal() or len(length) > 10 or request.headers.get("transfer-encoding"):
            return Response(status_code=411)
        if int(length) > limit:
            return Response(status_code=413)
    return await call_next(request)


def reserve_request(request: Request) -> str:
    key = os.environ.get("SPONSORED_OPENROUTER_API_KEY", "").strip()
    if not key:
        raise HTTPException(503, "O processamento patrocinado está indisponível.")
    global_limit = int(os.environ.get("SPONSORED_DAILY_REQUESTS", "200"))
    client_limit = int(os.environ.get("SPONSORED_DAILY_REQUESTS_PER_IP", "30"))
    bucket = datetime.now(UTC).date().isoformat()
    client = request.client.host if request.client else "unknown"
    path = os.environ.get("SPONSORED_QUOTA_DB", "sponsored-quota.sqlite3")

    with closing(sqlite3.connect(path, timeout=5)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "CREATE TABLE IF NOT EXISTS quota (day TEXT, client TEXT, calls INTEGER NOT NULL, PRIMARY KEY (day, client))"
        )
        db.execute("DELETE FROM quota WHERE day < ?", (bucket,))
        total, client_total = db.execute(
            "SELECT COALESCE(SUM(calls), 0), COALESCE(SUM(CASE WHEN client = ? THEN calls END), 0)"
            " FROM quota WHERE day = ?",
            (client, bucket),
        ).fetchone()
        if total >= global_limit or client_total >= client_limit:
            raise HTTPException(429, "Limite diário do modo patrocinado atingido.")
        db.execute(
            "INSERT INTO quota VALUES (?, ?, 1) ON CONFLICT(day, client) DO UPDATE SET calls = calls + 1",
            (bucket, client),
        )
    return key


async def send_to_openrouter(endpoint: str, key: str, **kwargs) -> Response:
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(75, connect=10), trust_env=False) as client:
            async with asyncio.timeout(75):
                result = await client.post(
                    f"{OPENROUTER_API_URL}/{endpoint}", headers={"Authorization": f"Bearer {key}"}, **kwargs
                )
    except (TimeoutError, httpx.TimeoutException) as exc:
        raise HTTPException(504, "O provedor excedeu o tempo de processamento.") from exc
    except httpx.HTTPError as exc:
        raise HTTPException(502, "O provedor está temporariamente indisponível.") from exc
    if result.is_success:
        return Response(result.content, media_type="application/json")
    if result.status_code == 429:
        raise HTTPException(429, "O provedor atingiu o limite de processamento.")
    if result.status_code in (408, 504, 524):
        raise HTTPException(504, "O provedor excedeu o tempo de processamento.")
    if result.status_code in (400, 413, 422):
        raise HTTPException(result.status_code, "O provedor recusou o conteúdo enviado.")
    raise HTTPException(502, "O provedor está temporariamente indisponível.")


@app.exception_handler(422)
async def invalid_request(_request: Request, _exc):
    return Response(status_code=422)


@app.post("/v1/chat/completions")
async def chat(body: ChatRequest, key: str = Depends(reserve_request)):
    return await send_to_openrouter("chat/completions", key, json={
        **body.model_dump(), "model": SPONSORED_TEXT_MODEL, "stream": False,
    })


@app.post("/v1/audio/transcriptions")
async def transcribe(
    file: UploadFile = File(),
    language: str | None = Form(default=None, pattern="^[a-z]{2}$"),
    prompt: str | None = Form(default=None, max_length=650),
    response_format: Literal["json", "verbose_json"] = Form(default="verbose_json"),
    key: str = Depends(reserve_request),
):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in AUDIO_TYPES or not file.size:
        raise HTTPException(400, "Formato de áudio inválido.")
    if file.size > AUDIO_LIMIT:
        raise HTTPException(413, "Trecho de áudio muito grande.")
    data = {"model": SPONSORED_AUDIO_MODEL, "response_format": response_format}
    if language:
        data["language"] = language
    if prompt:
        data["prompt"] = prompt
    return await send_to_openrouter(
        "audio/transcriptions", key, data=data,
        files={"file": (f"audio{suffix}", file.file, AUDIO_TYPES[suffix])},
    )
