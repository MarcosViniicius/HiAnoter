# =====================================================================
# HiAnoter · Execucao Desktop/Web no Windows
#   .\run.bat                                   -> atalho na raiz
#   .\scripts\desktop\run.ps1                   -> instala o que faltar e abre em :8000
#   .\scripts\desktop\run.ps1 -Dev              -> backend :8000 + Vite :5173 (hot reload)
#   .\scripts\desktop\run.ps1 -Gpu              -> compila whisper.cpp Vulkan na 1a vez
#   .\scripts\desktop\run.ps1 -Setup            -> forca reinstalacao (venv/deps/build)
#   .\scripts\desktop\run.ps1 -NoBrowser -Port 8000
# =====================================================================
param(
    [switch]$Dev,
    [switch]$Gpu,
    [switch]$Setup,
    [switch]$NoBrowser,
    [string]$HostAddress = "0.0.0.0",
    [int]$Port = 8000
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $repoRoot

function Have-Tool { param($Name) [bool](Get-Command $Name -ErrorAction SilentlyContinue) }
function Refresh-Path {
    $env:PATH = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
                [Environment]::GetEnvironmentVariable("Path", "User")
}

# 0) Pre-requisitos + instalacao automatica via winget quando possivel
Refresh-Path
if (-not (Have-Tool python)) {
    if (Have-Tool winget) {
        Write-Host "[ok] Python ausente; instalando via winget..." -ForegroundColor Yellow
        winget install --id Python.Python.3.12 -e --silent --accept-source-agreements --accept-package-agreements --disable-interactivity
        Refresh-Path
    } else {
        Write-Host "[ER] Python 3.11+ necessario. Instale em https://python.org e rode de novo." -ForegroundColor Red
        exit 1
    }
}
if (-not (Have-Tool node)) {
    if (Have-Tool winget) {
        Write-Host "[ok] Node.js ausente; instalando via winget..." -ForegroundColor Yellow
        winget install --id OpenJS.NodeJS.LTS -e --silent --accept-source-agreements --accept-package-agreements --disable-interactivity
        Refresh-Path
    } else {
        Write-Host "[ER] Node 18+ necessario. Instale em https://nodejs.org e rode de novo." -ForegroundColor Red
        exit 1
    }
}
if (-not (Have-Tool ffmpeg)) {
    if (Have-Tool winget) {
        Write-Host "[ok] ffmpeg ausente; instalando via winget..." -ForegroundColor Yellow
        winget install --id Gyan.FFmpeg -e --silent --accept-source-agreements --accept-package-agreements --disable-interactivity | Out-Null
        Refresh-Path
    } else {
        Write-Host "[..] ffmpeg nao encontrado. Instale com choco ou gyan.dev." -ForegroundColor Yellow
    }
}
if (-not (Have-Tool ffmpeg)) {
    $g = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Gyan.FFmpeg*\ffmpeg-*\bin" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($g) { $env:PATH = "$($g.FullName);$env:PATH" }
}

# 1) Ambiente virtual Python (.venv)
if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Host "[ok] Criando ambiente virtual Python..." -ForegroundColor Yellow
    python -m venv .venv
}
$py = Join-Path $repoRoot ".venv\Scripts\python.exe"

# 2) Dependencias do backend (cache por hash de requirements.txt)
$marker = ".venv\.hinoter-deps"
$reqFiles = @("backend\requirements.txt", "backend\requirements-core.txt", "backend\requirements-desktop.txt") | Where-Object { Test-Path $_ }
$reqHash = ($reqFiles | ForEach-Object { (Get-FileHash $_ -Algorithm MD5).Hash }) -join ":"
$currentHash = ""
if (Test-Path $marker) {
    $currentHash = (Get-Content $marker -Raw -ErrorAction SilentlyContinue).Trim()
}
$needInstall = $Setup -or (-not (Test-Path $marker)) -or ($currentHash -ne $reqHash)
if ($needInstall) {
    Write-Host "[ok] Instalando dependencias do backend (pode demorar)..." -ForegroundColor Yellow
    & $py -m pip install -q --upgrade pip
    & $py -m pip install -q -r "backend\requirements.txt"
    if ($LASTEXITCODE -ne 0) { Write-Host "[ER] Falha ao instalar dependencias." -ForegroundColor Red; exit 1 }
    Set-Content -Path $marker -Value $reqHash
}
if (-not (Test-Path "backend\.env")) {
    Copy-Item "backend\.env.example" "backend\.env"
    Write-Host ""
    Write-Host "====================================================================================" -ForegroundColor Cyan
    Write-Host " 1o passo: abra backend\.env e preencha (opcional) suas chaves reais:" -ForegroundColor White
    Write-Host "    OPENROUTER_API_KEY=sk-or-v1-...   (resumos e transcricao em nuvem)" -ForegroundColor Gray
    Write-Host "    NOTION_API_KEY=secret_...         (exportacao para Notion)" -ForegroundColor Gray
    Write-Host "  Sem chaves, o app ja funciona localmente; tudo tambem pode ser configurado na UI." -ForegroundColor DarkGray
    Write-Host "====================================================================================" -ForegroundColor Cyan
}

# 3) Frontend (compila se dist ausente ou -Setup)
$dist = "frontend\dist\index.html"
if ($Setup -or (-not (Test-Path $dist))) {
    Write-Host "[ok] Compilando o frontend..." -ForegroundColor Yellow
    Push-Location frontend
    try {
        npm install --no-audit --no-fund | Out-Null
        npm run build
    } finally {
        Pop-Location
    }
    if ($LASTEXITCODE -ne 0) { Write-Host "[ER] Falha no build do frontend." -ForegroundColor Red; exit 1 }
}

# 4) GPU (opcional, compila whisper.cpp Vulkan na 1a vez)
if ($Gpu -and (-not (Test-Path ".venv\.vk-built"))) {
    Write-Host "[ok] Compilando whisper.cpp para GPU (Vulkan)... demora e baixa ~1GB." -ForegroundColor Yellow
    & (Join-Path $PSScriptRoot "build-whisper-cpp.ps1") -SkipToolchainCheck
    if ($LASTEXITCODE -eq 0) {
        Set-Content ".venv\.vk-built" "1"
    } else {
        Write-Host "[..] Build do Vulkan falhou; o app seguira em CPU por ora." -ForegroundColor Yellow
    }
}

# 5) Execucao
$localIps = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object {
    ($_.IPAddress -notlike "127.*") -and ($_.IPAddress -notlike "169.254.*")
}).IPAddress

if ($Dev) {
    Write-Host "Modo DEV: backend :$Port + Vite :5173 (hot reload)" -ForegroundColor Cyan
    Write-Host "Acessivel na rede local:" -ForegroundColor Gray
    foreach ($ip in $localIps) {
        Write-Host "  -> http://${ip}:5173  (Frontend Vite)" -ForegroundColor Green
        Write-Host "  -> http://${ip}:$Port  (Backend API)" -ForegroundColor DarkGray
    }
    Write-Host ""
    $be = Start-Process -FilePath $py -ArgumentList "-m","uvicorn","app.main:app","--host",$HostAddress,"--port","$Port","--reload" `
        -WorkingDirectory (Join-Path $repoRoot "backend") -NoNewWindow -PassThru `
        -RedirectStandardOutput (Join-Path $repoRoot "dev-backend.out.log") `
        -RedirectStandardError (Join-Path $repoRoot "dev-backend.err.log")
    Push-Location frontend
    try {
        npm run dev
    } finally {
        Pop-Location
        Stop-Process -Id $be.Id -Force -ErrorAction SilentlyContinue
    }
    return
}

if (-not $NoBrowser) { Start-Process "http://localhost:$Port" }
Write-Host "HiAnoter rodando em http://localhost:$Port" -ForegroundColor Green
if ($HostAddress -eq "0.0.0.0") {
    Write-Host "Acessivel de outras maquinas na mesma rede:" -ForegroundColor Cyan
    foreach ($ip in $localIps) {
        Write-Host "  -> http://${ip}:$Port" -ForegroundColor Yellow
    }
}
Write-Host "(Ctrl+C para parar)" -ForegroundColor DarkGray
Set-Location (Join-Path $repoRoot "backend")
& $py -m uvicorn app.main:app --host $HostAddress --port $Port
