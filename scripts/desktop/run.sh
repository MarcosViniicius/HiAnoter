#!/usr/bin/env bash
# =====================================================================
# HiAnoter · Execucao Desktop/Web no Linux e macOS
#   ./run.sh            -> atalho na raiz (instala o que faltar e abre em :8000)
#   ./run.sh dev        -> backend :8000 + Vite :5173 (hot reload)
#   ./run.sh gpu        -> compila whisper.cpp p/ GPU (Vulkan) na 1a vez
#   ./run.sh setup      -> forca reinstalacao (venv/deps/build)
# =====================================================================
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO_ROOT"

MODE="${1:-}"
PORT="${PORT:-8000}"
HOST="${HOST:-0.0.0.0}"

sink() { printf '\033[1;36m[ok]\033[0m %s\n' "$1"; }
warn() { printf '\033[33m[..]\033[0m %s\n' "$1"; }
fail() { printf '\033[31m[ER]\033[0m %s\n' "$1" >&2; exit 1; }

hash_file() {
  if command -v md5sum >/dev/null 2>&1; then
    md5sum < "$1" | cut -d' ' -f1
  elif command -v md5 >/dev/null 2>&1; then
    md5 -q "$1"
  else
    python3 -c "import hashlib,sys; print(hashlib.md5(open(sys.argv[1],'rb').read()).hexdigest())" "$1"
  fi
}

# 0) Pre-requisitos
for tool in python3 node npm ffmpeg; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    fail "$tool nao encontrado. Instale-o e rode de novo. (macOS: brew install $tool)"
  fi
done
sink "Pre-requisitos ok (python3, node, npm, ffmpeg)"

# 1) venv
PY=".venv/bin/python3"
if [ ! -x "$PY" ]; then
  sink "Criando ambiente virtual Python (.venv)..."
  python3 -m venv .venv
fi

# 2) Dependencias do backend
MARK=".venv/.hinoter-deps"
REQ_HASH="$(hash_file backend/requirements.txt):$(hash_file backend/requirements-core.txt):$(hash_file backend/requirements-desktop.txt)"
if [ "$MODE" = "setup" ] || [ ! -f "$MARK" ] || [ "$(cat "$MARK" 2>/dev/null || true)" != "$REQ_HASH" ]; then
  sink "Instalando dependencias do backend (pode demorar)..."
  "$PY" -m pip install -q --upgrade pip
  "$PY" -m pip install -q -r backend/requirements.txt
  printf '%s' "$REQ_HASH" > "$MARK"
fi

if [ ! -f backend/.env ]; then
  cp backend/.env.example backend/.env
  warn "backend/.env criado. Preencha OPENROUTER_API_KEY e NOTION_* (opcional) ou configure pela interface."
fi

# 3) Frontend
if [ "$MODE" = "setup" ] || [ ! -f frontend/dist/index.html ]; then
  sink "Compilando o frontend..."
  ( cd frontend && npm install --no-audit --no-fund >/dev/null && npm run build )
fi

# 4) GPU (opcional)
if [ "$MODE" = "gpu" ] && [ ! -f .venv/.vk-built ]; then
  sink "Compilando whisper.cpp p/ GPU (Vulkan)... demora um pouco."
  bash "$REPO_ROOT/scripts/desktop/build-whisper-cpp.sh" vulkan && touch .venv/.vk-built || warn "Build do Vulkan falhou; seguindo em CPU"
fi

# 5) Execucao
if [ "$MODE" = "dev" ]; then
  sink "DEV: backend :$PORT + Vite :5173 ($HOST)"
  ( cd backend && ../.venv/bin/python3 -m uvicorn app.main:app --host "$HOST" --port "$PORT" --reload ) &
  BE=$!
  trap 'kill $BE 2>/dev/null || true' EXIT
  ( cd frontend && npm run dev )
  exit 0
fi

sink "HiAnoter rodando em http://${HOST}:${PORT}  (Ctrl+C para parar)"
( cd backend && ../.venv/bin/python3 -m uvicorn app.main:app --host "$HOST" --port "$PORT" )
