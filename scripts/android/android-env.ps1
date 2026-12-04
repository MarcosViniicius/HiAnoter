# Utilitario compartilhado pelos scripts Android do HiAnoter.
# Resolve JAVA_HOME (JDK 21-24) e ANDROID_HOME, e garante o local.properties.

function Get-HianoterRepoRoot {
    return (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
}

function Initialize-HianoterAndroidEnv {
    param([switch]$Quiet)

    # ---------------------------------------------------------------- JAVA_HOME
    $candidates = @()
    if ($env:JAVA_HOME) { $candidates += $env:JAVA_HOME }
    $jdkRoots = @("$env:LOCALAPPDATA\Android\Jdk", "$env:USERPROFILE\.jdks", "C:\Program Files\Java", "C:\Program Files\Eclipse Adoptium")
    foreach ($root in $jdkRoots) {
        if (Test-Path $root) {
            $candidates += (Get-ChildItem $root -Directory -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
        }
    }

    $jdk = $null
    foreach ($candidate in $candidates) {
        $javaExe = Join-Path $candidate "bin\java.exe"
        if (-not (Test-Path $javaExe)) { continue }
        $version = (& {
            $ErrorActionPreference = "Continue"
            & $javaExe -version 2>&1 | Select-Object -First 1
        }) -join " "
        if ($version -match '"(\d+)' ) {
            $major = [int]$Matches[1]
            if (($major -ge 21) -and ($major -le 24)) { $jdk = $candidate; break }
        }
    }

    if (-not $jdk) {
        throw @"
JDK 21-24 nao encontrado. Este projeto compila para Java 21 e o Gradle 8.14 nao roda no JDK 25.
Instale um JDK 21 (uma vez):
  winget install --id EclipseAdoptium.Temurin.21.JDK --scope user
e rode este script novamente (ou defina JAVA_HOME manualmente).
"@
    }

    $env:JAVA_HOME = $jdk
    if (-not $Quiet) { Write-Host "==> JAVA_HOME: $jdk" -ForegroundColor DarkGray }

    # ---------------------------------------------------------------- ANDROID_HOME
    if ((-not $env:ANDROID_HOME) -and $env:ANDROID_SDK_ROOT) {
        $env:ANDROID_HOME = $env:ANDROID_SDK_ROOT
    }
    if (-not $env:ANDROID_HOME) {
        $sdkCandidates = @("$env:LOCALAPPDATA\Android\Sdk", "C:\Android\Sdk")
        foreach ($sdk in $sdkCandidates) {
            if (Test-Path (Join-Path $sdk "platform-tools")) { $env:ANDROID_HOME = $sdk; break }
        }
    }
    if ((-not $env:ANDROID_HOME) -or (-not (Test-Path (Join-Path $env:ANDROID_HOME "platform-tools\adb.exe")))) {
        throw "Android SDK nao encontrado. Defina ANDROID_HOME apontando para o SDK (Android Studio -> SDK Manager)."
    }
    $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
    if (-not $Quiet) { Write-Host "==> ANDROID_HOME: $env:ANDROID_HOME" -ForegroundColor DarkGray }

    # local.properties (contem so o caminho do SDK; nao versionado)
    $repoRoot = Get-HianoterRepoRoot
    $androidDir = Join-Path $repoRoot "frontend\android"
    $localProps = Join-Path $androidDir "local.properties"
    if (-not (Test-Path $localProps)) {
        $sdkPath = $env:ANDROID_HOME -replace '\\', '/'
        "sdk.dir=$sdkPath" | Set-Content -Path $localProps -Encoding ASCII
        if (-not $Quiet) { Write-Host "==> local.properties criado" -ForegroundColor DarkGray }
    }
}

function Sync-HianoterAndroidPlugins {
    param([string]$FrontendDir, [switch]$SkipWebBuild)

    if ($SkipWebBuild -and (-not (Test-Path (Join-Path $FrontendDir "android\app\src\main\assets\public\index.html")))) {
        throw "Nao ha assets web sincronizados para reutilizar. Execute o build sem -SkipWebBuild."
    }
    Push-Location $FrontendDir
    try {
        $node = node -p "process.versions.node"
        if (($LASTEXITCODE -ne 0) -or ([version]$node -lt [version]"22.0")) {
            throw "Node.js 22 ou superior e necessario para compilar o frontend Android."
        }
        $dependencyHash = (Get-FileHash -LiteralPath "package.json", "package-lock.json").Hash -join ":"
        $stamp = "node_modules\.hianoter-android-deps"
        $stampValue = ""
        if (Test-Path $stamp) {
            $stampValue = (Get-Content $stamp -Raw).Trim()
        }
        if ((-not (Test-Path "node_modules\.bin\cap.cmd")) -or (-not (Test-Path $stamp)) -or ($stampValue -ne "$node|${dependencyHash}")) {
            npm ci --maxsockets=1 --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar as dependencias do frontend." }
            "$node|${dependencyHash}" | Set-Content -LiteralPath $stamp -Encoding ASCII
        }
        npm run android:plugins
        if ($LASTEXITCODE -ne 0) { throw "Falha ao sincronizar os plugins do Capacitor." }
    } finally {
        Pop-Location
    }
}
