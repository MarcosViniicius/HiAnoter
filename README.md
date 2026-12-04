# 🎙️ HiAnoter

Grave ou importe áudio, transcreva com Whisper no próprio dispositivo ou na nuvem e transforme suas sessões em resumos, mapas mentais e notas pesquisáveis.

[![Versão 1.3.0](https://img.shields.io/badge/versão-1.3.0-168578.svg)](https://github.com/MarcosViniicius/HiAnoter/releases/tag/v1.3.0)
[![License: MIT](https://img.shields.io/badge/License-MIT-teal.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-blue.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688.svg)](https://fastapi.tiangolo.com/)
[![React 18 + Vite](https://img.shields.io/badge/Frontend-React%2018%20%2B%20Vite-61dafb.svg)](https://react.dev/)
[![Android API 36](https://img.shields.io/badge/Android-Capacitor%208%20%2B%20Chaquopy-3DDC84.svg)](docs/ANDROID.md)

A mesma base de código atende ao **desktop e navegador com servidor próprio** e ao **app Android**, que inclui o backend em Python e o `whisper.cpp`. Use o HiAnoter para aulas, reuniões, entrevistas e sessões a partir de PDFs, imagens, links ou notas.

[Começar](#-início-rápido) · [Release 1.3.0 no GitHub](https://github.com/MarcosViniicius/HiAnoter/releases/tag/v1.3.0) · [O que mudou](CHANGELOG.md)

## HiAnoter em uso

![Resumo de uma reunião no HiAnoter em desktop, com player de áudio e acesso à transcrição, ao mapa mental e ao assistente](docs/screenshots/1.3.0/desktop-resumo.png)

| Início | Biblioteca | Só transcrever |
| :--: | :--: | :--: |
| <img src="docs/screenshots/1.3.0/mobile-inicio.png" width="250" alt="Tela inicial no tema escuro, com Nova sessão e resultados recentes"> | <img src="docs/screenshots/1.3.0/mobile-biblioteca.png" width="250" alt="Biblioteca no tema claro, com busca, filtros e cartões de sessões"> | <img src="docs/screenshots/1.3.0/mobile-so-transcrever.png" width="250" alt="Menu Nova sessão com Só transcrever selecionado e opções de gravar ou importar áudio"> |

Capturas da versão 1.3.0 com dados de demonstração. O sistema visual Liquid, as regras de acessibilidade e as orientações de contribuição estão no [guia de design](DESIGN.md) e no [guia do projeto](AGENTS.md).

---

## ⚡ Início Rápido

### 💻 Desktop / Web (Windows, Linux e macOS)

Pré-requisitos: **Python 3.11+**, **Node.js 18+** (22+ se também for compilar Android) e **FFmpeg**.

#### Windows (1 clique ou terminal)

```cmd
:: Inicia a aplicacao (instala dependencias e compila o frontend automaticamente)
.\run.bat

:: Modo desenvolvimento (Backend :8000 + Vite Hot Reload :5173)
.\scripts\desktop\run.ps1 -Dev

:: Compilar suporte a GPU Vulkan (AMD/Intel) na 1a execucao
.\scripts\desktop\run.ps1 -Gpu
```

#### Linux / macOS

```bash
chmod +x run.sh scripts/desktop/*.sh
./run.sh          # Producao local em http://localhost:8000
./run.sh dev      # Desenvolvimento (Backend :8000 + Vite :5173)
./run.sh gpu      # Compila whisper.cpp com Vulkan/GPU na 1a execucao
```

> 📖 Para instalação manual, deploy em VPS/Linux com HTTPS (Caddy/Nginx + `systemd`), rede local e gateway patrocinado, consulte **[`docs/DESKTOP-DEPLOY.md`](docs/DESKTOP-DEPLOY.md)**.

---

### 📱 Mobile / App Android (APK e Play Store)

O AAB assinado da edição pública fica na [release do GitHub](https://github.com/MarcosViniicius/HiAnoter/releases/tag/v1.3.0). Para instalar diretamente em um aparelho com ADB, use o comando `install` abaixo.

Pré-requisitos adicionais: **Node.js 22+**, **JDK 21–24** (Gradle 8.14 não suporta JDK 25), **Android SDK API 36**, **NDK 27.2.12479018 / CMake 3.22.1** e **Python 3.13**.

```cmd
:: Gerar APK de debug
.\android.cmd debug

:: Gerar e instalar via ADB em dispositivo ou emulador conectado
.\android.cmd install

:: Gerar AAB assinado de release (Play Store)
.\android.cmd release

:: Incrementar versionCode automaticamente e gerar AAB assinado
.\android.cmd release-next
```

> 📖 Para arquitetura embarcada, Android Studio, emulador, recompilação de wheels e troubleshooting, consulte **[`docs/ANDROID.md`](docs/ANDROID.md)**.
> 🚀 Para publicação na Google Play, AdMob/modo patrocinado e política de privacidade, consulte **[`docs/PLAYSTORE.md`](docs/PLAYSTORE.md)**.

---

## ✨ Principais Recursos

- **Transcrição Híbrida (Local e Nuvem)**:
  - **Só transcrever** gera o texto de uma gravação ou de um arquivo de áudio ou vídeo. Resumos podem ser gerados depois.
  - **Local (100% offline)**: `faster-whisper` (NVIDIA CUDA / CPU `int8`), `pywhispercpp` (Vulkan / Metal) no desktop e `whisper.cpp` v1.9.5 nativo (JNI) no Android.
  - **Nuvem**: OpenRouter, OpenAI, Groq ou qualquer API compatível com OpenAI, com escolha independente de provedor, modelo e idioma por operação e retentativas resilientes.
  - **Melhoria de compreensão do áudio (opcional)**: eleva falas baixas e reduz eco preservando o áudio original e os timestamps (FFmpeg + Silero VAD/DNSMOS no desktop; ganho adaptativo offline no Android).
- **Resumos Científicos, Mapas Mentais e Chat Contextual**:
  - 5 estilos de resumo: **Executivo (ANSI/NISO)**, **Linguagem Simples (Cochrane)**, **Abstract Estruturado (IMRaD)**, **Avaliação Crítica (GRADE)** e **Fichamento Acadêmico**.
  - **Mapas mentais interativos** (radial e árvore horizontal) com zoom/gestos mobile, tela cheia e exportação Mermaid/PNG.
  - **Chat contextual persistido** com recuperação lexical BM25 sobre transcrição, resumo e documentos anexados.
  - **Estudos multimodais por documentos**: PDFs, Office, imagens e notas de texto sem precisar de áudio.
- **Gravação Confiável & Experiência Multiplataforma**:
  - Estúdio web com recuperação local de blocos e notificações; no Android, Foreground Service dedicado para gravação e transcrição em segundo plano com tela bloqueada e download direto do áudio.
  - Anexos e anotações com marcadores de tempo são mantidos ao pausar e reabrir o estúdio. Na biblioteca, busca, filtro e posição de leitura são restaurados ao voltar de um detalhe.
  - Idioma da interface em **Português (Brasil)** e **Inglês**, temas **Claro (Paper Warm)**, **Escuro (OLED)** e **Sistema**, e seleção independente de motores de transcrição e geração, com opções locais, chaves próprias e a API do HiAnoter.
- **Privacidade, Armazenamento e Exportações**:
  - Senha de acesso (hash PBKDF2) e/ou token estático de API, segredos cifrados em repouso (`settings.json`) e backup/restauração completos.
  - Compressão de áudio em **FLAC** ou **Opus**, expiração automática de modelos Whisper sem uso e limpeza de órfãos.
  - Exportação e atualização de páginas no **Notion** com transcrição, resumo, notas, tarefas, mapas mentais e gráficos disponíveis. Também há exportação para **Markdown**, **Obsidian**, **Anki**, legendas **SRT/VTT**, histórico do chat, PDF e **Webhooks** assinados (HMAC).

---

## 📁 Estrutura do Repositório

```text
.
├── VERSION                       # Fonte única de versão (Web/Desktop + Android)
├── run.bat                       # Atalho Windows (Desktop/Web)
├── run.sh                        # Atalho Linux/macOS (Desktop/Web)
├── android.cmd                   # Atalho Windows (Build/Install/Release Android)
├── README.md                     # Visão geral e início rápido
├── AGENTS.md                     # Guia operacional completo para agentes de IA
├── llms.txt                      # Índice compacto para descoberta por LLMs/IAs
├── CHANGELOG.md                  # Histórico consolidado de versões e correções
├── backend/
│   ├── app/                      # API FastAPI, banco SQLite, fila, pipeline e serviços
│   │   ├── routes/               # auth, backup, health, recordings, settings, storage
│   │   └── services/             # transcrição, pré-processamento, LLM, PDF/Office, Android
│   ├── tests/                    # Testes automatizados e smoke test do backend
│   ├── sponsored_gateway.py      # Serviço intermediário opcional do modo patrocinado
│   ├── reset_auth.py             # Recuperação de senha/token de acesso
│   ├── requirements.txt          # Agrega requirements-core.txt + requirements-desktop.txt
│   ├── requirements-core.txt     # Deps Python compartilhadas (lido também pelo Gradle Android)
│   ├── requirements-desktop.txt  # Deps exclusivas do Desktop/Servidor (faster-whisper, etc.)
│   └── .env.example              # Modelo de variáveis de ambiente
├── frontend/
│   ├── src/                      # Interface React 18 + Vite + TypeScript + Tailwind
│   ├── public/privacy.html       # Política de privacidade embarcada no app
│   ├── tests/                    # Testes unitários Node e E2E de navegador (Playwright)
│   └── android/                  # Projeto Capacitor 8 + Chaquopy 17 + whisper.cpp JNI
├── scripts/
│   ├── verify-all.py             # Verificador único (paridade Web/Android + testes + build)
│   ├── desktop/                  # run.ps1/.sh, setup.bat/.ps1/.sh, build-whisper-cpp.*
│   └── android/                  # android-debug/release/keystore/env, wheels e ícones
├── docs/
│   ├── ARCHITECTURE.md           # Arquitetura interna, banco de dados e fluxos
│   ├── DESKTOP-DEPLOY.md         # Setup local, GPU, HTTPS, VPS/systemd e gateway
│   ├── ANDROID.md                # Build Android, emulador, arquitetura nativa e wheels
│   ├── PLAYSTORE.md              # Publicação Google Play, AdMob/monetização e privacidade
│   ├── API.md                    # Referência completa de rotas HTTP/SSE e variáveis de env
│   └── privacy-policy.html       # Cópia pública servida no GitHub Pages
└── .github/workflows/
    ├── ci.yml                    # CI unificado (paridade + backend + frontend + E2E + APK em tags)
    └── privacy-pages.yml         # Valida e publica docs/privacy-policy.html no GitHub Pages
```

---

## 📚 Documentação Completa

| Documento | Público-alvo | Conteúdo |
|---|---|---|
| [`docs/DESKTOP-DEPLOY.md`](docs/DESKTOP-DEPLOY.md) | Usuários, DevOps e IAs | Execução local, dev, GPU, HTTPS/rede local, deploy em VPS/Linux (`systemd` + Caddy/Nginx) e gateway patrocinado |
| [`docs/ANDROID.md`](docs/ANDROID.md) | Desenvolvedores e IAs | Requisitos, build APK/AAB, Android Studio, emulador, arquitetura embarcada, wheels nativos e troubleshooting |
| [`docs/PLAYSTORE.md`](docs/PLAYSTORE.md) | Mantenedores e IAs | Publicação na Google Play, AdMob/UMP, modo patrocinado, serviços em 1º plano e política de privacidade (GitHub Pages) |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Desenvolvedores e IAs | Arquitetura interna completa, 7 tabelas do SQLite, pipeline, pré-processamento, segurança e ponte Android |
| [`docs/API.md`](docs/API.md) | Integradores e IAs | Referência completa de endpoints HTTP/SSE, autenticação, webhooks e variáveis de ambiente |
| [`AGENTS.md`](AGENTS.md) | Agentes de IA | Regras de manutenção, contratos invariantes, comandos de verificação e guia de deploy |
| [`llms.txt`](llms.txt) | Agentes de IA / RAG | Mapa enxuto de arquivos-chave e links |
| [`CHANGELOG.md`](CHANGELOG.md) | Todos | Histórico de versões e correções consolidadas |

---

## 🧪 Verificação Unificada e Testes Automatizados

Um único comando valida paridade Web/Desktop ↔ Android (`VERSION`, `requirements-core.txt`, política de privacidade, isolamento da camada `platform` e links) e roda as suítes de teste:

```bash
# Paridade + todos os testes do backend + frontend unit + build TypeScript/Vite
python scripts/verify-all.py

# Incluir E2E de navegador (Playwright com APIs simuladas) e/ou build APK Android
python scripts/verify-all.py --with-browser
python scripts/verify-all.py --with-browser --with-android
```

### Smoke Test Opcional

```bash
# Usa FFmpeg e pode baixar o modelo Whisper tiny em diretório temporário:
python backend/tests/smoke_test.py
```

> Os cenários E2E salvam capturas em `.tmp/browser/`. Caso Playwright/Chrome estejam em locais customizados, configure `PLAYWRIGHT_MODULE` e `CHROME_EXECUTABLE`.

---

## 📄 Licença

Distribuído sob a licença **MIT**. Consulte [LICENSE](LICENSE) para mais detalhes.
