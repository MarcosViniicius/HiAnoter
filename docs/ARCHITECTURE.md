# 🏗️ HiAnoter — Arquitetura e Lógica Interna

> **Guia técnico autossuficiente para desenvolvedores e agentes de IA.**
> Descreve módulos, contratos, banco de dados, pipeline de transcrição/resumo, pré-processamento de áudio, segurança, frontend e a arquitetura embarcada Android.

---

## 1. Visão Geral

O **HiAnoter** é uma plataforma unificada (**Desktop/Web + App Android**) de gravação, transcrição (local ou nuvem), análise multimodal de documentos, sumarização científica, mapas mentais e chat contextual com IA.

```mermaid
flowchart LR
    UI["Frontend React 18 + Vite<br/>(Web ou Capacitor WebView)"]
    API["FastAPI + Uvicorn<br/>(PC :8000 ou Android 127.0.0.1:8765)"]
    DB[("SQLite + DATA_DIR<br/>(uploads, audio, docs, models)")]
    Q["PipelineQueue (asyncio)<br/>+ EventHub (SSE)"]
    STT["Transcrição<br/>Local (Whisper) ou Nuvem"]
    LLM["IA / Resumos / Mapas / Chat<br/>(OpenRouter, OpenAI, Gemini, Custom)"]
    EXT["Exportações<br/>Notion, MD, Obsidian, Anki, SRT/VTT, Webhooks"]

    UI <-->|HTTP + SSE| API
    API <--> DB
    API --> Q
    Q --> STT
    Q --> LLM
    API --> EXT
```

### Princípios de Design

- **Árvore compartilhada e camadas de plataforma**: `frontend/src` e `backend/app` atendem à web/desktop e ao app Android com versão única em `VERSION` e dependências compartilhadas em `backend/requirements-core.txt` (lido automaticamente pelo Gradle/Chaquopy). Todo desvio nativo fica isolado em `backend/app/platform.py` e `frontend/src/lib/platform.ts`.
- **Execução nativa sem Docker**: no desktop, um único processo Uvicorn serve a API e o bundle estático (`frontend/dist`). No Android, o Chaquopy 17 (CPython 3.13) roda o mesmo FastAPI embarcado em `127.0.0.1:8765`.
- **Configuração viva**: `get_settings()` mescla `.env`/variáveis de ambiente com `<DATA_DIR>/settings.json` a cada chamada, com segredos cifrados em repouso (`v2:` via `services/crypto.py`).
- **Resiliência por etapas**: falha no resumo não apaga a transcrição; falha na transcrição mantém o áudio salvo para nova tentativa sem reimportar; jobs interrompidos são recuperados no boot.

---

## 2. Stack Tecnológica

| Camada | Desktop / Web | Android Embarcado (`com.hianoter.app`) |
|---|---|---|
| **Interface** | React 18 · Vite · TypeScript · Tailwind · TanStack Query | Mesma SPA empacotada via **Capacitor 8** (`https://localhost`) |
| **Backend / API** | Python 3.11+ · **FastAPI** · Uvicorn | Mesmo `backend/app` via **Chaquopy 17** (CPython 3.13) |
| **Banco de Dados** | **SQLAlchemy 2.0 async + aiosqlite** (`<DATA_DIR>/hinoter.db`) | Mesmo SQLite em `<files>/hianoter-data/hinoter.db` |
| **Transcrição Local** | `faster-whisper` (CUDA/CPU) ou `pywhispercpp` (Vulkan/Metal/CPU) | `whisper.cpp` v1.9.5 compilado via **NDK/CMake + JNI** (janelas 30 s) |
| **Transcrição Nuvem** | OpenRouter, OpenAI, Groq, API customizada ou Gateway Patrocinado | Mesmos provedores + suporte a chave patrocinada AES-GCM ou Gateway |
| **Áudio / Codecs** | **FFmpeg** (normalização FLAC/Opus/WAV + pré-processamento Silero VAD/DNSMOS) | **MediaCodec** (`AudioTools.java`) + pré-processamento offline (`android_audio_preprocessing.py`) |
| **Documentos / PDF** | `PyMuPDF` / `pypdf` + Office + OCR opcional (`pytesseract`) | `pypdf` + `PdfRenderer` nativo (páginas escaneadas enviadas ao LLM multimodal) |

No desktop, o OCR opcional de imagens usa o executável Tesseract. Instale o Tesseract no sistema e disponibilize o executável no `PATH`, com os idiomas `por` e `eng` para fotos e capturas em português e inglês. A extração corrige a orientação EXIF e tenta outra segmentação quando a primeira leitura sai vazia.
| **Tempo Real** | SSE (`EventHub` + reconexão exponencial) | Mesmo SSE + Foreground Services (`microphone`, `mediaProcessing`/`dataSync`) |

---

## 3. Estrutura de Módulos

```text
backend/
├── sponsored_gateway.py            # Serviço separado (cotas SQLite + proxy OpenRouter)
├── reset_auth.py                   # CLI de recuperação de senha/token
├── app/
│   ├── main.py                     # FastAPI app, lifespan, middleware auth, CORS, SPA serving
│   ├── config.py                   # Settings (env + settings.json), FieldSpec, modos own/sponsored
│   ├── database.py                 # Engine async, init_db, PRAGMA foreign_keys, migrações leves
│   ├── models.py                   # 7 tabelas SQLAlchemy ORM
│   ├── schemas.py                  # Contratos Pydantic de entrada/saída
│   ├── device.py                   # Detecção GPU (NVIDIA/AMD/Intel/Apple/Android) + engine
│   ├── events.py                   # EventHub (pub/sub SSE thread-safe + disparo de webhooks)
│   ├── queue.py                    # PipelineQueue (1–4 workers, deduplicação, cancelamento)
│   ├── pipeline.py                 # Orquestração do processamento e recuperação de órfãos
│   ├── routes/
│   │   ├── auth.py                 # /api/auth/* (status, login, definir/remover senha)
│   │   ├── backup.py               # /api/backup/* (export/validate/import de settings e full)
│   │   ├── health.py               # /api/health (hardware, versão, status FFmpeg)
│   │   ├── recordings.py           # /api/recordings/* (upload, materiais, docs, SSE, chat, exports)
│   │   ├── settings.py             # /api/settings/* (CRUD, reset, diagnóstico, catálogo modelos)
│   │   └── storage.py              # /api/storage/* (uso em disco, compactação, expiração modelos)
│   └── services/
│       ├── transcription.py        # Transcrição local (3 engines) e nuvem (4 provedores + retry)
│       ├── audio_preprocessing.py  # Pré-processamento desktop (FFmpeg + VAD + DNSMOS opcional)
│       ├── android_audio_preprocessing.py # Ganho adaptativo offline por blocos de 10 s (Android)
│       ├── audio_echo.py / audio_quality.py # Detecção de eco e métricas perceptuais
│       ├── android_native.py       # Ponte Python ↔ Java (Chaquopy) para JNI/MediaCodec/FGS
│       ├── ffmpeg.py               # Normalização de áudio (delega p/ MediaCodec no Android)
│       ├── summarize.py            # Resumos em 5 estilos, chunking, consolidação, mapas e chat
│       ├── summary_job.py          # Jobs canceláveis de resumo e mapa mental em background
│       ├── summary_prompts.py      # Prompts científicos (ANSI/NISO, Cochrane, IMRaD, GRADE, Fichamento)
│       ├── retrieval.py            # Recuperação lexical BM25 sem dependências externas
│       ├── extractors.py / youtube.py / document_processors/* # PDF, Office, imagens e contexto multimodal
│       ├── auth.py / crypto.py     # Hash PBKDF2, sessão HMAC e cifragem v2 de segredos
│       ├── backup_service.py       # Pacotes de backup/restauração validados
│       ├── storage.py / model_cache.py # Uso de disco, compactação FLAC/Opus e TTL de modelos
│       ├── diagnostics.py / model_list.py # "Testar configuração" e cache de modelos por provedor
│       ├── export_md.py / notion.py / webhooks.py # Exportações e notificações assinadas
frontend/
├── src/
│   ├── App.tsx / main.tsx / types.ts
│   ├── context/                    # ThemeContext, LiveRecordingContext
│   ├── hooks/                      # queries, useRecordingLive, useSettings, useCanvasViewport, etc.
│   ├── services/                   # liveRecordingService (gravação web + Foreground Service)
│   ├── lib/                        # api, admob, native, native-files, reconnectingSse, ui-language, etc.
│   └── components/                 # Telas lazy-loaded, modais, mindmap/*, ui/*
└── android/app/src/main/
    ├── python/android_boot.py      # Inicializa Uvicorn embarcado (127.0.0.1:8765)
    ├── cpp/                        # CMakeLists.txt + hianoter_whisper.cpp (JNI -> whisper.cpp)
    └── java/com/hianoter/app/      # MainActivity, HianoterNative, AudioTools, TranscriptionService,
                                    # AdMobPlugin, AudioDownloadPlugin, BundledOpenRouter, InterfaceLanguagePlugin
```

---

## 4. Configuração Viva e Segurança (`config.py`, `auth.py`, `crypto.py`)

### Precedência e Persistência

```text
Variáveis de ambiente / backend/.env   ──▶   <DATA_DIR>/settings.json (maior precedência)
```

- `DATA_DIR` padrão: `~/.hinoter-lite/data` no desktop; `<files>/hianoter-data` no Android.
- Banco padrão (`resolved_database_url`): `<DATA_DIR>/hinoter.db`.
- **Segredos em repouso**: campos `secret` são cifrados com `services/crypto.py` (`v2:<nonce+HMAC>`) antes de ir ao `settings.json`. A API nunca devolve valores secretos em texto puro ao frontend — apenas `set: bool`. No `PATCH`, `"__unchanged__"` mantém o valor e `"__clear__"` remove o segredo.
- **Autenticação opcional**: o middleware em `backend/app/main.py` protege `/api/*` (isentando `/api/health`, `/api/auth/status` e `/api/auth/login`) quando há senha (`auth_credentials` com PBKDF2-SHA256) e/ou `AUTH_TOKEN` configurado. Aceita `Authorization: Bearer`, `X-Auth-Token` ou `?token=` (para SSE, `<audio>` e downloads).
- **Motores independentes**: `default_transcription_provider` e `default_llm_provider` definem os padrões. Cada operação pode escolher outro motor. Configurações antigas continuam usando `usage_mode` como padrão quando os novos campos estão vazios. A opção HiAnoter usa o gateway HTTPS ou a chave OpenRouter embutida no Android (`BundledOpenRouter.java`).

---

## 5. Modelo de Dados (SQLite — `backend/app/models.py`)

Todas as datas são persistidas e devolvidas em UTC (`UTCDateTime`). `init_db()` ativa `PRAGMA foreign_keys=ON` e aplica migrações leves (`ALTER TABLE`) mantendo compatibilidade com bancos existentes.

| Tabela | Papel | Principais colunas / observações |
|---|---|---|
| `recordings` | Gravações e sessões de estudo | `id` (UUID), `title`, `original_file_path`, `file_path`, `status` (`DRAFT`, `QUEUED`, `TRANSCRIBING`, `SUMMARIZING`, `COMPLETED`, `FAILED`), `progress_pct`, `raw_transcript`, `transcript_segments` (JSON), `summary_style`, `summary_markdown`, `action_items`, `mindmap_json`, `transcription_provider`, `llm_provider`, `whisper_model`, `language`, `audio_preprocessing`, `original_audio_protected`, `notion_*` |
| `transcription_versions` | Histórico versionado de transcrições | FK `recording_id` (CASCADE), `version_number`, `engine`, `model_name`, `raw_transcript`, `transcript_segments`, `status` |
| `summary_versions` | Histórico versionado de resumos/mapas | FK `recording_id` (CASCADE), FK `transcription_version_id`, `version_number`, `style`, `model_name`, `summary_markdown`, `mindmap_json`, `action_items`, `llm_cost_usd`, `context_docs_count` |
| `recording_documents` | Documentos multimodais anexados | FK `recording_id` (CASCADE), `doc_type` (`pdf`, `image`, `text`, `url`), `filename`, `file_path`, `manifest_path`, `content_text`, `token_count`, `pages_count`, `structure_json`, `diagnostics` |
| `recording_chat_messages` | Chat contextual persistido | FK `recording_id` (CASCADE), `role` (`user`/`assistant`), `content`, `created_at` |
| `app_secrets` | Metadados cifrados de segredos | `id`, `provider`, `encrypted_value`, `sha256_hash`, `masked_preview`, `is_configured` |
| `auth_credentials` | Senha de acesso | `id="password"`, `password_hash` (`pbkdf2_sha256$...`), `iterations` |

---

## 6. Pipeline de Processamento, Áudio e IA

### 6.1 Fluxo da Fila (`queue.py` + `pipeline.py`)

1. Upload (`POST /api/recordings/upload`) cria a gravação como `DRAFT` (para anexar documentos antes) ou enfileira imediatamente (`QUEUED`).
2. `PipelineQueue` executa de 1 a 4 workers (`pipeline_concurrency`) com deduplicação ativa durante a execução e suporte a cancelamento (`POST /api/recordings/{id}/transcription/cancel`).
3. **Preparação de áudio**:
   - Desktop: FFmpeg normaliza para FLAC (padrão), Opus ou WAV 16 kHz mono; se **Melhorar compreensão do áudio** estiver ativo, `audio_preprocessing.py` analisa trechos com Silero VAD (+ DNSMOS se configurado), atenua eco estável ou aplica ganho seletivo preservando o arquivo original e o alinhamento temporal.
   - Android: mantém o arquivo original para reprodução; `AudioTools.java` (MediaCodec) decodifica para PCM 16 kHz apenas na transcrição, com ganho adaptativo offline opcional (`android_audio_preprocessing.py`, máx. 18 dB) ou codificação M4A/AAC para envio à nuvem.
4. **Transcrição**: atualiza `progress_pct` em tempo real no SQLite e publica eventos no `EventHub` (SSE). Na nuvem, trata `incomplete chunked read` e falhas transitórias respeitando `Retry-After`.
5. **Auto-resumo**: quando `auto_summarize=true` e a sessão solicita resumo, `summary_job.py` dispara o resumo em background sem bloquear a fila de transcrição. Falhas no LLM registram `summary_error_message` mantendo o registro `COMPLETED`.
6. **Recuperação no boot**: `recover_stale_recordings()` reenfileira transcrições interrompidas e marca resumos interrompidos para nova tentativa segura.

### 6.2 Resumos, Mapas Mentais e Chat

- **5 estilos científicos** (`summary_prompts.py`): `ABSTRACT`, `PLAIN_LANGUAGE`, `STRUCTURED_IMRAD`, `CRITICAL_APPRAISAL`, `ANNOTATED`. Transcrições longas passam por chunking por segmento (`llm_chunk_token_limit`) e consolidação final. Action items são extraídos de `<action_items>...</action_items>`.
- **Mapas mentais**: estrutura hierárquica normalizada renderizada em duas visualizações (`RadialMindmapCanvas` e `HorizontalTreeCanvas`), com suporte a gestos de dois dedos no mobile, exportação Mermaid e PNG.
- **Chat contextual**: utiliza `services/retrieval.py` (BM25 lexical) para selecionar trechos relevantes da transcrição e dos documentos anexados sem estourar a janela de contexto.

---

## 7. Arquitetura Embarcada no Android

```text
WebView Capacitor 8 (https://localhost)
   │  HTTP + SSE
   ▼
Uvicorn / FastAPI (127.0.0.1:8765 · Chaquopy 17 · CPython 3.13)
   ├── android_boot.py            -> define HIANOTER_ANDROID=1, DATA_DIR e inicia o servidor
   ├── services/android_native.py -> ponte Python ↔ Java (Chaquopy)
   │     ├── HianoterNative.java  -> JNI -> hianoter_whisper.cpp -> whisper.cpp v1.9.5
   │     ├── AudioTools.java      -> MediaCodec (PCM 16 kHz / M4A AAC)
   │     └── TranscriptionService -> Foreground Service (mediaProcessing / dataSync)
   ├── Plugins Capacitor e utilitários nativos
   │     ├── AdMobPlugin.java     -> Banners adaptáveis + consentimento UMP + gate de modo patrocinado
   │     ├── AppUpdateController / AppUpdatePolicy -> Google Play In-App Updates (flexível → obrigatória em 7 dias)
   │     ├── AudioDownloadPlugin  -> Salvar áudio na pasta Downloads / MediaStore
   │     ├── BundledOpenRouter    -> Descriptografa chave patrocinada AES-GCM
   │     └── InterfaceLanguagePlugin -> Sincroniza idioma da UI (pt-BR / en)
   └── document_processors/android_pdf.py -> pypdf + PdfRenderer
```

- **Build integrado**: a tarefa `:app:syncWebAssets` no Gradle recompila `frontend/src` quando entradas mudam e sincroniza para o Capacitor; outra tarefa espelha `backend/app` para o Chaquopy.
- **Conformidade Google Play**: `targetSdk 36`, ABIs 64-bit (`arm64-v8a`, `x86_64`), alinhamento de página ELF **16 KB** (`-Wl,-z,max-page-size=16384`).
- **Modo servidor remoto**: `hinoter_server_url` no `localStorage` permite redirecionar o app Android para uma instância desktop/VPS na rede, com botão **Usar neste aparelho** para voltar ao motor embarcado.

---

## 8. Armazenamento, Backup e Observabilidade

- **Armazenamento (`/api/storage`)**: calcula uso por categoria (`audio`, `uploads`, `documents`, `models`, `db`, `temp`), compacta áudios antigos para FLAC/Opus, remove arquivos órfãos e aplica expiração de modelos Whisper (`model_retention_days`, padrão 30 dias, preservando o modelo ativo).
- **Backup e Restauração (`/api/backup`)**: exporta, valida e importa tanto apenas configurações quanto a biblioteca completa (banco + arquivos).
- **Webhooks (`services/webhooks.py`)**: dispara POST JSON assinado com `X-HiAnoter-Signature: sha256=<hmac>` nos eventos `done`, `error`, `notion_updated` e `deleted` mesmo sem clientes SSE conectados.
