# 📱 HiAnoter para Android — Build, Arquitetura Nativa e Testes

Na falta de rede, o app guarda gravações, importações e seus materiais no aparelho. A Biblioteca mostra a fila offline. Ao abrir o app com a conexão disponível, ele retoma os envios automaticamente. Sessões de transcrição local sem resumo podem seguir pelo servidor embarcado com o modelo já baixado.

O HiAnoter usa a mesma interface React (`frontend/src`) e o mesmo backend FastAPI (`backend/app`) na web e no Android. O Capacitor 8 empacota a interface em uma WebView, enquanto o aparelho executa o backend Python, o SQLite e o `whisper.cpp` nativo — ou se conecta a um servidor HiAnoter na rede.

```text
┌────────────────────────────────────────────────────────────────┐
│  APLICATIVO ANDROID (com.hianoter.app — pacote único)          │
│                                                                │
│  WebView React (Capacitor 8) ──HTTP/SSE──▶ FastAPI (Chaquopy)  │
│  https://localhost                         http://127.0.0.1:8765│
│                                                  │             │
│                                    ├─ whisper.cpp v1.9.5 (JNI) │
│                                    ├─ MediaCodec (AudioTools)  │
│                                    ├─ PdfRenderer (PDFs)       │
│                                    ├─ Foreground Services      │
│                                    └─ SQLite + arquivos locais │
└────────────────────────────────────────────────────────────────┘
```

---

## 1. Requisitos da Máquina de Build

| Componente | Versão exigida | Observação |
|---|---|---|
| **Node.js** | **22+** | Build do frontend e CLI do Capacitor 8 |
| **JDK** | **21–24** (recomendado **21**) | O app compila para Java 21; o Gradle 8.14 **não roda no JDK 25** |
| **Android SDK** | **API 36** | `compileSdk` / `targetSdk` 36 |
| **Android NDK / CMake** | `27.2.12479018` / `3.22.1` | Compilação da ponte JNI e do `whisper.cpp` (alinhado a 16 KB) |
| **Python** | **3.13** | Exigido pelo Chaquopy 17 para o `pip` embarcado |
| **Docker** *(opcional)* | Recente | Somente se precisar recompilar wheels nativos (`pydantic-core`) |

> ✅ O wheel Android do `pydantic-core` **já está versionado** em `frontend/android/app/python-wheels/` (o `greenlet` vem do repositório do Chaquopy). Só recompile se atualizar a versão do Pydantic (Seção 7).

---

## 2. Compilar e Instalar (Windows)

Na raiz do repositório, use o atalho [`android.cmd`](../android.cmd) (funciona no CMD e no PowerShell):

```cmd
.\android.cmd debug         :: Compila APK de debug
.\android.cmd install       :: Compila e instala via ADB em aparelho/emulador
.\android.cmd keystore      :: Gera keystore de release (apenas 1 vez)
.\android.cmd release       :: Gera AAB assinado em dist-android/ (versionCode atual)
.\android.cmd release-next  :: Incrementa versionCode (+1) e gera AAB assinado
```

### Scripts PowerShell Equivalentes (`scripts/android/`)

Os scripts em `scripts/android/` resolvem automaticamente `JAVA_HOME` (JDK 21–24), `ANDROID_HOME` e `local.properties`:

```powershell
# APK de debug (com opção -SkipWebBuild para reusar o último bundle web)
.\scripts\android\android-debug.ps1
.\scripts\android\android-debug.ps1 -Install
.\scripts\android\android-debug.ps1 -SkipWebBuild -Install

# AAB assinado de release (requer frontend/android/keystore.properties)
.\scripts\android\android-release.ps1
.\scripts\android\android-release.ps1 -BumpVersionCode
```

- **Saída de debug**: `frontend/android/app/build/outputs/apk/debug/app-debug.apk`
- **Saída de release**: `dist-android/hianoter-<AAAAMMDD-HHMM>.aab`
- Na **primeira compilação**, o Gradle baixa NDK, CMake, `whisper.cpp` (~1,5 GB) e instala pacotes Python do Chaquopy. Depois os builds são incrementais.
- Toda alteração em `frontend/src` ou `backend/app` entra automaticamente no próximo APK/AAB. O build Android usa saída isolada em `frontend/dist-android/web`, sem interferir no `frontend/dist` da versão desktop.

---

## 3. Usando o Android Studio

1. Na pasta `frontend`, execute uma vez (e sempre que alterar plugins do Capacitor):
   ```bash
   npm ci
   npm run android:plugins
   ```
2. Abra `frontend/android` no Android Studio.
3. Em **Settings → Build, Execution, Deployment → Build Tools → Gradle → Gradle JDK**, selecione um **JDK 21** (evite o JBR 25 padrão).
4. Clique em **Run** — o Gradle executará `:app:syncWebAssets` e o espelhamento de `backend/app` automaticamente.

---

## 4. Como Funciona no Aparelho (Detalhes Técnicos)

- **Bootstrap**: `MainActivity.java` inicia `android_boot.py` em thread dedicada, subindo o Uvicorn em `127.0.0.1:8765` com `HIANOTER_ANDROID=1` e `DATA_DIR=<files>/hianoter-data`. A tela `NativeBootGate` aguarda `/api/health`.
- **Transcrição local (`whisper.cpp`)**: `AudioTools.java` (MediaCodec) decodifica o áudio para PCM 16 kHz → `HianoterNative.java` chama JNI (`hianoter_whisper.cpp`) em janelas de 30 s (uso controlado de RAM mesmo em aulas longas) → retorna segmentos JSON ao pipeline.
- **Modelos Whisper sob demanda**: baixados do Hugging Face (`ggml-*.bin`) na primeira transcrição com barra de progresso: `tiny` (75 MB), `base` (142 MB), **`small` (466 MB — padrão)**, `medium` (1,5 GB), `large-v3-turbo` (1,6 GB), `large-v3` (3,1 GB).
- **Melhoria de compreensão do áudio (offline)**: desmarcada por padrão. `backend/app/services/android_audio_preprocessing.py` analisa blocos de 10 s no PCM e aplica ganho suave (até 18 dB) apenas quando há fala baixa sustentada e separação suficiente do ruído de fundo. Preserva o arquivo original, a duração e os timestamps; em falha ou áudio > 1 h, faz fallback automático para o áudio de referência.
- **Gravação em segundo plano**: Foreground Service (`FOREGROUND_SERVICE_MICROPHONE`) com notificação persistente — a captura continua com a tela bloqueada.
- **Retomada de gravação**: após interrupção, o estúdio recupera os trechos disponíveis e oferece **Retomar gravação**. O gravador mantém uma cópia AAC atualizada durante a captura para recuperação se o Android encerrar o processo antes de finalizar o M4A. O material local é limpo após envio ou descarte.
- **Transcrição em segundo plano**: `TranscriptionService.java` mantém um Foreground Service ativo enquanto a fila processa (`mediaProcessing` no Android 15+; `dataSync` nas versões anteriores) e envia notificações de andamento, conclusão e falha. A partir do Android 13, o HiAnoter explica o uso das notificações após a configuração inicial. O pedido do sistema abre ao escolher “Permitir notificações”. A opção também fica em Configurações.
- **PDFs e anexos**: texto extraído via `pypdf`, com páginas escaneadas renderizadas pelo `PdfRenderer` nativo. Fotos JPEG, PNG e WebP e páginas escaneadas podem acompanhar resumos, mapas e chat quando o modelo de geração aceita imagens. Veja os [formatos e limites](API.md#23-documentos-multimodais-apirecordingsiddocuments).
- **Sem FFmpeg no app**: envios para transcrição em nuvem usam M4A/AAC codificado via MediaCodec.
- **Downloads e idioma nativos**. `AudioDownloadPlugin.java` salva gravações diretamente no aparelho. O servidor embarcado oferece o arquivo original, o armazenado, WAV e M4A/AAC. WAV e AAC convertidos pelo MediaCodec são mono a 16 kHz. `DocumentExportPlugin.java` usa o seletor de destino para PDFs e Markdown gerados na sessão e abre a impressão do resumo com as fórmulas renderizadas. A opção **Compartilhar arquivo** usa a folha de compartilhamento do Android. `InterfaceLanguagePlugin.java` sincroniza o idioma (`pt-BR` / `en`).
- **Armazenamento e modelos**: a compactação periódica é opcional e funciona enquanto o serviço do app está ativo. O app pode converter uma sessão concluída de WAV para M4A menor, conforme a preferência de manter o original. Em **Configurações → Armazenamento** há uma lista de modelos Whisper e a opção de desinstalar cópias gerenciadas quando estiverem livres.
- **Atualizações no app (Google Play In-App Updates)**: `AppUpdateController.java` + `AppUpdatePolicy.java` consultam a Google Play ao abrir o app. A atualização opcional (*Flexible*) é oferecida uma vez por `versionCode`. Após **7 dias** de atraso (online), o fluxo obrigatório (*Immediate*) permite tentar novamente ou sair caso seja cancelado. Os avisos de atualização obrigatória e reinício seguem o tema claro ou escuro configurado no HiAnoter e o idioma `pt-BR`/`en`. A confirmação da Play Store abre pelo fluxo oficial. Offline, o app continua abrindo normalmente.
- **Modo servidor remoto (opcional)**: em **Configurações → Avançado**, aponte o app para um servidor HiAnoter no PC/VPS. Na tela de erro de conexão, **Usar neste aparelho** retorna ao motor embarcado.

---

## 5. Onde Atualizar Cada Parte

| Alteração | Arquivos-fonte e verificação |
|---|---|
| Interface, telas e responsividade | `frontend/src` → rode `npm test` e `npm run build` em `frontend/` e teste em APK novo. |
| API, banco, fila e regras de negócio | `backend/app` → teste compatibilidade com banco existente; ao adicionar dependências compartilhadas, edite apenas `backend/requirements-core.txt` (lido automaticamente pelo `build.gradle` com pins nativos em `frontend/android/app/android-constraints.txt`). |
| Ponte nativa, JNI, MediaCodec e FGS | `backend/app/services/android_native.py`, `frontend/android/app/src/main/java/com/hianoter/app/*` e `cpp/` → mantenha assinaturas Java/Python idênticas. |
| Melhoria de áudio | `backend/app/services/audio_preprocessing.py` (desktop) e `android_audio_preprocessing.py` (Android) → verifique fallback e alinhamento temporal nos dois motores. |
| Versão, permissões, AdMob e loja | Altere `VERSION` na raiz (atualiza backend, frontend e `versionName` do Android juntos). Mudanças de permissões passam por `AndroidManifest.xml`, `frontend/public/privacy.html` (sincronizar com `docs/privacy-policy.html`) e [`docs/PLAYSTORE.md`](PLAYSTORE.md). |

---

## 6. Emulador e Checklist de Verificação Local

### Subindo um Emulador Android (API 36)

```powershell
# 1) Instalar imagem de sistema e criar AVD (uma vez)
$sdk = "$env:LOCALAPPDATA\Android\Sdk"
& "$sdk\cmdline-tools\latest\bin\sdkmanager.bat" "system-images;android-36;google_apis;x86_64"
"no" | & "$sdk\cmdline-tools\latest\avdmanager.bat" create avd -n hianoter_test -k "system-images;android-36;google_apis;x86_64" -d pixel_7

# 2) Subir emulador e instalar APK
& "$sdk\emulator\emulator.exe" -avd hianoter_test -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect
& "$sdk\platform-tools\adb.exe" install -r frontend\android\app\build\outputs\apk\debug\app-debug.apk
& "$sdk\platform-tools\adb.exe" shell am start -n com.hianoter.app/.MainActivity

# 3) Testar o backend embarcado pelo host
& "$sdk\platform-tools\adb.exe" forward tcp:8765 tcp:8765
Invoke-RestMethod http://127.0.0.1:8765/api/health
```

> Use áudios curtos e o modelo `tiny` no emulador. Avalie desempenho real com um build de release em aparelho físico `arm64-v8a`.

### Verificação Funcional Obrigatória Antes de Release

1. **Transcrição offline**: selecione **Usar neste aparelho** → **Usar minhas chaves** → provedor **Local** (`tiny`), baixe o modelo uma vez e ative o **modo avião**.
2. **Pré-processamento móvel**: importe um M4A com voz baixa marcando **Melhorar compreensão do áudio** (resumo automático desligado) e valide estágios, texto, timestamps e reprodução do áudio original. Repita com áudio limpo (log deve registrar `decision=preserve` ou `mobile_gain_db`).
3. **Segundo plano com tela bloqueada**: teste gravação ao vivo e transcrição com a tela bloqueada; confirme a notificação de andamento, conclusão e recuperação em caso de áudio inválido.
4. **Cancelamento, download e idioma**: teste cancelar uma transcrição em andamento, baixar o áudio para o aparelho e alternar a interface entre Português e Inglês.

---

## 7. Recompilar Wheels Nativos e Gerar Ícones

### Wheels Python Android (`pydantic-core`)

Requer **Docker** em execução. Os wheels resultantes (`cp313`, `arm64_v8a` + `x86_64`, alinhados a 16 KB) são gravados em `frontend/android/app/python-wheels/`:

```powershell
.\scripts\android\build-android-wheels.ps1
.\scripts\android\build-android-wheels.ps1 -Specs "pydantic-core==2.34.0"
```

### Ícones Adaptativos e Assets da Play Store

Gera todos os mipmaps (`mdpi`–`xxxhdpi`), `icon-512.png` e `feature-graphic-1024x500.png` com Pillow:

```bash
python scripts/android/generate_android_icons.py
```

---

## 8. Solução de Problemas

| Sintoma | Causa provável e solução |
|---|---|
| `Unsupported class file major version 69` | Gradle rodando com JDK 25. Use `.\android.cmd debug` (auto-seleciona JDK 21–24) ou troque o Gradle JDK no Android Studio. |
| `No module named 'app'` / falha no `pip` | O staging Python não rodou ou o cache está corrompido. Limpe `frontend/android/app/build` e rode `.\android.cmd debug`. |
| App preso em "Iniciando o motor local…" | Inspecione o Logcat filtrando por `python` ou `HiAnoter`; confira se todas as novas dependências de `backend/app` constam em `chaquopy.pip` no `build.gradle`. |
| Transcrição falha com "modelo inválido" | Download corrompido. Exclua o modelo em **Configurações → Armazenamento** e baixe novamente. |
| Gravação para ao bloquear a tela | Confirme a notificação persistente do Foreground Service e desative restrições agressivas de bateria para o app. |
| Play Console acusa alinhamento de 16 KB | Verifique `ndkVersion "27.2.12479018"` e `-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON` em `build.gradle` e recompile os wheels se alterou pacotes nativos. |
