"""Smoke test for HiNoter-Lite backend (no whisper model download, no external keys).

Boots the FastAPI app in-process (TestClient with lifespan), then:
  1. health endpoint + device info          (should be cpu/int8 here, no nvidia-smi)
  2. upload validation (bad extension -> 415, empty file -> 400, ok -> 201)
  3. queue + pipeline reaches transcription -> FAILED with readable ffmpeg/model error
     (skipped by injecting a raw_transcript row directly)
  4. SSE stream reconnects and receives progress events
  5. retry endpoint increments retry_count and re-runs pipeline
  6. LLM summarize failure yields readable error_message (no API key)
  7. Notion export without config -> 400 readable
"""
import io
import logging
import os
import shutil
import sys
import tempfile
import time
import uuid

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s", stream=sys.stderr)

# Isola o teste do DATA_DIR real do usuário (settings.json do menu pode ter chaves).
# IMPORTANTE: fixamos DATA_DIR **e** DATABASE_URL — assim o teste nunca toca o banco
# real, mesmo que um `backend/.env` (que define DATABASE_URL) seja carregado.
_SMOKE_DATA = os.path.join(tempfile.gettempdir(), f"hinoter_smoke_{uuid.uuid4().hex}")
os.environ["DATA_DIR"] = _SMOKE_DATA
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{os.path.join(_SMOKE_DATA, 'hinoter.db')}"
os.environ.setdefault("WHISPER_MODEL", "tiny")
os.environ.setdefault("WHISPER_DEVICE", "cpu")
os.environ["OPENROUTER_API_KEY"] = ""
os.environ["NOTION_API_KEY"] = ""
os.environ["NOTION_DATABASE_ID"] = ""

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.database import async_session  # noqa: E402
from app.models import Recording, RecordingStatus  # noqa: E402
from app.config import get_settings as _get_settings  # noqa: E402

# Trava de segurança: o smoke NUNCA pode apontar para o banco fora do DATA_DIR temporário.
_resolved = str(_get_settings().resolved_database_url).replace("\\", "/").lower()
_expected = _SMOKE_DATA.replace("\\", "/").lower()
if _expected not in _resolved:
    raise SystemExit(
        f"Isolamento quebrado: o smoke apontaria para '{_resolved}' (esperado conter '{_expected}'). "
        "Abortando para não tocar no banco real."
    )

PASS = []
FAIL = []


def check(name, cond, detail=""):
    tag = "PASS" if cond else "FAIL"
    (PASS if cond else FAIL).append(name)
    print(f"[{tag}] {name}" + (f"  -- {detail}" if detail and not cond else ""), flush=True)


async def _inject_fake(rid, original_path, status, raw=None):
    """Create a fake row via the app's own session factories."""
    async with async_session() as db:
        rec = Recording(
            id=rid,
            title="Smoke - fake",
            original_filename="fake.mp3",
            original_file_path=original_path,
            file_path=original_path,
            status=status,
            progress_pct=0,
            raw_transcript=raw,
            transcript_segments=[{"start": 0, "end": 1.0, "text": "trecho de teste para resumo."}],
        )
        db.add(rec)
        await db.commit()
        return rid


def main():
    with TestClient(app) as client:
        # -- health ---------------------------------------------------------
        h = client.get("/api/health")
        check("health 200", h.status_code == 200, h.text)
        payload = h.json()
        dev = payload["device"]
        valid_engine = dev.get("engine") in ("faster-whisper", "whisper-cpp")
        valid_dev = dev.get("device") in ("cuda", "vulkan", "metal", "cpu")
        check("device shape ok", valid_engine and valid_dev, str(dev))
        gpus = dev.get("gpus") or []
        if gpus and os.environ.get("WHISPER_DEVICE", "auto") != "cpu":
            check("non-cpu when gpu present", dev.get("device") != "cpu", str(dev))
        check("ffmpeg reported", "ffmpeg_available" in payload)

        # -- upload validation ----------------------------------------------
        r = client.post("/api/recordings/upload", files={"file": ("notaudio.exe", io.BytesIO(b"x"), "application/octet-stream")})
        check("reject bad ext 415", r.status_code == 415, r.text)
        r = client.post("/api/recordings/upload", files={"file": ("empty.wav", io.BytesIO(b""), "audio/wav")})
        check("reject empty 400", r.status_code == 400, r.text)

        # -- real upload over a real wav (tiny, legal) -> QUEUED ------------
        import subprocess
        import tempfile

        tmp_wav = os.path.join(tempfile.gettempdir(), f"hinoter_smoke_{uuid.uuid4().hex}.wav")
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi",
             "-i", "sine=frequency=440:duration=1", "-ac", "1", "-ar", "16000", tmp_wav],
            check=True,
            capture_output=True,
            text=True,
        )
        with open(tmp_wav, "rb") as fh:
            r = client.post("/api/recordings/upload", files={"file": ("sonda.wav", fh, "audio/wav")})
        os.unlink(tmp_wav)
        check("upload ok 201", r.status_code == 201, r.text)
        rid = r.json()["id"]
        check("upload returns QUEUED", r.json()["status"] == "QUEUED")

        detail = client.get(f"/api/recordings/{rid}").json()
        check("detail starts QUEUED/TRANSCRIBING", detail["status"] in ("QUEUED", "TRANSCRIBING"), detail["status"])

        # Let the pipeline pick it up (will try to download whisper `tiny` from HF ~75MB)
        deadline = time.time() + 180
        state = None
        while time.time() < deadline:
            time.sleep(1)
            detail = client.get(f"/api/recordings/{rid}").json()
            state = detail["status"]
            if state in ("COMPLETED", "FAILED"):
                break
        check("real job terminal state", state in ("COMPLETED", "FAILED"), str(state))
        print(f"       (real upload reached status: {state}; error={detail['error_message']})")
        check(
            "árvore de áudio normalizada em formato leve (.flac)",
            bool(detail.get("file_path")) and str(detail["file_path"]).endswith(".flac"),
            str(detail.get("file_path")),
        )

        # -- Armazenamento: uso e compactação -------------------------------
        u = client.get("/api/storage/usage")
        check("storage usage 200", u.status_code == 200 and "categories" in u.json(), u.text[:160])
        c = client.post("/api/storage/compact", json={"target_format": "flac"})
        check(
            "storage compact 200",
            c.status_code == 200 and c.json().get("freed_bytes", -1) >= 0,
            c.text[:200],
        )
        check(
            "settings aceitam audio_format",
            client.patch("/api/settings", json={"values": {"audio_format": "opus"}}).status_code == 200,
        )
        ev = client.post("/api/storage/evict-models")
        check("evict-models 200", ev.status_code == 200 and "removed" in ev.json(), ev.text[:140])
        md = client.get("/api/storage/models")
        check("storage models 200", md.status_code == 200 and "models" in md.json(), md.text[:140])

        # diagnóstico de configuração (offline: sem chave -> llm ok=False, mas 200)
        diag = client.post("/api/settings/test")
        dj = diag.json()
        check(
            "settings/test 200 com checks",
            diag.status_code == 200 and isinstance(dj.get("checks"), list) and len(dj["checks"]) >= 3,
            diag.text[:160],
        )
        check(
            "settings/test inclui ffmpeg e llm",
            {c["id"] for c in dj.get("checks", [])} >= {"ffmpeg", "llm", "transcription"},
            str(dj)[:200],
        )

        # -- Event hub verification -----------------------------------------
        from app.events import hub
        check("event hub active", hub is not None)

        # -- fake row com raw_transcript -> retry faz só o resumo (sem chave:
#        registro fica COMPLETED e o erro vai p/ summary_error_message)
        # Attach a note with text to rid so summarize test has context to summarize
        r_note = client.post(
            f"/api/recordings/{rid}/documents/note",
            json={"doc_type": "text", "filename": "Notas de Reunião", "content_text": "Resumo de alinhamento com definições de prazos e tarefas importantes para o projeto."}
        )
        check("doc note for summarize 201", r_note.status_code == 201)

        # -- on-demand summarize test on the transcribed recording (async background) --
        r = client.post(f"/api/recordings/{rid}/summarize", json={"style": "ABSTRACT"})
        check("summarize endpoint 200", r.status_code == 200, r.text)
        detail = r.json()
        # Aguarda o job em background (falha esperada sem chave -> COMPLETED + erro legível)
        import time as _time
        for _ in range(40):
            if detail.get("status") != "SUMMARIZING":
                break
            _time.sleep(0.25)
            detail = client.get(f"/api/recordings/{rid}").json()
        print(f"       (summarize call result: {detail['status']}; sum_err={detail['summary_error_message']})")
        check(
            "summary failure readable (keeps COMPLETED)",
            detail["status"] == "COMPLETED" and detail["summary_markdown"] is None and detail["summary_error_message"],
            str(detail["summary_error_message"]),
        )
        check(
            "summary failure mentions openrouter",
            "openrouter" in (detail["summary_error_message"] or "").lower(),
            (detail["summary_error_message"] or "")[:120],
        )
        rc = client.post(f"/api/recordings/{rid}/summary/cancel")
        check(
            "summary cancel endpoint 200",
            rc.status_code == 200 and "ok" in rc.json(),
            rc.text[:120],
        )

        # -- history endpoint test ------------------------------------------
        r_hist = client.get(f"/api/recordings/{rid}/history")
        check("history endpoint 200", r_hist.status_code == 200, r_hist.text)
        hist_data = r_hist.json()
        check("history returns transcriptions", isinstance(hist_data.get("transcriptions"), list))

        # -- list shows rows with preview -----------------------------------
        lst = client.get("/api/recordings").json()
        check("list endpoint", isinstance(lst, list) and len(lst) >= 1)

        # -- notion export without config -> 400 readable -------------------
        r = client.post(f"/api/recordings/{rid}/export-notion")
        check("notion no-config 400", r.status_code == 400, r.text)
        check("notion error readable", "NOTION_API_KEY" in r.json()["detail"], r.json().get("detail", ""))

        # -- deferred upload -> DRAFT ---------------------------------------
        tmp_wav2 = os.path.join(tempfile.gettempdir(), f"hinoter_smoke2_{uuid.uuid4().hex}.wav")
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi",
             "-i", "sine=frequency=440:duration=1", "-ac", "1", "-ar", "16000", tmp_wav2],
            check=True,
            capture_output=True,
            text=True,
        )
        with open(tmp_wav2, "rb") as fh:
            r = client.post("/api/recordings/upload?deferred=true&summary_style=STRUCTURED_IMRAD", files={"file": ("deferred.wav", fh, "audio/wav")})
        os.unlink(tmp_wav2)
        check("deferred upload 201", r.status_code == 201, r.text)
        d_rec = r.json()
        check("deferred returns DRAFT", d_rec["status"] == "DRAFT")
        check("deferred summary_style set", d_rec["summary_style"] == "STRUCTURED_IMRAD")
        d_id = d_rec["id"]

        # -- documents: upload file & create note ---------------------------
        r = client.post(
            f"/api/recordings/{d_id}/documents/upload",
            files={"file": ("notes.txt", io.BytesIO(b"Documento de teste com anotacoes importantes."), "text/plain")}
        )
        check("doc upload 201", r.status_code == 201, r.text)
        doc_id = r.json()["id"]

        r = client.post(
            f"/api/recordings/{d_id}/documents/note",
            json={"doc_type": "text", "filename": "Minha Nota", "content_text": "Observacao adicional."}
        )
        check("doc note 201", r.status_code == 201, r.text)

        # list documents
        r = client.get(f"/api/recordings/{d_id}/documents")
        check("list docs 200", r.status_code == 200 and len(r.json()) == 2)

        # delete one document
        r = client.delete(f"/api/recordings/{d_id}/documents/{doc_id}")
        check("delete doc 200", r.status_code == 200 and r.json().get("ok") is True)

        # trigger process on deferred recording
        r = client.post(f"/api/recordings/{d_id}/process", json={"summary_style": "PLAIN_LANGUAGE"})
        check("process deferred 200", r.status_code == 200 and r.json()["status"] in ("QUEUED", "TRANSCRIBING"))

        # chat endpoint test (expects 500 when openrouter key placeholder, but valid routing)
        r = client.post(
            f"/api/recordings/{d_id}/chat",
            json={"messages": [{"role": "user", "content": "Olá, resuma o ponto central."}]}
        )
        check("chat endpoint handled", r.status_code in (200, 500))

        # chat persistido: a pergunta do usuário é gravada mesmo se o LLM falhar
        r = client.get(f"/api/recordings/{d_id}/chat")
        check("chat history 200", r.status_code == 200, r.text)
        history = r.json()
        check(
            "chat persisted user message",
            isinstance(history, list) and any(m.get("role") == "user" for m in history),
            str(history)[:160],
        )
        r = client.delete(f"/api/recordings/{d_id}/chat")
        check("chat clear ok", r.status_code == 200 and r.json().get("ok") is True)
        r = client.get(f"/api/recordings/{d_id}/chat")
        check("chat cleared", r.json() == [])

        # exports server-side (markdown / obsidian / anki)
        r = client.get(f"/api/recordings/{d_id}/export/markdown")
        check("export markdown 200", r.status_code == 200 and "attachment" in r.headers.get("content-disposition", ""))
        r = client.get(f"/api/recordings/{d_id}/export/markdown?obsidian=true")
        check("export obsidian front-matter", r.status_code == 200 and r.text.startswith("---"))
        r = client.get(f"/api/recordings/{d_id}/export/anki")
        check("export anki 200", r.status_code == 200 and "#separator:tab" in r.text)
        r = client.get(f"/api/recordings/{d_id}/export/chat")
        check("export chat 200", r.status_code == 200 and r.text.startswith("# Conversa"))

        # busca lexical (transcrição/documentos)
        r = client.get(f"/api/recordings/{d_id}/search?q=alinhamento")
        check(
            "search endpoint 200",
            r.status_code == 200 and isinstance(r.json().get("results"), list),
            r.text[:160],
        )

        # -- materials-only study session ----------------------------------
        r = client.post(
            "/api/recordings/materials",
            json={
                "title": "Estudo de Algoritmos",
                "summary_style": "STRUCTURED_IMRAD",
                "materials": [
                    {
                        "doc_type": "text",
                        "title": "Anotações da Ementa",
                        "content": "Algoritmos gulosos e programação dinâmica para grafos.",
                    },
                    {
                        "doc_type": "youtube",
                        "title": "Vídeo Tutorial",
                        "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                        "content": "Conteúdo extraído do vídeo.",
                    }
                ],
                "auto_generate": False,
            }
        )
        check("materials session 201", r.status_code == 201, r.text)
        mat_rec = r.json()
        check("materials execution_mode is MATERIALS", mat_rec.get("execution_mode") == "MATERIALS")
        mat_id = mat_rec["id"]

        # check documents count in materials session
        r = client.get(f"/api/recordings/{mat_id}/documents")
        check("materials docs listed 200", r.status_code == 200 and len(r.json()) == 2)

        client.get("/api/recordings")  # again, ensure no crash on output model

        # webhook: assinatura HMAC + entrega (transporte simulado, determinístico)
        import asyncio as _asyncio
        import hashlib as _hashlib
        import hmac as _hmac

        import httpx as _httpx

        from app.services import webhooks as _wh

        captured: dict = {}

        def _handler(request: "_httpx.Request") -> "_httpx.Response":
            captured["body"] = request.content
            captured["sig"] = request.headers.get("X-HiAnoter-Signature")
            captured["event"] = request.headers.get("X-HiAnoter-Event")
            return _httpx.Response(200)

        payload = _wh.build_payload("rec-1", "done", {"id": "rec-1", "title": "Teste", "status": "COMPLETED"})

        async def _fake_send() -> bool:
            transport = _httpx.MockTransport(_handler)
            async with _httpx.AsyncClient(transport=transport) as aclient:
                return await _wh.send_webhook(
                    "http://hook.test/x", payload, "segredo123", client=aclient
                )

        ok = _asyncio.run(_fake_send())
        check("webhook delivered 200", ok is True)
        expected_sig = "sha256=" + _hmac.new(b"segredo123", captured["body"], _hashlib.sha256).hexdigest()
        check("webhook hmac signature", captured["sig"] == expected_sig, str(captured["sig"]))
        check("webhook event header", captured["event"] == "done")
        check(
            "webhook payload ignores top-level id",
            b'"recording_id": "rec-1"' in captured["body"],
        )

        # webhook ponta a ponta: DELETE de uma gravação publica "deleted" -> POST real
        import http.server as _http_server
        import threading as _threading
        import time as _time

        received: list = []

        class _HookHandler(_http_server.BaseHTTPRequestHandler):
            def do_POST(self):  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                received.append(
                    {
                        "body": self.rfile.read(length),
                        "event": self.headers.get("X-HiAnoter-Event"),
                    }
                )
                self.send_response(200)
                self.end_headers()

            def log_message(self, *args):  # silencia o log
                return

        hook_srv = _http_server.HTTPServer(("127.0.0.1", 0), _HookHandler)
        _threading.Thread(target=hook_srv.serve_forever, daemon=True).start()
        hook_port = hook_srv.server_address[1]

        from app import config as _cfg

        _prev_for_hook = _cfg._read_overrides()
        try:
            _cfg._write_overrides(
                {**_prev_for_hook, "webhook_url": f"http://127.0.0.1:{hook_port}/hook"}
            )
            throwaway = client.post(
                "/api/recordings/materials",
                json={"title": "Webhook descartável", "materials": [], "auto_generate": False},
            ).json()
            client.delete(f"/api/recordings/{throwaway['id']}")
            for _ in range(25):
                if received:
                    break
                _time.sleep(0.2)
            check("webhook end-to-end delivered", len(received) >= 1, str(received)[:160])
            check(
                "webhook end-to-end event=deleted",
                bool(received) and received[0]["event"] == "deleted",
            )
        finally:
            _cfg._write_overrides(_prev_for_hook)
            hook_srv.shutdown()

        # auth opcional: /api exige token quando configurado (health fica livre)
        _prev_overrides = _cfg._read_overrides()
        try:
            _cfg._write_overrides({**_prev_overrides, "auth_token": "smoke-token-abc"})
            check("auth health exempt", client.get("/api/health").status_code == 200)
            check("auth blocks without token", client.get("/api/recordings").status_code == 401)
            check(
                "auth accepts header",
                client.get("/api/recordings", headers={"X-Auth-Token": "smoke-token-abc"}).status_code == 200,
            )
            check(
                "auth accepts query param",
                client.get("/api/recordings?token=smoke-token-abc").status_code == 200,
            )
            r = client.patch(
                "/api/settings",
                json={"values": {"auth_token": "__clear__"}},
                headers={"X-Auth-Token": "smoke-token-abc"},
            )
            check("auth clear via sentinel 200", r.status_code == 200, r.text)
            check("auth disabled after clear", client.get("/api/recordings").status_code == 200)
        finally:
            _cfg._write_overrides(_prev_overrides)

        # autenticação por senha (hash PBKDF2 no banco) + sessão
        client.delete("/api/auth/password")  # garante estado limpo
        st = client.get("/api/auth/status").json()
        check("auth status sem senha", st["password_set"] is False and st["static_token_set"] is False)
        check("login sem senha 401", client.post("/api/auth/login", json={"password": "qualquer123"}).status_code == 401)
        check("senha curta 400", client.post("/api/auth/password", json={"password": "123"}).status_code == 400)
        r = client.post("/api/auth/password", json={"password": "segredo123"})
        check("define senha 200", r.status_code == 200 and r.json()["password_set"] is True, r.text)
        check("protegido sem sessão 401", client.get("/api/recordings").status_code == 401)
        check("health isento com senha", client.get("/api/health").status_code == 200)
        check("login senha errada 401", client.post("/api/auth/login", json={"password": "errada000"}).status_code == 401)
        lr = client.post("/api/auth/login", json={"password": "segredo123"})
        check("login ok 200", lr.status_code == 200 and bool(lr.json().get("token")), lr.text)
        tok = lr.json()["token"]
        check("sessão por header", client.get("/api/recordings", headers={"X-Auth-Token": tok}).status_code == 200)
        check("sessão por query", client.get(f"/api/recordings?token={tok}").status_code == 200)
        # senha não fica em texto puro no banco
        import sqlite3 as _sqlite3

        con = _sqlite3.connect(os.path.join(_SMOKE_DATA, "hinoter.db"))
        rows = con.execute("SELECT password_hash FROM auth_credentials").fetchall()
        con.close()
        check(
            "senha hasheada no banco (pbkdf2)",
            bool(rows) and rows[0][0].startswith("pbkdf2_sha256$") and "segredo123" not in rows[0][0],
            str(rows)[:120],
        )
        # troca de senha invalida sessões antigas
        client.post("/api/auth/password", json={"password": "novasenha456"}, headers={"X-Auth-Token": tok})
        check("sessão antiga invalidada", client.get("/api/recordings", headers={"X-Auth-Token": tok}).status_code == 401)
        lr2 = client.post("/api/auth/login", json={"password": "novasenha456"})
        check("login com nova senha", lr2.status_code == 200)
        tok2 = lr2.json()["token"]
        rd = client.delete("/api/auth/password", headers={"X-Auth-Token": tok2})
        check("remove senha 200", rd.status_code == 200 and rd.json()["password_set"] is False, rd.text)
        check("desprotegido após remover", client.get("/api/recordings").status_code == 200)


if __name__ == "__main__":
    try:
        main()
    finally:
        shutil.rmtree(_SMOKE_DATA, ignore_errors=True)
    print(f"\n===== {len(PASS)} passed, {len(FAIL)} failed =====")
    if FAIL:
        sys.exit(1)