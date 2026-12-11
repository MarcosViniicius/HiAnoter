# 🔌 HiAnoter — Referência da API e Variáveis de Ambiente

Referência completa dos endpoints HTTP/SSE do servidor principal (`backend/app/main.py`), do gateway patrocinado (`backend/sponsored_gateway.py`), autenticação, eventos e variáveis de ambiente.

---

## 1. Autenticação

Quando há senha definida (`POST /api/auth/password`) ou `AUTH_TOKEN` configurado, todas as rotas sob `/api/*` exigem credencial — exceto:
- `GET /api/health`
- `GET /api/auth/status`
- `POST /api/auth/login`

Formas aceitas para envio do token (token de sessão obtido em `/api/auth/login` ou `AUTH_TOKEN` estático):
1. Header `Authorization: Bearer <token>`
2. Header `X-Auth-Token: <token>`
3. Query parameter `?token=<token>` (usado por `EventSource`/SSE, `<audio>` e links de download)

No Android, a troca de servidor encerra a sessão de acesso anterior. A fila offline preserva a captura se o envio receber HTTP 401 e volta a usar o mesmo ID após a autenticação.

---

## 2. Endpoints do Servidor Principal

### 2.1 Saúde e Autenticação

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/health` | Status do servidor, versão, hardware detectado (`device`, GPU/CPU/engine), `whisper_model`, `max_upload_mb` e disponibilidade do FFmpeg |
| `GET` | `/api/auth/status` | Retorna `{enabled, password_set, static_token_set}` |
| `POST` | `/api/auth/login` | Valida `{password}` e retorna `{token}` de sessão |
| `POST` | `/api/auth/password` | Define ou altera a senha de acesso (mín. 8 caracteres; armazenada como hash PBKDF2) |
| `DELETE` | `/api/auth/password` | Remove a senha de acesso |

### 2.2 Gravações, Upload e Processamento (`/api/recordings`)

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/api/recordings/upload` | Upload multipart de áudio/vídeo (`mp3`, `m4a`, `wav`, `ogg`, `webm`, `mp4`, `flac`, `aac`, `wma`); aceita modo rascunho ou processamento imediato, idioma, provedor/modelo e `audio_preprocessing` |
| `POST` | `/api/recordings/materials` | Cria sessão de estudo baseada em documentos/PDFs/notas (sem áudio) |
| `GET` | `/api/recordings` | Lista gravações com `limit` e `offset`, prévia do resumo e `queue_position`. A busca literal `q` e os filtros de status, materiais, projeto, grupo e data são aplicados antes da paginação. `active_only=true` inclui sessões na fila, transcrevendo ou resumindo. |
| `GET` | `/api/recordings/{id}` | Detalhe completo (transcrição, segmentos, resumo, mapa mental, documentos, versões) |
| `POST` | `/api/recordings/{id}/process` | Inicia o processamento de um rascunho (`DRAFT`) |
| `POST` | `/api/recordings/{id}/transcribe` | Cria uma nova versão com o provedor, modelo, idioma, pré-processamento e IA de geração escolhidos |
| `POST` | `/api/recordings/{id}/transcription/cancel` | Cancela uma transcrição em andamento ou na fila |
| `POST` | `/api/recordings/{id}/retry` | Reenfileira gravação `FAILED` ou `COMPLETED` sem resumo |
| `GET` | `/api/recordings/{id}/audio` | Streaming de áudio com suporte a `Range: bytes=` |
| `GET`/`HEAD` | `/api/recordings/{id}/audio/download` | Download em `?format=original` (padrão), `stored` ou num formato anunciado pelo servidor |
| `GET` | `/api/recordings/{id}/history` | Lista versões de transcrição e resumo da gravação |
| `POST` | `/api/recordings/{id}/select-version` | Define qual versão de transcrição/resumo fica ativa |
| `GET` | `/api/recordings/{id}/search` | Busca lexical BM25 dentro dos segmentos da gravação |
| `DELETE` | `/api/recordings/{id}` | Remove gravação e arquivos associados sob `DATA_DIR` (bloqueado se em processamento) |
| `DELETE` | `/api/recordings` | Exclusão em lote (`{"ids": [...]}` ou `{"all": true}`); pula itens ativos |

As escolhas de transcrição e geração são independentes. No upload, use os parâmetros de consulta `transcription_provider` e `llm_provider`. Em `POST /api/recordings/{id}/process`, passe os mesmos nomes no JSON. O endpoint `/transcribe` recebe `provider` para a transcrição e `llm_provider` para a geração após retranscrever.

- Em `POST /api/recordings/upload`, o campo multipart `file` pode ser seguido de campos `audio_parts` para os trechos retomados. O servidor reúne os trechos na ordem recebida, em um arquivo WAV. O limite de envio considera todos os trechos.
- `GET /api/recordings/{id}/history` informa `engine` e `model_name` por transcrição e `provider` e `model_name` por resumo. O campo `provider` pode vir nulo em versões anteriores. Para a API do HiAnoter, `model_name` fica vazio no histórico e `whisper_model` fica nulo nos dados da sessão.
- `POST /api/library/sessions/{id}/cards/generate` gera flashcards com IA a partir da versão ativa do conteúdo. O corpo JSON pode indicar `llm_provider`. Os flashcards e seu progresso continuam na sessão.

A fila offline envia `offline_id` (UUID) com `deferred=true` no upload. O multipart pode incluir campos `attachments` repetidos e `notes_json` com uma lista de notas. Repetir o mesmo UUID retorna a gravação já criada. Envie `only_draft: true` em `/process` para retomar com segurança após uma interrupção no envio.

O upload aceita `project_id` na consulta e os campos `transcription_context` e `transcription_terms` no corpo multipart. A listagem aceita `project_id`, `group_id`, `start_date` e `end_date`, além de busca e paginação. O período usa datas UTC inclusivas.

Os recursos de organização e estudo usam `/api/library`. Use `/groups` e `/projects` para consultar e criar grupos e projetos e `PUT /projects/{id}` para atualizar um projeto. `PATCH /sessions/{id}` aceita vínculo, contexto e versões manuais do mapa (`mindmap`) e do gráfico (`chart`). Envie `null` no campo visual para restaurar o resultado gerado. Os cartões ficam em `/sessions/{id}/cards` e a revisão usa `POST /cards/{id}/review?rating=again|good|easy`.

- **Transcrição** aceita `hianoter`, `local`, `openrouter`, `openai`, `groq` e `custom`.
- **Geração** aceita `hianoter`, `openrouter`, `openai`, `gemini`, `freellmapi` e `custom`. Em sessões de áudio, use `llm_provider=none` para pular o resumo automático. O resumo automático também respeita `AUTO_SUMMARIZE`.

### 2.3 Documentos Multimodais (`/api/recordings/{id}/documents`)

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/api/recordings/{id}/documents/upload` | Anexa um documento (PDF, Office, imagem, texto) |
| `POST` | `/api/recordings/{id}/documents/batch` | Anexa múltiplos documentos em lote |
| `POST` | `/api/recordings/{id}/documents/note` | Cria uma nota de texto vinculada à gravação |
| `GET` | `/api/recordings/{id}/documents` | Lista documentos anexados |
| `GET` | `/api/recordings/{id}/documents/{doc_id}/manifest` | Retorna o manifesto estruturado de páginas/ativos do documento |
| `GET` | `/api/recordings/{id}/documents/{doc_id}/assets/{asset_type}/{filename}` | Serve imagem/ativo renderizado de uma página |
| `GET` | `/api/recordings/{id}/documents/{doc_id}/original` | Baixa o arquivo original anexado à sessão |
| `DELETE` | `/api/recordings/{id}/documents/{doc_id}` | Remove o documento e seus arquivos |

Nos resumos, mapas e chats, o HiAnoter usa fotos JPEG, PNG, WebP e páginas escaneadas de PDF como contexto visual. Escolha um modelo de geração com entrada de imagem no OpenRouter, OpenAI, Gemini ou em um endpoint compatível. Imagens locais são enviadas na própria requisição. Para resumos com `selected_document_ids`, a seleção vale para texto e imagens.

Cada requisição leva até 6 imagens, com limite de 8 MiB por imagem e 12 MiB no total antes da codificação. Nos fluxos com transcrição, OCR ou outros materiais, o modelo pode continuar com o texto disponível se recusar a entrada visual. Uma síntese baseada só em imagens informa quando precisa de um modelo compatível.

### 2.4 Resumos, Mapas Mentais, Chat e Exportações

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/api/recordings/{id}/summarize` | Gera ou regenera resumo em background (estilos: `ABSTRACT`, `PLAIN_LANGUAGE`, `STRUCTURED_IMRAD`, `CRITICAL_APPRAISAL`, `ANNOTATED`) |
| `POST` | `/api/recordings/{id}/summary/cancel` | Cancela job de resumo em andamento |
| `POST` | `/api/recordings/{id}/mindmap` | Gera ou regenera mapa mental JSON em background |
| `POST` | `/api/recordings/{id}/chat` | Envia pergunta contextual (usa BM25 sobre transcrição + documentos) e persiste o diálogo |
| `GET` | `/api/recordings/{id}/chat` | Retorna o histórico cronológico do chat |
| `DELETE` | `/api/recordings/{id}/chat` | Limpa o histórico do chat da gravação |
| `GET` | `/api/recordings/{id}/export/markdown` | Exporta resumo + tarefas + transcrição em Markdown (`?obsidian=true` adiciona front-matter YAML) |
| `GET` | `/api/recordings/{id}/export/anki` | Exporta flashcards TSV para importação no Anki |
| `GET` | `/api/recordings/{id}/export/srt` | Exporta legendas sincronizadas `.srt` |
| `GET` | `/api/recordings/{id}/export/vtt` | Exporta legendas sincronizadas `.vtt` |
| `GET` | `/api/recordings/{id}/export/chat` | Exporta conversa do chat em Markdown |
| `POST` | `/api/recordings/{id}/export-notion` | Cria a página da sessão no Notion ou atualiza sua seção de exportação com transcrição, resumo, tarefas, notas de texto, mapa e gráfico disponíveis |

O destino do Notion aceita o ID ou a URL do banco. Em bancos com várias fontes de dados, informe o ID da fonte escolhida e conecte a integração ao banco. Os reenvios substituem a seção “Conteúdo do HiAnoter” criada pela integração na mesma página. Edite anotações manuais fora dessa seção para preservá-las em atualizações.

Em `/summarize`, `/mindmap` e `/chat`, use `llm_provider` no JSON para escolher a IA da operação. Se omitido, o servidor usa o provedor de geração salvo na sessão ou o padrão global.

### 2.5 Tempo Real (Server-Sent Events)

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/recordings/events/stream` | Stream SSE global de eventos de gravações (usado para sincronizar lista, buscas e detalhes) |
| `GET` | `/api/recordings/{id}/stream` | Stream SSE dedicado de uma gravação específica |

Formato dos eventos SSE:
```text
event: progress
data: {"status": "TRANSCRIBING", "progress_pct": 42}

event: done
data: {"status": "COMPLETED"}

event: error
data: {"status": "FAILED", "error_message": "..."}
```

### 2.6 Configurações, Armazenamento e Backup

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/settings` | Lista todos os campos (`FieldSpec` + valor atual; segredos retornam apenas `set: bool`) |
| `PATCH` | `/api/settings` | Atualiza overrides em `<DATA_DIR>/settings.json` com validação Pydantic e rollback em erro de device/Whisper |
| `POST` | `/api/settings/reset` | Limpa overrides do `settings.json` |
| `POST` | `/api/settings/test` | Diagnóstico completo (FFmpeg, motor de transcrição e chamada de teste à IA, aceitando overrides do formulário) |
| `GET` | `/api/settings/models` | Catálogo de modelos do provedor selecionado (cache por provedor/endpoint/credencial; `?force=1` força atualização) |
| `GET` | `/api/storage/usage` | Uso de disco por categoria (`audio`, `uploads`, `documents`, `models`, `db`, `temp`) |
| `GET` | `/api/storage/audio-formats` | Informa `download_formats` e `storage_formats` disponíveis no servidor atual |
| `POST` | `/api/storage/compact` | Converte áudios concluídos quando houver economia, remove órfãos e modelos expirados |
| `POST` | `/api/storage/evict-models` | Remove modelos Whisper sem uso (respeita `model_retention_days` ou `?retention_days=N`) |
| `GET` | `/api/storage/models` | Lista modelos gerenciados com `key`, `bytes`, `last_used` e `in_use` |
| `DELETE` | `/api/storage/models/{key}` | Remove um modelo local pelo identificador e retorna `freed_bytes`. Retorna 409 durante uso ou carregamento |
| `GET` | `/api/backup/settings/export` | Exporta configurações (JSON) |
| `POST` | `/api/backup/settings/validate` | Valida pacote de configurações antes de importar |
| `POST` | `/api/backup/settings/import` | Importa configurações validadas |
| `GET` | `/api/backup/full/export` | Exporta o banco, os áudios disponíveis, os anexos e as páginas ou imagens renderizadas em ZIP |
| `POST` | `/api/backup/full/validate` | Valida arquivo ZIP de backup completo |
| `POST` | `/api/backup/full/import` | Restaura o ZIP. Se a biblioteca falhar ao persistir, os arquivos existentes são preservados e as configurações ficam como estavam. |

- `format=original` entrega o upload original quando disponível e recorre à cópia armazenada. `format=stored` prioriza a cópia armazenada. A conversão é feita no GET, usa arquivo temporário e preserva a sessão. O HEAD informa nome e tipo sem converter. Navegadores e clientes podem ler o nome no `Content-Disposition` e o cliente Android também usa `X-HiAnoter-Filename` em UTF-8 percent-encoded.
- `auto_compact_days` vai de 0 a 365, com padrão 0 (desativado). Ao habilitar ou mudar o intervalo, o próximo vencimento é contado a partir da mudança. O processo verifica o vencimento enquanto roda e guarda o horário em `DATA_DIR` para retomar após reiniciar. `GET /api/storage/usage` retorna `last_auto_compaction_at` após uma execução automática. A rotina periódica só compacta o áudio de sessões concluídas, preserva originais conforme `keep_original_upload` ou proteção do áudio e evita recomprimir fontes já comprimidas com perda.

---

## 3. Endpoints do Gateway Patrocinado (`backend/sponsored_gateway.py`)

Serviço separado compatível com OpenAI (`/v1/*`), com validação estrita de tamanho e cota diária em SQLite:

| Método | Rota | Limite | Descrição |
|---|---|---|---|
| `POST` | `/v1/audio/transcriptions` | 20 MB (`.m4a`, `.mp4`, `.mp3`, `.wav`) | Encaminha transcrição para `openai/whisper-large-v3-turbo` no OpenRouter |
| `POST` | `/v1/chat/completions` | 768 KB (máx. 12 msgs, `max_tokens` ≤ 8192) | Encaminha resumo/chat (sem streaming) para `~deepseek/deepseek-flash-latest` no OpenRouter |

---

## 4. Webhooks

Quando `WEBHOOK_URL` está configurado, o `EventHub` envia um `POST` JSON assíncrono nos eventos `done`, `error`, `notion_updated` e `deleted`.
Se `WEBHOOK_SECRET` estiver definido, inclui o cabeçalho:

```text
X-HiAnoter-Signature: sha256=<HMAC-SHA256 hex do corpo bruto>
```

---

## 5. Variáveis de Ambiente

Todas as variáveis de runtime podem ser definidas no ambiente do processo ou em `backend/.env` (consulte [`backend/.env.example`](../backend/.env.example)). Valores salvos via interface em `<DATA_DIR>/settings.json` têm precedência.

### Servidor Principal (`backend/app/config.py`)

| Variável | Padrão | Descrição |
|---|---|---|
| `DATA_DIR` | `~/.hinoter-lite/data` | Diretório raiz de dados (banco, uploads, áudio, documentos, modelos, `settings.json`) |
| `DATABASE_URL` | *(vazio → `<DATA_DIR>/hinoter.db`)* | URL SQLAlchemy explícita (exige reinício) |
| `MAX_UPLOAD_MB` | `300` | Tamanho máximo de upload em MB |
| `THEME` | `system` | Tema padrão (`system`, `light`, `dark`) |
| `AUDIO_FORMAT` | `flac` | Formato do áudio normalizado (`flac`, `opus`, `wav`) |
| `KEEP_ORIGINAL_UPLOAD` | `true` | Mantém ou descarta o upload bruto após normalização |
| `MODEL_RETENTION_DAYS` | `30` | Dias sem uso para remoção automática de modelos Whisper (`0` = nunca) |
| `USAGE_MODE` | `own` | Modo de uso (`own` ou `sponsored`) |
| `SPONSORED_API_URL` | *(vazio)* | URL HTTPS terminada em `/v1` do gateway patrocinado |
| `TRANSCRIPTION_PROVIDER` | `openrouter` | Provedor padrão (`local`, `openrouter`, `openai`, `groq`, `custom`) |
| `WHISPER_MODEL` | `large-v3` (`.env.example`: `small`) | Modelo Whisper local (`tiny`, `base`, `small`, `medium`, `large-v3-turbo`, `large-v3`) |
| `WHISPER_DEVICE` | `auto` | Dispositivo (`auto`, `cuda`, `cpu`) |
| `WHISPER_ENGINE` | `auto` | Motor local (`auto`, `faster-whisper`, `whisper-cpp`) |
| `WHISPER_LANGUAGE` | *(vazio = auto)* | Código ISO de idioma padrão (ex.: `pt`, `en`) |
| `WHISPER_MODE` | `fast` | Preset de velocidade (`fast`, `balanced`, `quality`, `custom`) |
| `AUDIO_PREPROCESSING_DNSMOS_MODEL` | *(vazio)* | Caminho local para `sig_bak_ovr.onnx` (estimativa perceptual DNSMOS no desktop) |
| `LLM_PROVIDER` | `openrouter` | Provedor de IA (`openrouter`, `openai`, `gemini`, `freellmapi`, `custom`) |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | *(vazio)* / `anthropic/claude-3.5-sonnet` | Credencial e modelo OpenRouter |
| `OPENAI_API_KEY` / `GEMINI_API_KEY` / `FREELLMAPI_API_KEY` / `GROQ_API_KEY` | *(vazio)* | Chaves dos provedores respectivos |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | *(vazio)* | Endpoint customizado compatível com OpenAI (ex.: Ollama `http://localhost:11434/v1`) |
| `DEFAULT_TRANSCRIPTION_PROVIDER` | vazio | Motor de transcrição padrão, incluindo `hianoter`. Vazio segue `USAGE_MODE` e `TRANSCRIPTION_PROVIDER` legados |
| `DEFAULT_LLM_PROVIDER` | vazio | Motor de geração padrão, incluindo `hianoter`. Vazio segue `USAGE_MODE` e `LLM_PROVIDER` legados |
| `OPENAI_LLM_MODEL`, `GEMINI_LLM_MODEL`, `FREELLMAPI_MODEL`, `CUSTOM_LLM_MODEL` | vazio (`auto` no FreeLLMAPI) | Modelo de geração salvo por provedor |
| `FREELLMAPI_MODE` | `embedded` | `embedded` roda o roteador gratuito local no próprio dispositivo (Desktop e Android, sem chave); `external` conecta a uma instância FreeLLMAPI própria |
| `OPENAI_LLM_BASE_URL`, `GEMINI_LLM_BASE_URL`, `FREELLMAPI_BASE_URL`, `CUSTOM_LLM_BASE_URL` | vazio (`http://localhost:3001/v1` no FreeLLMAPI externo) | Endpoint de geração específico do provedor |
| `CUSTOM_LLM_API_KEY` | vazio | Chave opcional para a IA personalizada |
| `AUTO_SUMMARIZE` | `true` | Gera resumo automaticamente ao concluir transcrição |
| `PIPELINE_CONCURRENCY` | `1` | Número de transcrições simultâneas (`1`–`4`, exige reinício) |
| `AUTH_TOKEN` | *(vazio)* | Token estático opcional para blindar `/api/*` |
| `WEBHOOK_URL` / `WEBHOOK_SECRET` | *(vazio)* | Endpoint e segredo HMAC para webhooks |
| `NOTION_API_KEY` / `NOTION_DATABASE_ID` | *(vazio)* | Integração com Notion |
| `CORS_EXTRA_ORIGINS` | *(vazio)* | Origens CORS adicionais separadas por vírgula |

### Gateway Patrocinado e Build Android

| Variável | Onde usar | Descrição |
|---|---|---|
| `SPONSORED_OPENROUTER_API_KEY` | Gateway (`sponsored_gateway.py`) | Chave OpenRouter dedicada do serviço intermediário |
| `SPONSORED_DAILY_REQUESTS` | Gateway | Cota diária global em UTC (padrão `200`) |
| `SPONSORED_DAILY_REQUESTS_PER_IP` | Gateway | Cota diária por IP em UTC (padrão `30`) |
| `SPONSORED_QUOTA_DB` | Gateway | Caminho do SQLite de cotas (padrão `sponsored-quota.sqlite3`) |
| `HIANOTER_ANDROID_OPENROUTER_API_KEY` | Build Android (`gradle`) | Sobrescreve `frontend/android/sponsored.properties` em builds automatizados |
| `VITE_ADS_PREVIEW` | Build Frontend/Android | `true` exibe apenas os placeholders dos banners AdMob sem carregar anúncios reais |
