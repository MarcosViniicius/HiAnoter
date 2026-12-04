#!/usr/bin/env bash
# =====================================================================
# build-whisper-cpp.sh - Recompila pywhispercpp com backend GPU (Linux/macOS)
#   - AMD/Intel no Linux: GGML_VULKAN=ON (ou GGML_HIP=ON p/ ROCm AMD)
#   - NVIDIA: GGML_CUDA=ON (opcional; faster-whisper ja cobre NVIDIA)
#   - macOS Apple Silicon: wheel ja usa Metal - nada a recompilar
#
# Uso:
#   ./scripts/desktop/build-whisper-cpp.sh [vulkan|cuda|rocm]
# =====================================================================
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO_ROOT"

say() { printf '\033[1;36m== %s ==\033[0m\n' "$1"; }

say "Build whisper.cpp (GPU) para HiAnoter"

PY=".venv/bin/python3"
if [ ! -x "$PY" ]; then
  echo "venv ausente; rode ./scripts/desktop/setup.sh primeiro" >&2
  exit 1
fi

BACKEND="${1:-vulkan}"

if [ "$(uname -s)" = "Darwin" ]; then
  say "macOS: wheel do pywhispercpp ja usa Metal. Nada a recompilar."
  exit 0
fi

case "$BACKEND" in
  vulkan)
    say "Verificando deps Vulkan (precisa de vulkan headers + glslc)..."
    command -v cmake >/dev/null || { say "cmake ausente"; exit 1; }
    export GGML_VULKAN=ON
    ;;
  cuda)
    export GGML_CUDA=ON
    ;;
  rocm)
    export GGML_HIP=ON
    ;;
  *)
    echo "Opcao invalida: use vulkan, cuda ou rocm" >&2
    exit 1
    ;;
esac

say "Recompilando pywhispercpp com GGML_${BACKEND^^}..."
export CMAKE_ARGS="-DGGML_VULKAN=${GGML_VULKAN:-OFF} -DGGML_CUDA=${GGML_CUDA:-OFF} -DGGML_HIP=${GGML_HIP:-OFF}"
"$PY" -m pip install --force-reinstall --no-cache-dir pywhispercpp

printf '\033[1;32m\n[OK] O /api/health deve reportar whisper.cpp/%s com sua GPU.\033[0m\n' "$BACKEND"
