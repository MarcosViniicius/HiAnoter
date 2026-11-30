"""Rotas de autenticação: status, login por senha e gestão da credencial."""

from __future__ import annotations

import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from ..config import get_settings, is_real_secret
from ..services import auth

logger = logging.getLogger("hinoter.auth.routes")

router = APIRouter(prefix="/api/auth", tags=["auth"])


class AuthStatusResponse(BaseModel):
    enabled: bool  # qualquer proteção ativa (senha ou token)
    password_set: bool
    static_token_set: bool


class LoginRequest(BaseModel):
    password: str


class LoginResponse(BaseModel):
    token: str


class PasswordRequest(BaseModel):
    password: str


@router.get("/status", response_model=AuthStatusResponse)
async def auth_status() -> AuthStatusResponse:
    static_token = (get_settings().auth_token or "").strip()
    static_set = bool(static_token and is_real_secret(static_token))
    password_set = await auth.password_is_set()
    return AuthStatusResponse(
        enabled=static_set or password_set,
        password_set=password_set,
        static_token_set=static_set,
    )


@router.post("/login", response_model=LoginResponse)
async def login(payload: LoginRequest) -> LoginResponse:
    token = await auth.verify_login(payload.password)
    if not token:
        raise HTTPException(
            status_code=401,
            detail="Senha incorreta." if await auth.password_is_set() else "Nenhuma senha de acesso configurada.",
        )
    return LoginResponse(token=token)


@router.post("/password", response_model=AuthStatusResponse)
async def set_password(payload: PasswordRequest) -> AuthStatusResponse:
    try:
        await auth.set_password(payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    static_token = (get_settings().auth_token or "").strip()
    return AuthStatusResponse(
        enabled=True,
        password_set=True,
        static_token_set=bool(static_token and is_real_secret(static_token)),
    )


@router.delete("/password", response_model=AuthStatusResponse)
async def remove_password() -> AuthStatusResponse:
    await auth.clear_password()
    static_token = (get_settings().auth_token or "").strip()
    static_set = bool(static_token and is_real_secret(static_token))
    return AuthStatusResponse(
        enabled=static_set,
        password_set=False,
        static_token_set=static_set,
    )
