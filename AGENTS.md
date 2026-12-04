# AGENTS.md — Guia Operacional do HiAnoter para Agentes de IA

Este arquivo define a arquitetura, os limites de modificação, os contratos críticos e os comandos exatos para qualquer agente de IA (ou desenvolvedor) desenvolver, testar, compilar e fazer deploy do **HiAnoter** nas versões **Desktop/Web** e **Mobile/Android**.

### Regras de interface

- Leia o [sistema de design do HiAnoter](DESIGN.md) antes de criar ou alterar telas, estilos, textos de interface ou diálogos Android. Consulte também as [regras de design para agentes](.agents/rules/design-rules.md).
- Reutilize os tokens e componentes Liquid. Preserve a navegação, os dados e os recursos existentes fora do escopo solicitado. Atualize o documento de design quando mudar um padrão compartilhado.
- Revise as telas afetadas no claro e no escuro, em celular, tablet e desktop. Use teclado e toque, confira textos longos, movimento reduzido, áreas seguras e Voltar. Para diálogos, permissões e fluxos de atualização Android, valide também no emulador ou aparelho.

---

## 1. Visão Geral da Arquitetura Compartilhada

O HiAnoter mantém uma **única base compartilhada** que atende três alvos:

1. **Desktop / Servidor Web**: FastAPI (`backend/app`) serve a API e o bundle estático do React (`frontend/dist`) em um único processo Uvicorn (`0.0.0.0:8000`).
2. **Navegador Móvel**: acessa a mesma interface responsiva via rede local ou domínio HTTPS.
3. **App Android Unificado (`com.hianoter.app`)**: Capacitor 8 empacota `frontend/src` em uma WebView (`https://localhost`) conectada ao mesmo `backend/app` rodando embarcado via **Chaquopy 17 (CPython 3.13)** em `http://127.0.0.1:8765`, com `whisper.cpp` v1.9.5 via JNI/NDK, `MediaCodec` (áudio) e `PdfRenderer` (PDF).

---

## 2. Mapa de Diretórios e Propriedade

| Caminho | Responsabilidade | Regra de edição |
|---|---|---|
| `VERSION` | Fonte única de versão (`1.2.6 Beta`) lida por `backend/app`, `frontend` e `build.gradle` | Altere aqui para atualizar Web/Desktop e Android juntos. |
| `backend/requirements-core.txt` | Dependências Python compartilhadas (Web/Desktop + Android) | Lida por `requirements.txt` e automaticamente pelo `build.gradle` (Chaquopy). |
| `backend/requirements-desktop.txt` | Dependências Python exclusivas do Desktop/Servidor (`faster-whisper`, `pywhispercpp`) | Apenas desktop/VPS; não empacotadas no APK. |
| `frontend/android/app/android-constraints.txt` | Pins ABI-verificados para wheels nativos Android (`pydantic-core`, `greenlet`, etc.) | Só altere ao atualizar versões com binários nativos. |
| `backend/app/platform.py` | Camada única de abstração de plataforma no backend (único local que lê `HIANOTER_ANDROID`) | Novas features devem usar este módulo, nunca `os.getenv("HIANOTER_ANDROID")`. |
| `frontend/src/lib/platform.ts` | Fachada única de plataforma no frontend (Capacitor, Foreground Service, download, idioma, AdMob) | Componentes e serviços devem usar este módulo. |
| `scripts/verify-all.py` | Verificador único (paridade Web/Android + testes backend + frontend + E2E + APK opcional) | Rode antes de finalizar qualquer tarefa. |
| `frontend/src/` | UI React 18, TypeScript, Tailwind, React Query, i18n (`pt-BR`/`en`) | Edite aqui. Teste também em largura de celular. |
| `frontend/public/privacy.html` | Política de privacidade embutida no app | Ao editar, copie para `docs/privacy-policy.html` (ver Seção 4). |
| `backend/app/` | API FastAPI, SQLAlchemy async/SQLite, fila, pipeline, transcrição, LLM, backup | Edite aqui. O Gradle espelha este pacote no Android automaticamente. |
| `backend/sponsored_gateway.py` | Serviço HTTP separado para o modo patrocinado (cotas SQLite + OpenRouter) | Processo independente (`uvicorn sponsored_gateway:app`). |
| `backend/reset_auth.py` | Utilitário CLI para remover senha/token esquecidos | Não altera gravações nem resumos. |
| `frontend/android/app/src/main/` | Código nativo Android: Java (`com.hianoter.app`), JNI/C++ (`cpp/`), `android_boot.py`, `AndroidManifest.xml` | Mantenha assinaturas sincronizadas com `backend/app/services/android_native.py`. |
| `frontend/android/app/build.gradle` | Versão (`versionName`/`versionCode`), Chaquopy (`pip`), CMake, AdMob, assinatura | Confira compatibilidade CPython 3.13 e ABIs `arm64-v8a`/`x86_64`. |
| `scripts/desktop/` | Scripts de execução, setup e build Vulkan/GPU (Windows/Linux/macOS) | Atalhos na raiz: `run.bat` e `run.sh`. |
| `scripts/android/` | Scripts de build APK/AAB, keystore, env JDK/SDK, wheels Docker e ícones | Atalho Windows na raiz: `android.cmd`. |
| `docs/` | Documentação operacional (`ARCHITECTURE.md`, `DESKTOP-DEPLOY.md`, `ANDROID.md`, `PLAYSTORE.md`, `API.md`, `privacy-policy.html`) | Atualize sempre que alterar rotas, variáveis, permissões ou arquitetura. |

---

## 3. Contratos Críticos e Invariantes (NÃO QUEBRE)

1. **Edite apenas arquivos-fonte**:
   - **Nunca** edite manualmente `frontend/dist/`, `frontend/dist-android/`, `frontend/android/app/src/main/assets/public/` nem a cópia embarcada `frontend/android/app/src/main/python/app/`. O Vite e o Gradle regeneram esses artefatos automaticamente.
2. **Camadas de Plataforma Únicas (Backend e Frontend)**:
   - No backend, **toda** detecção de Android (`HIANOTER_ANDROID`) vive exclusivamente em `backend/app/platform.py` (validado automaticamente por `scripts/verify-all.py`).
   - No frontend, chamadas a plugins do Capacitor (`ForegroundService`, `HiAnoterAudioDownload`, `HiAnoterInterfaceLanguage`, `HiAnoterAdMob`) passam pela fachada `frontend/src/lib/platform.ts`.
   - Qualquer alteração de assinatura em `frontend/android/app/src/main/java/com/hianoter/app/` (`HianoterNative.java`, `AudioTools.java`, `TranscriptionService.java`, `BundledOpenRouter.java`) **deve** ser refletida em `backend/app/services/android_native.py` e/ou `frontend/android/app/src/main/python/android_boot.py`.
3. **Versão e Dependências em Fonte Única**:
   - A versão do app vive em `VERSION` (lida automaticamente por `backend/app/__init__.py`, `frontend/vite.config.ts` e `frontend/android/app/build.gradle`; mantenha `frontend/package.json` igual).
   - Novas bibliotecas Python compartilhadas entram em `backend/requirements-core.txt` — o `build.gradle` (Chaquopy) lê esse arquivo automaticamente aplicando os pins de wheels nativos de `frontend/android/app/android-constraints.txt`. Bibliotecas exclusivas do desktop vão em `backend/requirements-desktop.txt`.
   - Pacotes nativos sem wheel oficial (como `pydantic-core`) são compilados via Docker com `scripts/android/build-android-wheels.ps1` e versionados em `frontend/android/app/python-wheels/`.
4. **Áudio, Codecs e Transcrição**:
   - Mudanças em codecs, pré-processamento (`audio_preprocessing.py` / `android_audio_preprocessing.py`), seleção de idioma, progresso ou segmentos devem ser validadas tanto na **web/desktop** quanto no **app Android**, garantindo preservação do áudio original e dos timestamps.
5. **Política de Privacidade (CI obrigatório)**:
   - O workflow `.github/workflows/privacy-pages.yml` valida com `cmp` que `frontend/public/privacy.html` e `docs/privacy-policy.html` são **idênticos**. Sempre sincronize os dois após qualquer alteração:
     ```powershell
     Copy-Item -LiteralPath frontend/public/privacy.html -Destination docs/privacy-policy.html
     ```
6. **Segredos, Bancos e Artefatos fora do Git**:
   - Nunca versione `backend/.env`, `settings.json`, `*.db`/`*.sqlite3`, `frontend/android/local.properties`, `frontend/android/keystore.properties`, `frontend/android/sponsored.properties`, `*.jks`/`*.keystore`, `.tmp/`, `dist-android/`, `.codex/`, `.impeccable/` ou logs.
7. **Versões na Google Play**:
   - Antes de publicar uma atualização, garanta que `versionCode` em `frontend/android/app/build.gradle` seja maior que o último enviado na Play Console e use a chave de upload cadastrada. Revise `docs/PLAYSTORE.md` se houver alteração em permissões (`AndroidManifest.xml`) ou no fluxo de dados.

---

## 4. Runbook de Comandos (Execução, Testes e Deploy)

### 4.1 Rodar Desktop / Web

```powershell
# Windows — produção local (instala deps, compila frontend e sobe em :8000)
.\run.bat

# Windows — desenvolvimento (Backend :8000 --reload + Vite :5173)
.\scripts\desktop\run.ps1 -Dev

# Linux / macOS
./run.sh
./run.sh dev
```

Manual (qualquer SO):

```bash
# Backend (execute a partir de backend/ para carregar backend/.env automaticamente)
cd backend
../.venv/bin/python3 -m uvicorn app.main:app --host 0.0.0.0 --port 8000

# Frontend (build estático servido pelo FastAPI)
cd frontend && npm install && npm run build
```

Deploy em produção (VPS Linux + HTTPS + `systemd` + gateway patrocinado): siga **[`docs/DESKTOP-DEPLOY.md`](docs/DESKTOP-DEPLOY.md)**.

### 4.2 Rodar Gateway do Modo Patrocinado (opcional, processo separado)

```bash
cd backend
SPONSORED_OPENROUTER_API_KEY="sk-or-v1-..." \
  python -m uvicorn sponsored_gateway:app --host 127.0.0.1 --port 8766
```

### 4.3 Executar Verificação Unificada e Testes Automatizados

```bash
# Comando único recomendado (paridade Web/Android + todos os testes backend + frontend unit + build)
python scripts/verify-all.py

# Incluir também E2E Playwright e/ou compilação do APK Android:
python scripts/verify-all.py --with-browser
python scripts/verify-all.py --with-browser --with-android

# Apenas validação rápida de paridade (versão, deps, privacidade, isolamento platform, links)
python scripts/verify-all.py --parity-only
```

### 4.4 Compilar, Testar e Publicar no Android

Requisitos: **Node 22+**, **JDK 21–24** (nunca JDK 25), **Android SDK API 36**, **NDK 27.2.12479018**, **CMake 3.22.1**, **Python 3.13**.

```cmd
:: Compilar APK de debug (frontend/android/app/build/outputs/apk/debug/app-debug.apk)
.\android.cmd debug

:: Compilar e instalar via ADB em dispositivo/emulador conectado
.\android.cmd install

:: Gerar keystore de release (apenas uma vez)
.\android.cmd keystore

:: Compilar AAB assinado em dist-android/ (usa versionCode atual)
.\android.cmd release

:: Incrementar versionCode (+1) e compilar AAB assinado em dist-android/
.\android.cmd release-next
```

Detalhes de emulador, verificação offline, AdMob e envio à Play Store: **[`docs/ANDROID.md`](docs/ANDROID.md)** e **[`docs/PLAYSTORE.md`](docs/PLAYSTORE.md)**.

---

## 5. Checklist Rápido Antes de Finalizar uma Tarefa

- [ ] Mudanças no frontend verificadas com `npm test` e `npm run build` em `frontend/` (e `npm run test:browser` quando afetar fluxos de UI).
- [ ] Mudanças no backend verificadas com os testes correspondentes em `backend/tests/`.
- [ ] Mudanças que afetem Android verificadas com `.\android.cmd debug` (e `.\android.cmd install` quando houver dispositivo/emulador).
- [ ] `docs/privacy-policy.html` sincronizado se `frontend/public/privacy.html` foi alterado.
- [ ] Documentação em `docs/` e `CHANGELOG.md` atualizada se houve mudança em API, env vars, scripts ou permissões.
- [ ] `git status` livre de segredos, bancos locais, logs e temporários.
