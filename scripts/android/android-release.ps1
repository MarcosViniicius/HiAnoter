# Gera o AAB assinado de release para a Google Play Store.
#
# Pre-requisitos:
#   1. Keystore criado (uma vez): .\android.cmd keystore  (ou .\scripts\android\android-keystore.ps1)
#   2. frontend/android/keystore.properties preenchido (copie do .example)
#
# Uso:
#   .\android.cmd release
#   .\android.cmd release-next
#   .\scripts\android\android-release.ps1 [-BumpVersionCode] [-SkipWebBuild]
param(
    [switch]$BumpVersionCode,
    [switch]$SkipWebBuild
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\android-env.ps1"
Initialize-HianoterAndroidEnv

$repoRoot = Get-HianoterRepoRoot
$frontendDir = Join-Path $repoRoot "frontend"
$androidDir = Join-Path $frontendDir "android"
$keystoreProps = Join-Path $androidDir "keystore.properties"

if (-not (Test-Path $keystoreProps)) {
    throw @"
keystore.properties nao encontrado.
  1) Copie frontend/android/keystore.properties.example para frontend/android/keystore.properties
  2) Execute .\android.cmd keystore  (ou .\scripts\android\android-keystore.ps1)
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
if (-not (Test-Path $aab)) { throw "AAB nao encontrado em $aab" }

$outDir = Join-Path $repoRoot "dist-android"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$versionFile = Join-Path $repoRoot "VERSION"
$versionLabel = "release"
if (Test-Path $versionFile) {
    $rawVersion = (Get-Content $versionFile -Raw).Trim()
    if ($rawVersion) { $versionLabel = ($rawVersion -replace '\s+', '-') }
}
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
$dest = Join-Path $outDir "HiAnoter-$versionLabel-$stamp.aab"
Copy-Item $aab $dest

Write-Host ""
Write-Host "==> AAB pronto para upload na Play Store:" -ForegroundColor Green
Write-Host "    $dest"
Write-Host ""
Write-Host "Proximos passos no Play Console:"
Write-Host "  - Teste interno ou fechado -> Criar versao -> envie o arquivo .aab"
Write-Host "  - Confira o formulario de Seguranca dos dados (ver docs/PLAYSTORE.md)"
