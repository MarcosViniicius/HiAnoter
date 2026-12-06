import asyncio
import hmac
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import __version__, device as device_mod
from .config import get_settings, is_real_secret
from .database import init_db
from .events import hub
from .pipeline import recover_stale_recordings
from .queue import queue
from .routes import auth as auth_router
from .routes import backup as backup_router
from .routes import freellmapi as freellmapi_router
from .routes import health as health_router
from .routes import library as library_router
from .routes import recordings as recordings_router
from .routes import settings as settings_router
from .routes import storage as storage_router
from .services import auth as auth_service
from .services import storage as storage_service

logger = logging.getLogger("hinoter.main")

FRONTEND_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"

MODEL_EVICTION_INTERVAL_SECONDS = 24 * 3600


async def _model_eviction_loop() -> None:
    """Remove periodicamente modelos de IA sem uso (mantém os usados)."""
    from .services import model_cache

    while True:
        try:
            result = await model_cache.evict_unused()
            if result.get("removed"):
                logger.info(
                    "[models] %d modelo(s) sem uso removido(s), %.1f MB liberados",
                    len(result["removed"]),
                    result["freed_bytes"] / 1_048_576,
                )
        except Exception:  # noqa: BLE001
            logger.exception("[models] falha na limpeza de modelos")
        await asyncio.sleep(MODEL_EVICTION_INTERVAL_SECONDS)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    settings.ensure_dirs()
    await init_db()
    pending_ids = await recover_stale_recordings()
    from .services.audio_preprocessing import clean_cache
    await asyncio.to_thread(clean_cache, settings.data_path)
    from .services.freellmapi_router import router_service as freellmapi_service
    freellmapi_service.sync_with_settings(settings)

    hub.bind_loop(asyncio.get_running_loop())
    await auth_service.warm_cache()
    device = device_mod.resolve_device(settings)
    device_mod.set_current(device)
    logger.info(
        "[device] modo ativo: %s (compute_type=%s) | gpu=%s",
        device.device,
        device.compute_type,
        device.gpu_name or "nenhuma",
    )

    await queue.start()
    eviction_task = asyncio.create_task(_model_eviction_loop())
    automatic_compaction_task = asyncio.create_task(storage_service.automatic_compaction_loop())
    for _rid in pending_ids:
        queue.enqueue(_rid)
    if pending_ids:
        logger.info("[startup] %d job(s) restaurado(s) da fila persistente", len(pending_ids))
    logger.info("[startup] HiAnoter-Lite v%s pronto em 0.0.0.0:8000 (acessível na rede local)", __version__)
    try:
        yield
    finally:
        freellmapi_service.deactivate()
        eviction_task.cancel()
        automatic_compaction_task.cancel()
        await asyncio.gather(eviction_task, automatic_compaction_task, return_exceptions=True)
        try:
            await queue.stop()
        except asyncio.CancelledError:
            # estamos sendo cancelados (Ctrl+C): encerra o worker sem espera.
            queue.cancel_worker_now()
        except asyncio.TimeoutError:
            queue.cancel_worker_now()
        logger.info("[shutdown] HiAnoter-Lite encerrado")


app = FastAPI(
    title="HiAnoter-Lite",
    version=__version__,
    description="Transcrição local (faster-whisper) + resumo via OpenRouter + export para Notion.",
    lifespan=lifespan,
)

# Origens do app Android (Capacitor WebView) + extras configuráveis via env.
_CAPACITOR_ORIGINS = ["https://localhost", "http://localhost", "capacitor://localhost"]
_CORS_EXTRA_ORIGINS = [
    o.strip() for o in (os.getenv("CORS_EXTRA_ORIGINS") or "").split(",") if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        *_CAPACITOR_ORIGINS,
        *_CORS_EXTRA_ORIGINS,
    ],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health_router.router)
app.include_router(auth_router.router)
app.include_router(freellmapi_router.router)
app.include_router(recordings_router.router)
app.include_router(library_router.router)
app.include_router(settings_router.router)
app.include_router(backup_router.router)
app.include_router(storage_router.router)


# Proteção de acesso: senha (banco) e/ou token de API estático.
# /api/health e as rotas /api/auth (status/login) ficam livres.
_AUTH_EXEMPT_PATHS = {"/api/health", "/api/auth/status", "/api/auth/login"}


@app.middleware("http")
async def _auth_middleware(request: Request, call_next):
    path = request.url.path
    if not path.startswith("/api/") or path in _AUTH_EXEMPT_PATHS or request.method == "OPTIONS":
        return await call_next(request)

    static_token = (get_settings().auth_token or "").strip()
    static_enabled = bool(static_token and is_real_secret(static_token))
    password_enabled = await auth_service.password_is_set()
    if not static_enabled and not password_enabled:
        return await call_next(request)

    auth_header = request.headers.get("authorization") or ""
    provided = auth_header[7:].strip() if auth_header.lower().startswith("bearer ") else ""
    provided = (
        provided
        or (request.headers.get("x-auth-token") or "").strip()
        or (request.query_params.get("token") or "").strip()
    )
    if provided:
        if static_enabled and hmac.compare_digest(provided, static_token):
            return await call_next(request)
        if password_enabled and await auth_service.verify_session_token(provided):
            return await call_next(request)

    return JSONResponse(
        status_code=401,
        content={"detail": "Acesso não autorizado. Informe a senha de acesso ou o token."},
    )


# Serve the built frontend (optional; dev uses Vite on :5173).
if FRONTEND_DIST.exists():
    # Vite gera nomes com hash: assets podem ficar em cache; index.html é revalidado.
    ASSET_NO_CACHE_HEADERS = {
        "Cache-Control": "public, max-age=31536000, immutable",
    }

    @app.get("/assets/{asset_path:path}", include_in_schema=False)
    async def _serve_asset(asset_path: str):
        candidate = (FRONTEND_DIST / "assets" / asset_path).resolve()
        assets_dir = (FRONTEND_DIST / "assets").resolve()
        if candidate.is_file() and candidate.is_relative_to(assets_dir):
            suffix = candidate.suffix.lower()
            if suffix in (".js", ".css", ".html"):
                return FileResponse(candidate, headers=ASSET_NO_CACHE_HEADERS)
            return FileResponse(candidate)
        from fastapi import HTTPException as _HTTPException
        raise _HTTPException(status_code=404)
    for extra in ("favicon.ico", "logo.svg", "manifest.json", "site.webmanifest"):
        if (FRONTEND_DIST / extra).exists():

            @app.get(f"/{extra}", include_in_schema=False)
            async def _static_extra(_file: str = extra):
                return FileResponse(FRONTEND_DIST / _file)

    NO_CACHE_HEADERS = {
        "Cache-Control": "no-cache, no-store, must-revalidate",
        "Pragma": "no-cache",
        "Expires": "0",
    }

    @app.get("/{full_path:path}", include_in_schema=False)
    async def _spa_fallback(full_path: str):
        candidate = (FRONTEND_DIST / full_path).resolve()
        if candidate.is_file() and candidate.is_relative_to(FRONTEND_DIST.resolve()):
            if candidate.name == "index.html":
                return FileResponse(candidate, headers=NO_CACHE_HEADERS)
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html", headers=NO_CACHE_HEADERS)
