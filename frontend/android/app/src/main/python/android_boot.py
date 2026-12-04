"""Bootstrap do backend HiAnoter dentro do app Android (Chaquopy).

Chamado pelo MainActivity em uma thread dedicada:
1. Configura variáveis de ambiente (diretório de dados = armazenamento interno do app).
2. Sobe o FastAPI/uvicorn em 127.0.0.1:8765 (porta fixa compartilhada com o frontend).
"""

from __future__ import annotations

import os
import threading
import traceback

PORT = 8765

_started = False
_lock = threading.Lock()


def start(files_dir: str, sponsored_api_url: str = "", sponsored_api_key: str = "") -> None:
    """Inicia o servidor embarcado. Idempotente e à prova de re-chamadas."""
    global _started
    with _lock:
        if _started:
            return
        _started = True

    try:
        data_dir = os.path.join(files_dir, "hianoter-data")
        os.environ["HIANOTER_ANDROID"] = "1"
        if sponsored_api_url:
            os.environ["SPONSORED_API_URL"] = sponsored_api_url
        if sponsored_api_key:
            os.environ["HIANOTER_ANDROID_OPENROUTER_API_KEY"] = sponsored_api_key
        os.environ["DATA_DIR"] = data_dir
        os.environ["PYTHONUNBUFFERED"] = "1"
        # Sem GPU no Android: fixa CPU e deixa o device.py escolher o motor nativo.
        os.environ.setdefault("WHISPER_DEVICE", "cpu")
        # Modelo padrão quantizado amigável para celular (~190 MB; pode ser trocado em Configurações).
        os.environ.setdefault("WHISPER_MODEL", "small-q5_1")
        # Arquivos temporários sempre dentro do armazenamento do app.
        tmp_dir = os.path.join(data_dir, "tmp")
        os.environ.setdefault("TMPDIR", tmp_dir)
        os.environ.setdefault("TEMP", tmp_dir)
        os.environ.setdefault("TMP", tmp_dir)
        os.makedirs(tmp_dir, exist_ok=True)
        os.makedirs(data_dir, exist_ok=True)
        for sub in ("uploads", "audio", "documents", "models"):
            os.makedirs(os.path.join(data_dir, sub), exist_ok=True)

        print(f"[hinoter] DATA_DIR={data_dir}", flush=True)

        thread = threading.Thread(target=_serve, name="hinoter-uvicorn", daemon=True)
        thread.start()
    except Exception:  # noqa: BLE001
        print("[hinoter] falha ao iniciar o backend embarcado:", flush=True)
        traceback.print_exc()


def _serve() -> None:
    try:
        import uvicorn

        from app.main import app

        config = uvicorn.Config(
            app,
            host="127.0.0.1",
            port=PORT,
            log_level="info",
            access_log=False,
            loop="asyncio",
            http="h11",
        )
        server = uvicorn.Server(config)
        print(f"[hinoter] backend embarcado em http://127.0.0.1:{PORT}", flush=True)
        server.run()
    except Exception:  # noqa: BLE001
        print("[hinoter] erro fatal no servidor embarcado:", flush=True)
        traceback.print_exc()
