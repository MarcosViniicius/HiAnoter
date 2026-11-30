"""Recuperação de acesso (caso você esqueça a senha).

Uso (a partir da raiz do projeto):
    .venv\\Scripts\\python.exe backend/reset_auth.py        # Windows
    .venv/bin/python3 backend/reset_auth.py                # Linux/macOS

Remove a senha de acesso (tabela `auth_credentials`) e, se existir, o
token de API das configurações. Depois disso o painel volta a abrir direto.

Não toca em gravações, transcrições ou resumos.
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

# Permite rodar de qualquer diretório (importa o pacote `app`).
sys.path.insert(0, str(Path(__file__).resolve().parent))

from app.config import _read_overrides, _write_overrides, get_settings  # noqa: E402
from app.services import auth  # noqa: E402


async def main() -> None:
    s = get_settings()
    print(f"[reset] DATA_DIR : {s.data_path}")
    print(f"[reset] banco    : {s.resolved_database_url}")

    was_set = await auth.password_is_set()
    await auth.clear_password()
    print("[reset] senha de acesso removida." if was_set else "[reset] não havia senha definida.")

    overrides = _read_overrides()
    if overrides.get("auth_token"):
        overrides.pop("auth_token", None)
        _write_overrides(overrides)
        print("[reset] token de API removido das configurações.")

    print("[reset] pronto — o painel abre sem senha (efeito imediato, no máximo 30s se o servidor estiver rodando).")


if __name__ == "__main__":
    asyncio.run(main())
