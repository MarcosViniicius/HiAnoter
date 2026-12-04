"""HiAnoter backend package."""

from __future__ import annotations

from pathlib import Path


def _read_version() -> str:
    here = Path(__file__).resolve()
    candidates = [
        here.parent / "VERSION",      # Android embarcado (copiado pelo Gradle)
        here.parents[2] / "VERSION",  # Raiz do repositorio (Desktop/Web)
    ]
    for path in candidates:
        try:
            value = path.read_text(encoding="utf-8").strip()
            if value:
                return value
        except OSError:
            continue
    return "3.0.0"


__version__ = _read_version()
