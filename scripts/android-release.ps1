# Gera o AAB assinado de release para a Play Store.
#
# Pré-requisitos:
#   1. Keystore criado (uma vez):  .\scripts\android-keystore.ps1
#   2. frontend/android/keystore.properties preenchido (copie do .example)
#
# Uso:
#   .\scripts\android-release.ps1
#   .\scripts\android-release.ps1 -BumpVersionCode   # versionCode +1 automaticamente
param(
    [switch]$BumpVersionCode,
    [switch]$SkipWebBuild
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\android-env.ps1"
Initialize-HianoterAndroidEnv

$frontendDir = Join-Path $PSScriptRoot "..\frontend"
$androidDir = Join-Path $frontendDir "android"
$keystoreProps = Join-Path $androidDir "keystore.properties"

if (-not (Test-Path $keystoreProps)) {
    throw @"
keystore.properties não encontrado.
  1) Copie frontend/android/keystore.properties.example para frontend/android/keystore.properties
  2) .\scripts\android-keystore.ps1   (gera o .jks)
  3) Preencha as senhas e rode novamente.
"@
}

if ($BumpVersionCode) {
    $gradleFile = Join-Path $androidDir "app\build.gradle"
    $content = Get-Content $gradleFile -Raw
    if ($content -match 'versionCode\s+(\d+)') {
        $newCode = [int]$Matches[1] + 1
        $content = $content -replace "versionCode\s+\d+", "versionCode $newCode"
        Set-Content -Path $gradleFile -Value $content -NoNewline
        Write-Host "==> versionCode atualizado para $newCode" -ForegroundColor Yellow
    }
}

Sync-HianoterAndroidPlugins -FrontendDir $frontendDir -SkipWebBuild:$SkipWebBuild
$gradleArgs = @("bundleRelease")
if ($SkipWebBuild) { $gradleArgs += @("-x", ":app:syncWebAssets") }

Write-Host "==> Gerando o AAB assinado (Gradle bundleRelease)..." -ForegroundColor Cyan
Push-Location $androidDir
try {
    .\gradlew.bat @gradleArgs
    if ($LASTEXITCODE -ne 0) { throw "Falha no bundleRelease." }
} finally {
    Pop-Location
}

$aab = Join-Path $androidDir "app\build\outputs\bundle\release\app-release.aab"
if (-not (Test-Path $aab)) { throw "AAB não encontrado em $aab" }

$outDir = Join-Path $PSScriptRoot "..\dist-android"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
$dest = Join-Path $outDir "hianoter-$stamp.aab"
Copy-Item $aab $dest

Write-Host ""
Write-Host "==> AAB pronto para upload na Play Store:" -ForegroundColor Green
Write-Host "    $dest"
Write-Host ""
Write-Host "Próximos passos no Play Console:"
Write-Host "  • Teste interno ou fechado → Criar versão → envie o arquivo .aab"
Write-Host "  • Confira o formulário de Segurança de dados (ver docs/PLAYSTORE.md)"
