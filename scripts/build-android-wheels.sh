#!/usr/bin/env bash
# =============================================================================
# Compila wheels Android (cp313, arm64_v8a + x86_64) de dependências nativas que
# não possuem build oficial para Android:
#   - pydantic-core (Rust)  → exigido pelo pydantic v2
#   - greenlet (C)          → exigido pelo SQLAlchemy assíncrono
#
# Usa cibuildwheel + NDK + Rust dentro de um container Linux. Os wheels saem em
# frontend/android/python-wheels/ e são consumidos pelo bloco pip do Chaquopy.
#
# Uso (dentro do container): bash build-android-wheels.sh <spec> [<spec> ...]
#   ex.: bash build-android-wheels.sh pydantic-core==2.33.2 greenlet==3.1.1
# =============================================================================
set -euo pipefail

if [ "$#" -eq 0 ]; then
    set -- "pydantic-core==2.33.2"
fi

PY_VER="${PY_VER:-3.13}"
OUT_DIR="${OUT_DIR:-/work/frontend/android/python-wheels}"
API_LEVEL="${ANDROID_API_LEVEL:-24}"

echo "==> Instalando dependências do sistema"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
    python3 python3-venv python3-dev python3-pip curl unzip git ca-certificates \
    build-essential pkg-config openjdk-21-jdk-headless >/dev/null

echo "==> Preparando Android SDK cmdline-tools"
export ANDROID_HOME=/opt/android-sdk
export ANDROID_SDK_ROOT="$ANDROID_HOME"
if [ ! -d "$ANDROID_HOME/cmdline-tools/latest/bin" ]; then
    mkdir -p "$ANDROID_HOME/cmdline-tools"
    curl -sSL -o /tmp/cmdline.zip \
        "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip"
    unzip -q /tmp/cmdline.zip -d "$ANDROID_HOME/cmdline-tools"
    mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
fi
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
yes | sdkmanager --licenses >/dev/null 2>&1 || true
sdkmanager "platform-tools" "platforms;android-36" >/dev/null

echo "==> Instalando Rust + targets Android"
if ! command -v rustup >/dev/null 2>&1; then
    curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable >/dev/null
fi
# shellcheck disable=SC1091
source "$HOME/.cargo/env"
rustup target add aarch64-linux-android x86_64-linux-android >/dev/null

echo "==> Instalando cibuildwheel"
if [ ! -f /opt/cibw/bin/activate ]; then
    python3 -m venv /opt/cibw
fi
# shellcheck disable=SC1091
source /opt/cibw/bin/activate
pip install -q --upgrade pip cibuildwheel >/dev/null

mkdir -p /build/sdists /build/wheels "$OUT_DIR"

for SPEC in "$@"; do
    PKG="${SPEC%%==*}"
    echo ""
    echo "=================== Compilando $SPEC ==================="
    rm -rf "/build/src-$PKG" && mkdir -p "/build/src-$PKG"
    python3 -m pip download --no-deps --no-binary=:all: --dest /build/sdists "$SPEC" >/dev/null
    SDIST="$(find /build/sdists -name "${PKG//-/_}-*.tar.gz" -o -name "${PKG//-/_}-*.zip" | head -n 1)"
    if [ -z "$SDIST" ]; then
        echo "ERRO: sdist de $SPEC não encontrado"
        exit 1
    fi
    case "$SDIST" in
        *.tar.gz) tar -xzf "$SDIST" -C "/build/src-$PKG" --strip-components=1 ;;
        *.zip)    unzip -q "$SDIST" -d "/build/src-$PKG" && mv "/build/src-$PKG"/*/* "/build/src-$PKG/" 2>/dev/null || true ;;
    esac

    cd "/build/src-$PKG"
    export CIBW_TEST_SKIP='*'
    export CIBW_BUILD_FRONTEND=build
    export CIBW_BUILD="cp${PY_VER//./}-*"
    export CIBW_ARCHS_ANDROID="arm64_v8a x86_64"
    export ANDROID_API_LEVEL="$API_LEVEL"
    # Alinhamento de 16 KB (requisito do Google Play para apps com código nativo).
    # Atenção: CIBW_ENVIRONMENT separa variáveis por ESPAÇO — use a forma
    # "-Clink-arg=..." (sem espaço) para o RUSTFLAGS.
    export CIBW_ENVIRONMENT="LDFLAGS=-Wl,-z,max-page-size=16384 RUSTFLAGS=-Clink-arg=-Wl,-z,max-page-size=16384"

    cibuildwheel --platform android --output-dir /build/wheels "$PWD"
done

echo ""
echo "==> Copiando wheels para $OUT_DIR"
cp -v /build/wheels/*.whl "$OUT_DIR/"
ls -la "$OUT_DIR"
