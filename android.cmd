@echo off
setlocal
set "ps=powershell.exe"
where pwsh.exe >nul 2>&1 && set "ps=pwsh.exe"

if "%~1"=="" goto help
if /i "%~1"=="help" goto help
if not "%~2"=="" goto invalid
if /i "%~1"=="debug" goto debug
if /i "%~1"=="install" goto install
if /i "%~1"=="release" goto release
if /i "%~1"=="release-next" goto release_next
if /i "%~1"=="keystore" goto keystore
goto invalid

:debug
"%ps%" -NoLogo -NoProfile -File "%~dp0scripts\android\android-debug.ps1"
exit /b %errorlevel%

:install
"%ps%" -NoLogo -NoProfile -File "%~dp0scripts\android\android-debug.ps1" -Install
exit /b %errorlevel%

:release
"%ps%" -NoLogo -NoProfile -File "%~dp0scripts\android\android-release.ps1"
exit /b %errorlevel%

:release_next
"%ps%" -NoLogo -NoProfile -File "%~dp0scripts\android\android-release.ps1" -BumpVersionCode
exit /b %errorlevel%

:keystore
"%ps%" -NoLogo -NoProfile -File "%~dp0scripts\android\android-keystore.ps1"
exit /b %errorlevel%

:help
echo Uso: android.cmd [debug ^| install ^| release ^| release-next ^| keystore]
echo   debug         Gera APK de teste.
echo   install       Gera e instala o APK via ADB.
echo   release       Gera AAB assinado com a versao atual.
echo   release-next  Incrementa versionCode e gera AAB assinado.
echo   keystore      Gera o keystore de assinatura de release (uma unica vez).
echo Consulte docs\ANDROID.md e docs\PLAYSTORE.md para requisitos e publicacao.
exit /b 0

:invalid
echo Opcao invalida. Execute android.cmd help. 1>&2
exit /b 2
