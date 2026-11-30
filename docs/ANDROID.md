# 📱 HiAnoter para Android

O HiAnoter usa a mesma interface React e o mesmo backend FastAPI na web e no Android.
O Capacitor empacota a interface em uma WebView. O aparelho pode executar o backend,
o banco SQLite e a transcrição local, ou conectar-se a um HiAnoter na rede.

```
┌────────────────────────────────────────────────────────────────┐
│  APLICATIVO ANDROID (um único pacote)                          │
│                                                                │
│  WebView (React)  ──HTTP──▶  Backend Python embarcado (Chaquopy)│
│  https://localhost           http://127.0.0.1:8765              │
│                                       │                        │
│                                       ├─ whisper.cpp (JNI, nativo)
│                                       ├─ MediaCodec (áudio)
│                                       ├─ PdfRenderer (PDF)
│                                       └─ SQLite + arquivos (armazenamento interno)
└────────────────────────────────────────────────────────────────┘
```

- **Frontend**: o mesmo React/Vite da versão web (Capacitor 8 só o empacota).
- **Backend**: o mesmo `backend/app` (FastAPI/SQLAlchemy/pipeline), executado no
  aparelho com [Chaquopy](https://chaquo.com/chaquopy/) (CPython 3.13 embarcado).
- **Whisper local**: [whisper.cpp](https://github.com/ggml-org/whisper.cpp) fixado
  (v1.9.5) e compilado por NDK/CMake durante o build.
- **Resumos/chat**: continuam usando a API configurada (OpenRouter/OpenAI/Gemini)
  via internet — requer a chave do usuário. Transcrição na nuvem também é opção.

## Requisitos de build (máquina de desenvolvimento)

| Componente | Versão | Observação |
|---|---|---|
| Node.js | 22+ | build do frontend e CLI do Capacitor 8 |
| JDK | **21–24** (recomendado 21) | o app compila para Java 21 e o Gradle 8.14 não roda no JDK 25 |
| Android SDK | API 36 | compileSdk/targetSdk 36 |
| Python | **3.13** | exigido pelo Chaquopy para o pip do app |
| Docker (opcional) | recente | só para gerar os wheels nativos (passo já feito e versionado) |

> ✅ O wheel Android do `pydantic-core` **já está versionado** em
> `frontend/android/app/python-wheels/` (o `greenlet` vem pronto do repositório
> do Chaquopy). Só recompile-o se mudar as versões do pydantic
> (ver `scripts/build-android-wheels.ps1`).

## Build & execução (Windows/PowerShell)

```powershell
# APK de debug (compila o frontend, sincroniza e roda o Gradle)
.\scripts\android-debug.ps1

# Compilar e instalar no aparelho conectado (USB, depuração habilitada)
.\scripts\android-debug.ps1 -Install

# AAB assinado de release (Play Store) — requer keystore (ver docs/PLAYSTORE.md)
.\scripts\android-release.ps1
```

Na primeira compilação o Gradle baixa NDK + CMake + whisper.cpp (~1,5 GB) e o
Chaquopy instala as dependências Python — leva alguns minutos. Depois é incremental.
As alterações em `frontend/src` e `backend/app` entram no próximo APK automaticamente.
O Gradle recompila a interface quando as entradas mudam e reutiliza os arquivos web
sincronizados quando continuam atualizados. O Capacitor usa a saída limpa
`frontend/dist-android/web`, enquanto o build do navegador mantém seu próprio `dist`.
Um APK já instalado recebe as mudanças
quando você instala a nova compilação ou publica uma atualização.

### Usando o Android Studio

1. Na pasta `frontend`, rode `npm ci` e `npm run android:plugins` na primeira vez.
   Repita essa preparação quando mudar as dependências dos plugins do Capacitor.
2. Abra a pasta `frontend/android` no Android Studio.
3. **Settings → Build, Execution, Deployment → Build Tools → Gradle → Gradle JDK:
   selecione um JDK 21** (o JBR 25 padrão não é compatível com o Gradle atual).
4. Use **Run** para compilar e instalar. O Gradle gera os mesmos assets da versão web.

## Como funciona (detalhes técnicos)

- **Bootstrap**: `MainActivity` chama `android_boot.py` (thread dedicada) que sobe
  o uvicorn em `127.0.0.1:8765` com `HIANOTER_ANDROID=1` e `DATA_DIR=<files>/hianoter-data`.
- **Primeira abertura**: a interface mostra "Iniciando o motor local…" até o
  `/api/health` responder (o frontend faz polling no `NativeBootGate`).
- **Servidor indisponível**: na tela de conexão, **Usar neste aparelho** volta ao
  backend embarcado. O botão **Voltar** do Android fecha primeiro a janela em foco.
- **Transcrição local**: áudio → MediaCodec (PCM 16 kHz) → whisper.cpp em janelas
  de 30s (memória limitada mesmo em aulas longas) → segmentos JSON → pipeline.
- **Modelos Whisper**: baixados sob demanda do HF (`ggml-*.bin`) na primeira
  transcrição (tiny 75MB · base 142MB · **small 466MB padrão** · medium 1.5GB ·
  large-v3-turbo 1.6GB · large-v3 3.1GB). O download mostra progresso no job.
- **PDF**: texto via pypdf + páginas renderizadas pelo `PdfRenderer` (sem
  PyMuPDF/tesseract no Android) — páginas escaneadas viram imagens para o LLM multimodal.
- **ffmpeg não existe no app**: conversão de áudio usa MediaCodec/AAC (M4A) para
  envio às APIs de transcrição em nuvem.
- **Gravação em segundo plano**: Foreground Service (`microphone`) + notificação
  persistente — a gravação continua com a tela apagada.
- **Downloads/exportações**: folha de compartilhamento do sistema (salvar em
  Downloads, enviar, etc.) em vez de `<a download>`.
- **Modo servidor (opcional)**: em Configurações → Avançado é possível apontar o
  app para um HiAnoter rodando no seu PC na rede local (usa o processamento do PC).
  Recursos que dependem de bibliotecas do servidor, como **Melhorar compreensão do áudio**,
  ficam disponíveis quando o backend conectado os oferece.

## Testando no emulador (opcional)

```powershell
# 1) Instale um system image e crie um AVD (uma vez só)
$sdk = "$env:LOCALAPPDATA\Android\Sdk"
& "$sdk\cmdline-tools\latest\bin\sdkmanager.bat" "system-images;android-36;google_apis;x86_64"
"no" | & "$sdk\cmdline-tools\latest\bin\avdmanager.bat" create avd -n hianoter_test -k "system-images;android-36;google_apis;x86_64" -d pixel_7

# 2) Suba o emulador (headless) e instale o APK
& "$sdk\emulator\emulator.exe" -avd hianoter_test -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect
& "$sdk\platform-tools\adb.exe" install -r frontend\android\app\build\outputs\apk\debug\app-debug.apk
& "$sdk\platform-tools\adb.exe" shell am start -n com.hianoter.app/.MainActivity

# 3) Conferir o backend embarcado de fora do app
& "$sdk\platform-tools\adb.exe" forward tcp:8765 tcp:8765
Invoke-RestMethod http://127.0.0.1:8765/api/health
```

> ⚠️ Em emulador a transcrição Whisper é **muito** mais lenta (CPU virtualizada,
> sem aceleradores NEON/AVX completos). Use áudios curtos para smoke tests; a
> velocidade real depende do aparelho. Em celulares modernos, modelos
> tiny/base/small rodam próximos de tempo real.

## Estrutura dos arquivos Android

```
frontend/
├─ capacitor.config.ts              # appId, allowMixedContent, scheme https
└─ android/
   ├─ app/
   │  ├─ build.gradle               # Chaquopy (pip), CMake, assinatura, versões
   │  ├─ python-wheels/             # wheels Android do pydantic-core/greenlet
   │  ├─ src/main/
   │  │  ├─ python/android_boot.py  # bootstrap do backend embarcado
   │  │  ├─ java/com/hianoter/app/
   │  │  │  ├─ MainActivity.java        # sobe o Python no onCreate
   │  │  │  ├─ HianoterNative.java      # ponte chamada pelo Python (Chaquopy)
   │  │  │  └─ AudioTools.java          # MediaCodec: decode/encode + WAV
   │  │  ├─ cpp/                        # JNI + CMake (whisper.cpp)
   │  │  ├─ AndroidManifest.xml         # permissões + foreground service
   │  │  └─ res/                        # ícones, splash, cores
   │  └─ ...
   └─ play-assets/                  # ícone 512px + feature graphic (Play Store)
```

## Solução de problemas

| Sintoma | Causa provável / solução |
|---|---|
| "Unsupported class file major version 69" | Gradle rodando com JDK 25. Use `.\scripts\android-debug.ps1` ou configure JDK 21 no Android Studio. |
| "No module named 'app'" / pip falha no build | `stagePythonBackend` não rodou — rode via script (ele cuida da ordem) ou limpe `frontend/android/app/build`. |
| App abre mas fica em "Iniciando o motor local…" | Veja o Logcat com o filtro `python` ou `HiAnoter`. Confira as dependências do backend embarcado no `build.gradle`. |
| Transcrição falha com "modelo inválido" | Apague o modelo em Configurações → Armazenamento e tente de novo (download corrompido). |
| Microfone negado | Permissões do app → Microfone. O Capacitor pede a permissão na primeira gravação. |
| Gravação para ao bloquear a tela | Verifique se a notificação "HiAnoter — gravando" está ativa (FOREGROUND SERVICE); não force o encerramento do app. |
| Play Console acusa 16 KB page size | Confirme `ndkVersion 27.2.12479018` e rebuild — as libs já são linkadas com `-Wl,-z,max-page-size=16384`. |

## Recompilando os wheels nativos (só quando mudar versões)

```powershell
.\scripts\build-android-wheels.ps1                                  # pydantic-core (padrão)
.\scripts\build-android-wheels.ps1 -Specs "pydantic-core==2.34.0"   # versão específica
```

Requer Docker em execução. Os wheels saem em `frontend/android/app/python-wheels/`
e são consumidos automaticamente pelo bloco `pip` do Chaquopy.
