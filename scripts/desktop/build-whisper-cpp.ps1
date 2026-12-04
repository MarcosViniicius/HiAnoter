# =====================================================================
# build-whisper-cpp.ps1 - Recompila pywhispercpp com backend GPU (Windows)
#   - AMD/Intel no Windows: backend Vulkan (GGML_VULKAN=ON)
#   - NVIDIA: opcional (faster-whisper ja cobre NVIDIA via CUDA)
#
# Pre-requisitos: cmake + MSVC Build Tools + Vulkan SDK.
# Uso:
#   .\scripts\desktop\build-whisper-cpp.ps1
#   .\scripts\desktop\build-whisper-cpp.ps1 -SkipToolchainCheck
# =====================================================================
param(
    [switch]$SkipToolchainCheck
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $repoRoot

function Have { param($Name) [bool](Get-Command $Name -ErrorAction SilentlyContinue) }
function Msg  { param($Text) Write-Host "== $Text ==" -ForegroundColor Cyan }

Msg "Build whisper.cpp (GPU Vulkan) para HiAnoter"

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Error "Ambiente virtual .venv ausente. Execute .\scripts\desktop\setup.ps1 primeiro."
}

if (-not $SkipToolchainCheck) {
    if (-not (Have cmake)) {
        Msg "Instalando CMake via winget..."
        winget install Kitware.CMake --accept-source-agreements --accept-package-agreements --silent --disable-interactivity
    }
    if (-not (Test-Path 'C:\VulkanSDK')) {
        Msg "Instalando Vulkan SDK (KhronosGroup.VulkanSDK, ~1GB)..."
        winget install KhronosGroup.VulkanSDK --accept-source-agreements --accept-package-agreements --silent --disable-interactivity
    }
    $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
    $hasMSVC = (Test-Path $vswhere) -and (& $vswhere -latest -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
    if (-not $hasMSVC) {
        Msg "Instalando MSVC Build Tools (VCTools)..."
        winget install Microsoft.VisualStudio.2022.BuildTools --override '--wait --quiet --add Microsoft.VisualStudio.Workload.VCTools --add Microsoft.VisualStudio.Component.VC.CMake.Project' --silent --disable-interactivity
        if ($LASTEXITCODE -ne 0) {
            Write-Error "Falha ao instalar Build Tools. Instale manualmente ou use -SkipToolchainCheck."
        }
    }
}

Msg "Recompilando pywhispercpp com Vulkan (pode demorar)..."
$env:CMAKE_ARGS = "-DGGML_VULKAN=ON"
& ".venv\Scripts\python.exe" -m pip install --force-reinstall --no-cache-dir pywhispercpp
if ($LASTEXITCODE -ne 0) { Write-Error "Falha no pip install." }

Write-Host ""
Write-Host "[OK] Agora rode .\run.bat - o /api/health deve reportar whisper.cpp/vulkan com sua GPU AMD/Intel." -ForegroundColor Green
