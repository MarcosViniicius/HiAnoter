# Compila o APK de debug do HiAnoter (app Android unificado) e,
# opcionalmente, instala em um aparelho/emulador conectado via adb.
#
# Uso:
#   .\android.cmd debug
#   .\android.cmd install
#   .\scripts\android\android-debug.ps1 [-Install] [-SkipWebBuild]
param(
    [switch]$Install,
    [switch]$SkipWebBuild
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\android-env.ps1"
Initialize-HianoterAndroidEnv

$repoRoot = Get-HianoterRepoRoot
$frontendDir = Join-Path $repoRoot "frontend"

Sync-HianoterAndroidPlugins -FrontendDir $frontendDir -SkipWebBuild:$SkipWebBuild
$gradleArgs = @("assembleDebug")
if ($SkipWebBuild) { $gradleArgs += @("-x", ":app:syncWebAssets") }

Write-Host "==> Compilando o APK de debug (Gradle + Chaquopy + whisper.cpp)..." -ForegroundColor Cyan
Push-Location (Join-Path $frontendDir "android")
try {
    .\gradlew.bat @gradleArgs
    if ($LASTEXITCODE -ne 0) { throw "Falha no build Android." }
} finally {
    Pop-Location
}

$apk = Join-Path $frontendDir "android\app\build\outputs\apk\debug\app-debug.apk"
if (-not (Test-Path $apk)) { throw "APK nao encontrado em $apk" }
Write-Host "==> APK gerado: $apk" -ForegroundColor Green

if ($Install) {
    $adb = Join-Path $env:ANDROID_HOME "platform-tools\adb.exe"
    Write-Host "==> Instalando via adb..." -ForegroundColor Cyan
    & $adb install -r $apk
    if ($LASTEXITCODE -ne 0) { throw "Falha na instalacao via adb. Verifique se ha um dispositivo autorizado conectado." }
}
