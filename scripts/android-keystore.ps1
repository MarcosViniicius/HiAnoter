# Gera o keystore de upload/release do HiAnoter (uma única vez na vida do app).
# Guarde o .jks e as senhas com MUITO cuidado: perder o keystore = impossível
# publicar atualizações na Play Store (a menos que use o Play App Signing).
#
# Uso:  .\scripts\android-keystore.ps1
param(
    [string]$Alias = "hianoter",
    [string]$FileName = "hianoter-release.jks"
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\android-env.ps1"
Initialize-HianoterAndroidEnv -Quiet

$androidDir = Join-Path $PSScriptRoot "..\frontend\android"
$keystorePath = Join-Path $androidDir $FileName
$keytool = Join-Path $env:JAVA_HOME "bin\keytool.exe"

if (Test-Path $keystorePath) {
    Write-Host "Já existe: $keystorePath" -ForegroundColor Yellow
    exit 0
}

Write-Host "==> Gerando o keystore em $keystorePath" -ForegroundColor Cyan
Write-Host "    (validade de 30 anos; use uma senha forte e anote em local seguro)"

& $keytool -genkeypair -v `
    -keystore $keystorePath `
    -alias $Alias `
    -keyalg RSA -keysize 4096 -validity 10950 `
    -storetype PKCS12

if ($LASTEXITCODE -ne 0) { throw "Falha ao gerar o keystore." }

Write-Host ""
Write-Host "==> Keystore criado: $keystorePath" -ForegroundColor Green
Write-Host "Agora copie frontend/android/keystore.properties.example para keystore.properties e preencha as senhas."
