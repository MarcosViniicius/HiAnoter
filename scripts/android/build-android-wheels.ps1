# Compila o wheel Android do pydantic-core via Docker (ver build-android-wheels.sh).
#
# O greenlet NAO e compilado aqui: o repositorio do Chaquopy ja fornece o wheel
# cp313 alinhado a 16 KB. Apenas o pydantic-core nao tem build oficial para Android.
#
# Uso:
#   .\scripts\android\build-android-wheels.ps1
#   .\scripts\android\build-android-wheels.ps1 -Specs "pydantic-core==2.33.2"
param(
    [string[]]$Specs = @("pydantic-core==2.33.2"),
    [string]$PythonVersion = "3.13"
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$repoPath = $repoRoot -replace '\\', '/'

Write-Host "==> Construindo wheels Android: $($Specs -join ', ') (Python $PythonVersion)"

$specsArg = ($Specs | ForEach-Object { "'$_'" }) -join ' '
docker run --rm `
    -v "${repoPath}:/work" `
    -v "hianoter-android-sdk:/opt/android-sdk" `
    -v "hianoter-rustup-cargo:/root/.cargo" `
    -v "hianoter-rustup:/root/.rustup" `
    -v "hianoter-cibw:/opt/cibw" `
    -e "PY_VER=$PythonVersion" `
    -e "OUT_DIR=/work/frontend/android/app/python-wheels" `
    -w /work `
    ubuntu:24.04 `
    bash -c "bash /work/scripts/android/build-android-wheels.sh $specsArg"

if ($LASTEXITCODE -ne 0) {
    Write-Error "Falha ao compilar os wheels Android."
}
Write-Host "==> Wheels em frontend/android/app/python-wheels/"
