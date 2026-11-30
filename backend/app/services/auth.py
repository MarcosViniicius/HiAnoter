"""Autenticação por senha (hash no banco) + tokens de sessão.

- A senha é guardada como hash PBKDF2-HMAC-SHA256 (nunca em texto puro),
  na tabela `auth_credentials` do SQLite.
- O login valida a senha e emite um *token de sessão* determinístico
  (HMAC da chave-máquina sobre o hash da senha). Trocar a senha invalida
  automaticamente as sessões antigas.
- O token de API estático (setting `auth_token`) continua válido em paralelo.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import logging
import os
import time
from typing import Optional

from ..database import async_session
from ..models import AuthCredential
from .crypto import get_master_key

logger = logging.getLogger("hinoter.auth")

CREDENTIAL_ID = "password"
PBKDF2_ITERATIONS = 200_000
MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 256
# O hash fica em cache por 30s para não consultar o banco a cada request.
# O TTL também faz uma remoção externa (recuperação) valer sem reiniciar o servidor.
CACHE_TTL_SECONDS = 30.0

_lock = asyncio.Lock()
_hash_cache: Optional[str] = None
_cache_loaded = False
_cache_at: float = 0.0


# ---------------------------------------------------------------- password hashing

def validate_password(password: str | None) -> str:
    """Valida a política mínima (>= 8 caracteres). Retorna a senha normalizada."""
    if password is None:
        raise ValueError("Informe uma senha.")
    pw = password  # não faz strip: espaços podem ser intencionais
    if len(pw) < MIN_PASSWORD_LENGTH:
        raise ValueError(f"A senha deve ter pelo menos {MIN_PASSWORD_LENGTH} caracteres.")
    if len(pw) > MAX_PASSWORD_LENGTH:
        raise ValueError(f"A senha deve ter no máximo {MAX_PASSWORD_LENGTH} caracteres.")
    return pw


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return (
        f"pbkdf2_sha256${PBKDF2_ITERATIONS}$"
        f"{base64.b64encode(salt).decode('ascii')}$"
        f"{base64.b64encode(derived).decode('ascii')}"
    )


def verify_password(password: str, stored: str) -> bool:
    """Verifica a senha contra o hash armazenado (comparação em tempo constante)."""
    try:
        algo, iter_s, salt_b64, hash_b64 = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iter_s)
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(hash_b64)
    except (ValueError, TypeError):
        return False
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(derived, expected)


# ---------------------------------------------------------------- session tokens

def _session_token_for(password_hash: str) -> str:
    mac = hmac.new(get_master_key(), f"session:{password_hash}".encode("utf-8"), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).decode("ascii").rstrip("=")


# ---------------------------------------------------------------- cache + DB

def _set_cache(password_hash: Optional[str]) -> None:
    global _hash_cache, _cache_loaded, _cache_at
    _hash_cache = password_hash
    _cache_loaded = True
    _cache_at = time.time()


def _cache_fresh() -> bool:
    return _cache_loaded and (time.time() - _cache_at) < CACHE_TTL_SECONDS


async def _load_cache() -> Optional[str]:
    global _hash_cache, _cache_loaded
    if _cache_fresh():
        return _hash_cache
    async with _lock:
        if _cache_fresh():
            return _hash_cache
        value: Optional[str] = None
        try:
            async with async_session() as db:
                row = await db.get(AuthCredential, CREDENTIAL_ID)
                value = row.password_hash if row else None
        except Exception as exc:  # noqa: BLE001
            logger.warning("[auth] não foi possível ler a credencial: %s", exc)
            return None  # não cacheia erro (tenta de novo depois)
        _set_cache(value)
        return value


async def password_is_set() -> bool:
    return bool(await _load_cache())


async def set_password(password: str) -> None:
    pw = validate_password(password)
    new_hash = hash_password(pw)
    async with async_session() as db:
        row = await db.get(AuthCredential, CREDENTIAL_ID)
        if row is None:
            row = AuthCredential(id=CREDENTIAL_ID, password_hash=new_hash, iterations=PBKDF2_ITERATIONS)
            db.add(row)
        else:
            row.password_hash = new_hash
            row.iterations = PBKDF2_ITERATIONS
        await db.commit()
    _set_cache(new_hash)
    logger.info("[auth] senha de acesso definida/alterada")


async def clear_password() -> None:
    async with async_session() as db:
        row = await db.get(AuthCredential, CREDENTIAL_ID)
        if row is not None:
            await db.delete(row)
            await db.commit()
    _set_cache(None)
    logger.info("[auth] senha de acesso removida")


async def verify_login(password: str | None) -> Optional[str]:
    """Verifica a senha e devolve o token de sessão (ou None se inválida)."""
    stored = await _load_cache()
    if not stored or not password:
        return None
    if not verify_password(password, stored):
        return None
    return _session_token_for(stored)


async def verify_session_token(token: str | None) -> bool:
    """Valida um token de sessão emitido por `verify_login`."""
    if not token:
        return False
    stored = await _load_cache()
    if not stored:
        return False
    return hmac.compare_digest(token, _session_token_for(stored))


async def warm_cache() -> None:
    """Carrega a credencial no boot (evita I/O no primeiro request)."""
    global _cache_loaded
    _cache_loaded = False
    await _load_cache()
