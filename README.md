# 🎙️ HiAnoter-Lite

> **Plataforma Open-Source Self-Hosted para Gravação de Áudio ao Vivo, Transcrição Local/Nuvem (Whisper), Resumos Científicos Multimodais, Mapas Mentais Radiais Interativos e Chat com IA Contextual.**

[![License: MIT](https://img.shields.io/badge/License-MIT-teal.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-blue.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688.svg)](https://fastapi.tiangolo.com/)
[![React 18](https://img.shields.io/badge/Frontend-React%2018%20%2B%20Vite-61dafb.svg)](https://reactjs.org/)
[![Whisper](https://img.shields.io/badge/Whisper-Faster--Whisper%20%7C%20OpenRouter-orange.svg)](https://github.com/SYSTRAN/faster-whisper)
[![Theme: Dark & Light](https://img.shields.io/badge/Theme-Dark%20%26%20Light-purple.svg)](#-modo-escuro-e-aparência)

O **HiAnoter** é uma ferramenta pessoal, 100% gratuita e de código aberto voltada para estudantes, pesquisadores e profissionais que precisam transformar aulas, reuniões, conferências e anotações de áudio/documentos em conhecimento estruturado, mapas conceituais e anotações acionáveis.

---

## ⚡ Como Iniciar a Aplicação

Você pode iniciar o **HiAnoter** de duas formas: através dos **comandos rápidos / executáveis** (que instalam e configuram tudo automaticamente) ou através dos **comandos manuais de Python e Node.js**.

---

### Método 1: Comandos Rápidos & Executáveis (Recomendado)

O projeto possui scripts inteligentes que verificam e instalam dependências faltantes, preparam o ambiente virtual Python (`.venv`), compilam o frontend e abrem a aplicação pronta para uso em `http://localhost:8000` (e acessível na sua rede local em `http://<IP-DO-PC>:8000`).

#### 🪟 No Windows:

- **Opção A (Duplo clique ou CMD)**:
  Basta dar um duplo clique no arquivo **`run.bat`** (ou abrir o Prompt de Comando e digitar):
  ```cmd
  run.bat
  ```
- **Opção B (PowerShell)**:
  ```powershell
  .\run.ps1
  ```
- **Modo Desenvolvimento (com Hot-Reload no frontend e backend)**:
  ```powershell
  .\run.ps1 -Dev
  ```
- **Modo Aceleração GPU Adicional (Vulkan/whisper.cpp)**:
  ```powershell
  .\run.ps1 -Gpu
  ```

#### 🍎 No macOS / 🐧 No Linux:

Dê permissão de execução e inicie:
```bash
chmod +x run.sh setup.sh
./run.sh
```
- **Modo Desenvolvimento**:
  ```bash
  ./run.sh dev
  ```
- **Modo GPU (Vulkan)**:
  ```bash
  ./run.sh gpu
  ```

> 💡 **Setup Inicial Explícito:** Caso queira apenas preparar as dependências sem subir o servidor, execute `setup.bat` (Windows) ou `./setup.sh` (macOS/Linux).

---

### Método 2: Comandos Manuais (Node.js & Python)

Se você prefere controlar os processos manualmente pelo terminal:

#### 1️⃣ Pré-requisitos
- **Python 3.11+** (instalado e marcado no `PATH`)
- **Node.js 18+** e **npm**
- **ffmpeg** (utilizado para conversão e normalização de áudio)
  - Windows: `winget install Gyan.FFmpeg` ou `choco install ffmpeg`
  - macOS: `brew install ffmpeg`
  - Linux: `sudo apt install ffmpeg`

---

#### 2️⃣ Configurando e Rodando o Backend (Python / FastAPI)

1. **Crie e ative o ambiente virtual:**
   ```bash
   # Criar o ambiente virtual
   python -m venv .venv

   # Ativar no Windows (PowerShell):
   .venv\Scripts\Activate.ps1
   # Ativar no Windows (CMD):
   .venv\Scripts\activate.bat
   # Ativar no macOS / Linux:
   source .venv/bin/activate
   ```

2. **Instale as dependências do backend:**
   ```bash
   pip install --upgrade pip
   pip install -r backend/requirements.txt
   ```

3. **Crie o arquivo de configuração (opcional se for configurar pela interface):**
   ```bash
   cp backend/.env.example backend/.env   # No Windows: copy backend\.env.example backend\.env
   ```

4. **Inicie o servidor FastAPI:**
   ```bash
   uvicorn backend.app.main:app --host 0.0.0.0 --port 8000 --reload
   ```
   *O backend estará rodando em `http://localhost:8000`.*

---

#### 3️⃣ Configurando e Rodando o Frontend (Node.js / Vite / React)

Em uma nova janela de terminal:

1. **Acesse a pasta do frontend e instale as dependências:**
   ```bash
   cd frontend
   npm install
   ```

2. **Para Desenvolvimento com Hot Reload (Vite Dev Server):**
   ```bash
   npm run dev
   ```
   *O frontend estará disponível em `http://localhost:5173` (com proxy automático para a API em `:8000`).*

3. **Para Compilar para Produção (servido diretamente pelo FastAPI em `:8000`):**
   ```bash
   npm run build
   ```
   *Após o build, ao acessar `http://localhost:8000`, o próprio FastAPI servirá a SPA compilada de forma ultrarrápida e unificada.*

---

## 📱 Acesso em Rede Local (Outros Computadores, Celulares e Tablets)

O HiAnoter escuta em **`0.0.0.0`**, permitindo acessar a interface de outros dispositivos na mesma rede Wi-Fi. Para usar o microfone pelo navegador do celular, o endereço precisa ter **HTTPS com certificado confiável**; HTTP pelo IP da rede permite consultar e importar arquivos, mas o navegador bloqueia a captura do microfone.

1. Inicie o HiAnoter no seu computador principal (`run.bat`, `.\run.ps1` ou `npm run dev`).
2. O terminal exibirá os endereços de rede detectados, por exemplo:
   ```text
   ➜ Local:   http://localhost:8000
   ➜ Rede:    http://192.168.1.105:8000
   ```
3. Abra o navegador no seu smartphone ou tablet e acerte a URL `http://192.168.1.105:8000`.
4. Você terá acesso à interface mobile, importação de arquivos e mapas mentais. Para gravar pelo navegador, publique esse endereço por HTTPS; no PC, `localhost` também permite usar o microfone. [Requisito dos navegadores](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#privacy_and_security).

No estúdio web, **Ativar notificações** habilita controles de pausar, retomar e finalizar nos navegadores compatíveis. A captura continua ao minimizar o estúdio ou trocar de aplicativo quando o navegador permite. Bloqueio de tela, economia de bateria e suspensão de abas podem interromper o microfone; uma notificação web não evita essas restrições. O áudio é salvo em blocos no armazenamento deste navegador, quando disponível, para recuperação após interrupção ou recarregamento. Nenhum áudio é enviado ao servidor até você escolher salvar ou processar.

---

## 📲 Aplicativo Android (Play Store)

O HiAnoter agora também roda como **app Android unificado** — sem precisar de PC
ou servidor: o próprio aparelho executa o backend Python, o Whisper local
(whisper.cpp nativo) e usa o armazenamento interno do app. A interface React e o
backend Python vêm das mesmas pastas usadas na web. Cada build Android sincroniza
essas duas partes automaticamente.

- 📖 **Como compilar e rodar:** [`docs/ANDROID.md`](docs/ANDROID.md)
- 🚀 **Como publicar na Play Store:** [`docs/PLAYSTORE.md`](docs/PLAYSTORE.md)
- 🔐 **Política de privacidade:** [página pública](https://marcosviniicius.github.io/HiAnoter/privacy-policy.html)

```powershell
# Windows: build do APK de debug (e instala no aparelho conectado)
.\scripts\android-debug.ps1 -Install

# Windows: AAB assinado de release para a Play Store
.\scripts\android-release.ps1 -BumpVersionCode
```

> 💡 No app Android os modelos Whisper são baixados sob demanda (o padrão é
> **small**, 466 MB). Você pode trocar por `base`/`tiny` (mais rápidos) ou
> `large-v3-turbo` (mais precisos) em **Configurações → Transcrição**.

---

## 🌙 Modo Escuro, Modo Claro e Personalização

O HiAnoter possui sistema de temas nativo com suporte a:
- ☀️ **Modo Claro (Paper Warm)**: Tons aquecidos inspirados em papel e livros.
- 🌙 **Modo Escuro (OLED Dark)**: Tons profundos de alto contraste e baixo cansaço visual.
- 💻 **Modo Sistema**: Sincroniza automaticamente com o tema do seu sistema operacional.
- ⚡ **Alternância em 1 Clique**: Botão direto no cabeçalho superior e seletor dedicado em **Configurações → Aparência**.
- 💾 **Persistência Completa**: Sua escolha fica salva no banco de configurações (`settings.json`) e no `localStorage`.

---

## ✨ Principais Recursos do HiAnoter

- 🎙️ **Transcrição Híbrida & Flexível**:
  - **Local (100% Offline & Privada)**: Motor `faster-whisper` com detecção automática de GPU NVIDIA (CUDA `float16`), aceleração CPU (`int8`) ou whisper.cpp.
  - **Nuvem (Ultrarrápida)**: Suporte a `whisper-large-v3-turbo` via OpenRouter.
  - **Melhorar compreensão do áudio** é uma opção desmarcada por padrão no navegador. A análise por trechos pode elevar falas muito baixas que se destacam do fundo, reduzir um eco com atraso estável ou comprimir diferenças sustentadas entre falas. O arquivo original e os tempos da gravação são preservados. Se a análise falhar ou a comparação for inconclusiva, a transcrição usa o áudio de referência. O provedor escolhido recebe uma única versão do áudio.
  - A análise usa o FFmpeg e o Silero VAD instalado com `faster-whisper`. Para incluir a estimativa perceptual do DNSMOS, defina `AUDIO_PREPROCESSING_DNSMOS_MODEL` no ambiente do servidor com o caminho do arquivo local `sig_bak_ovr.onnx`.
- 🧠 **Resumos Analíticos em 5 Estilos Científicos**:
  - **Executivo** (ANSI/NISO Z39.14)
  - **Linguagem Simples** (Cochrane PLS)
  - **Abstract Estruturado** (IMRaD)
  - **Avaliação Crítica & Riscos** (GRADE)
  - **Fichamento Acadêmico & Itens de Ação**
- 🌿 **Mapa Mental Radial Interativo (Mind Map)**:
  - Visualização gráfica com nós em árvore concêntrica, níveis de profundidade com cores distintas, arraste suave (*pan & drag*), zoom e exportação em formato Mermaid.
- 📑 **Sessões de Estudo por Documentos & PDFs**:
  - Permite criar sessões sem áudio para resumir apostilas, slides de aula, imagens e notas de texto de forma multimodal.
- 💬 **Chat com IA Contextual (persistido)**:
  - Converse diretamente com um tutor de IA que conhece a transcrição integral, o resumo e todos os documentos anexados. O histórico é salvo por gravação, sobrevive a reabrir o app e pode ser exportado.
- 🔎 **Biblioteca Pesquisável & Segurança Opcional**:
  - Busca full-text (título, transcrição e resumo) com paginação. No **onboarding (passo Segurança)** você escolhe **sem proteção** ou **senha de acesso** (mín. 8 caracteres, guardada como hash no banco). Dá para alterar senha, token de API e webhooks em **Configurações → Segurança & Integrações**.
- 🧭 **Experiência Guiada**:
  - **Tour guiado** na primeira execução (destaque nos botões de gravar/importar, biblioteca e Configurações; reabrível em “Como funciona → Ver tour”). **Primeiros passos** na tela inicial (checklist que se completa sozinho), **ajuda “?”** em cada campo técnico, botão **“Testar configuração”** (valida ffmpeg, transcrição e IA) e **erros com ação** ("Abrir Configurações"). No onboarding, **presets por caso de uso** (Aulas, Reuniões, Entrevistas) e estilos de resumo com a frase **“Use quando…”**. Há ainda um **glossário de estados** (na fila, transcrevendo, resumindo…).
- 🔗 **Integrações via Webhook**:
  - Envia um POST JSON assinado (HMAC) ao concluir/falhar um job — pronto para n8n, Zapier ou bots (`WEBHOOK_URL` / `WEBHOOK_SECRET`).
- 💾 **Armazenamento Eficiente**:
  - O áudio normalizado é guardado em **FLAC (lossless, ~50% menor que WAV)** ou **Opus** (~10× menor), com opção de descartar o original. O menu **Configurações → Avançado → Armazenamento** mostra o uso por pasta e tem um botão **Compactar** (converte o acervo, limpa órfãos e temporários).
  - **Modelos de IA com expiração**: os modelos Whisper que ficarem sem uso por N dias (padrão 30) são apagados do disco e **baixados de novo automaticamente** quando necessários — o modelo do motor ativo é sempre preservado.
- 🎵 **Player de Áudio Interativo**:
  - Waveform, atalho `Espaço`, controle de velocidade (`0.8x` a `2x`) e saltos táteis de `±10s`.
- 📤 **Exportação em Múltiplos Formatos**:
  - Sincronização direta com **Notion**, download de legendas sincronizadas (`.srt` e `.vtt`), **Markdown** consolidado (resumo + tarefas + transcrição), **Obsidian** (com front-matter/tags), **flashcards para Anki** (`.txt`), export da conversa do assistente e impressão formatada para **PDF**.

---

## ⚙️ Configuração de Chaves (OpenRouter & Notion)

> ✅ Use **Configurações → “Testar configuração”** para validar ffmpeg, transcrição e a IA (resumo/chat) antes de processar. Cada campo tem um ícone **“?”** com explicação em linguagem simples.

Você pode configurar suas chaves de duas maneiras simples:

1. **Pela Interface Web (Recomendado)**:
   - Clique no ícone de engrenagem (**⚙ Configurações**) no topo ou na barra lateral.
   - Preencha sua chave do **OpenRouter** (`sk-or-v1-...`), escolha o modelo de IA desejado e insira o token do **Notion** se desejar exportação automática.
   - As configurações são salvas instantaneamente sem precisar reiniciar o servidor.

2. **Pelo arquivo `.env`**:
   Edite o arquivo `backend/.env`:
   ```env
   OPENROUTER_API_KEY=sk-or-v1-...
   OPENROUTER_MODEL=anthropic/claude-3.5-sonnet
   NOTION_API_KEY=secret_...
   NOTION_DATABASE_ID=<id_do_banco_notion>
   ```

---

## 🔐 Acesso, senha e recuperação

- A senha de acesso é definida no **onboarding (passo Segurança)** ou em **Configurações → Segurança & Integrações**. Ela é guardada como **hash** no banco (`auth_credentials`) — nunca em texto puro.
- **Esqueceu a senha?** Rode o script de recuperação (não toca em gravações/resumos):
  ```bash
  # Windows
  .venv\Scripts\python.exe backend/reset_auth.py
  # Linux / macOS
  .venv/bin/python3 backend/reset_auth.py
  ```
  Ele remove a senha (e o token de API, se houver). O painel volta a abrir; se o servidor estiver rodando, o efeito é imediato (o hash é relido em até 30s).

---

## 🔌 Principais Rotas da API

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/api/recordings/upload` | Upload multipart de arquivo de áudio |
| `POST` | `/api/recordings/materials` | Cria sessão de estudo baseada em documentos/PDFs |
| `GET` | `/api/recordings` | Lista gravações com paginação e busca textual |
| `GET` | `/api/recordings/{id}` | Detalhe completo (áudio, transcrição, resumo, versões) |
| `GET` | `/api/recordings/{id}/stream` | Server-Sent Events (SSE) de progresso em tempo real |
| `GET` | `/api/recordings/{id}/audio` | Streaming do áudio original com suporte a range requests |
| `POST` | `/api/recordings/{id}/summarize` | Gera ou regenera resumo com estilo específico |
| `POST` | `/api/recordings/{id}/mindmap` | Gera ou regenera o mapa mental interativo |
| `POST` | `/api/recordings/{id}/chat` | Chat contextual com a IA sobre a aula/reunião |
| `POST` | `/api/recordings/{id}/export-notion`| Exporta página estruturada para o Notion |
| `GET` | `/api/settings` | Obtém configurações ativas do sistema |
| `PATCH`| `/api/settings` | Atualiza parâmetros, tema e chaves de API |
| `GET` | `/api/health` | Status do hardware, aceleração GPU/CPU e motor Whisper |

---

## 🧪 Testes Automatizados

As regressões de fila, idioma, modelos e anexos usam um banco temporário:

```bash
python backend/tests/test_responsiveness.py
python backend/tests/test_cloud_and_summaries.py
python backend/tests/test_cloud_transcription_reliability.py
python backend/tests/test_diagnostics.py
```

Os testes frontend e os cenários de navegador são executados a partir de `frontend`:

```bash
cd frontend
npm test
npm run build
npm run test:browser
```

Os cenários do navegador usam APIs locais simuladas, sem transcrições pagas. É necessário ter Playwright e um navegador disponíveis: `PLAYWRIGHT_MODULE` pode apontar para uma instalação existente e `CHROME_EXECUTABLE` para o executável do Chrome. No Codex para Windows, o runtime também procura a instalação fornecida pelo app e o Chrome do sistema. As capturas ficam em `.tmp/browser/`.

Se um M4A do celular não aparecer no seletor, use **Procurar em todos os arquivos**, abaixo de **Importar Áudio / Vídeo**. A seleção normal inclui os tipos MIME de áudio, e você pode selecionar novamente o mesmo arquivo após fechar a importação. O cenário específico pode ser executado com `node frontend/tests/browser/m4a-import.cjs`, a partir da raiz.

Na configuração de transcrição, é possível listar os modelos de áudio de OpenRouter (padrão), OpenAI, Groq ou uma API compatível com OpenAI. Cada provedor preserva sua chave e modelo. A opção Whisper local continua disponível. No mapa e na árvore, use dois dedos para mover/ampliar no celular; um dedo rola a página. Em tela cheia, um dedo arrasta o mapa. No PC, use arraste, roda do mouse, botões ou atalhos de teclado com o canvas em foco.

Para rodar os testes de fumaça adicionais a partir da raiz (podem baixar o modelo Whisper tiny):

```bash
# Com o venv ativado:
python backend/tests/smoke_test.py
```

---

## 📄 Licença

Distribuído sob a licença **MIT**. Consulte o arquivo [LICENSE](LICENSE) para mais detalhes.
