# Changelog

Todas as mudanças relevantes do **HiAnoter** são registradas neste arquivo.
O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

---

## [1.3.3] — 2026-12-11

- Uma restauração de backup que falha preserva os áudios, os anexos e as configurações existentes. O ZIP inclui o áudio original separado sempre que ele ainda estiver armazenado.
- O backup inclui as páginas renderizadas e as imagens dos documentos. Ao excluir uma sessão, o app limpa esses arquivos junto com o anexo.
- A Biblioteca aplica busca e filtros ao acervo inteiro e pagina os resultados.
- A fila offline retoma o envio com a mesma sessão depois de renovar o acesso.
- Ao trocar de servidor no Android, o app encerra a sessão do servidor anterior antes de fazer novas chamadas.
- A barra de espaço fica com o diálogo aberto. O player recupera a fonte do áudio ao reabrir.
- Corrigida a impressão em PDF dos resumos no Android e a paginação de resumos longos.
- Exportações de sessão mantêm os textos quando o original de uma imagem está indisponível. O Android permite escolher onde salvar o arquivo.
- Exportar um PDF com tarefas preserva a lista de tarefas e o acesso à aba Resumo.
- Os dois atalhos de Markdown do resumo usam o mesmo download no navegador e no Android.
- As legendas SRT e WebVTT preservam o texto após linhas em branco. O WebVTT mantém símbolos matemáticos e caracteres especiais como texto.

## [1.3.2] — 2026-12-05

- Download de áudio em formatos selecionáveis, compactação automática opcional e remoção individual de modelos locais.
- Transcrições, resumos e diagnósticos mostram apenas o nome da API do HiAnoter quando usam o modo patrocinado.
- Retomada da gravação ao vivo com o áudio anterior e os materiais da mesma sessão. O modo patrocinado pode concluir o salvamento como rascunho enquanto o anúncio carrega.
- Histórico com prévias expansíveis, identificação do modelo e da API por versão e quebra de linha em títulos e seletores.
- Geração de flashcards com IA e rolagem nos editores de mapa mental e gráfico.
- Visual Liquid no Início, Biblioteca, Configurações, detalhes da sessão e diálogos. O menu principal ocupa a tela inteira. O Início oferece um atalho para o rascunho salvo mais recente.
- Abas com setas em telas estreitas, rolagem por toque e foco visível ao navegar por teclado ou por atalho.
- Mapas mentais e gráficos com a paleta Liquid, barras arredondadas e cores do tema nas exportações PNG e SVG. O radial abre com zoom de leitura em colunas estreitas e oferece **Mapa inteiro**.
- A ajuda de campos abre individualmente e permanece dentro da área de leitura em telas estreitas.

## [1.3.1] — 2026-12-05

- Projetos com data de criação, grupos nomeados e filtros por grupo, projeto e período na Biblioteca.
- Descrição breve, nomes e termos da sessão e glossário do projeto como contexto para motores de transcrição compatíveis.
- Cartões de estudo com revisão espaçada, edição de mapas e gráficos e retomada de áudio e leitura.

- A exportação da sessão permite escolher resumo, transcrição, notas, links e imagens em PDF ou Markdown.
- Áudios gravados ou importados sem conexão ficam na fila offline com os anexos e são enviados ao reconectar com o app aberto.

- Resumos, mapas mentais e chat recebem imagens anexadas e páginas escaneadas como contexto visual quando o modelo de geração aceita imagens.
- O OCR opcional em desktop corrige a rotação da foto, usa português e inglês quando disponíveis e tenta uma segunda leitura para textos dispersos.
- Os campos de chave da transcrição, da geração com IA e do Notion mostram onde criar a credencial e como configurá-la.
- Configurações abre em uma página própria, com as seções e ações disponíveis durante a rolagem e retorno à tela de origem.

## [1.3.0] — 2026-12-04

### Adicionado

- Modo “Só transcrever” para gravações e arquivos de áudio ou vídeo.
- Exportação e atualização de sessões no Notion com transcrição, resumo, tarefas, notas de texto, mapas e gráficos.

### Alterado

- Seletores Liquid com busca de idioma, opções destacadas e navegação por teclado. Avisos do aplicativo para microfone, notificações, atualização e reinício acompanham o tema e o idioma.
- Cabeçalho, estúdio ao vivo, menus e configurações adaptados a telas estreitas e áreas seguras. Campos acessíveis, alvos de toque maiores e movimento reduzido nos controles afetados.
- Detalhe abre no resultado relevante, com player compacto, ação de exportar e controles de mapa mais fáceis de tocar.
- Biblioteca preserva busca, filtro, rolagem e foco ao voltar do detalhe, com filtro de falhas e renderização adiada dos cartões fora da tela.
- Primeira configuração oferece transcrição offline. O fluxo por documentos começa pelos materiais, e a importação no modo Só transcrever prioriza arquivo e idioma.
- Configurações oferecem atalhos para motores e integrações. O backup distingue preferências e sessões e avisa quando o JSON inclui chaves de API.

### Corrigido

- Anexos, anotações com marcador de tempo e opções da gravação ao vivo são salvos no aparelho ou navegador e recuperados junto com o áudio após uma interrupção.
- Falhas no envio de materiais retomam o mesmo rascunho. Se a síntese falhar ao entrar na fila, a interface oferece uma nova tentativa e acesso ao rascunho salvo.
- Sessão expirada durante o envio identifica o servidor e orienta a retomar o envio após entrar. Erros de processamento são mais legíveis nos dois temas e levam à configuração pertinente quando disponível.

## [1.2.9] — 2026-12-04

### Alterado

- Interface Liquid no Android, no navegador móvel e no desktop, com superfícies arredondadas, acabamento em vidro e transições suaves nos temas claro e escuro.
- Novo visual para a tela inicial, o menu hambúrguer, a biblioteca, o estúdio de gravação, os detalhes da sessão, os diálogos e as configurações. A tela inicial destaca os cinco resultados recentes e o atalho para a biblioteca.
- Nova logomarca em vidro verde-escuro, com as três barras e o ponto em verde-claro. A marca também aparece no ícone do Android e na aba do navegador.
- Abertura com ondas sonoras, reflexo na logo e o nome HiAnoter. No Android, a abertura acompanha o carregamento do app. O movimento reduzido apresenta a marca estática no Android e pula a vinheta no navegador.
- Novo ícone, gráfico de destaque e seis capturas do Android para a ficha da Google Play.

### Corrigido

- As opções e os botões da sessão por documentos se ajustam a telas estreitas.
- A opção marcada em Aparência reflete o tema escolhido pelo menu.

## [1.2.8 Beta] — 2026-12-03

### Corrigido

- No app Android, os banners da Início e da Biblioteca aparecem no começo de cada tela, acima da lista de sessões.
- O carregamento de anúncios se recupera após uma nova tentativa de consentimento. Falhas do serviço de consentimento são diferenciadas de consentimento pendente.

### Adicionado

- Biblioteca em tela própria, com resultados recentes na Início, atalho de tema no menu e número da versão nos rodapés.

## [1.2.7 Beta]

- Adiciona escolhas independentes de transcrição e geração à gravação ao vivo, à importação e ao processamento de rascunhos.
- Permite trocar a IA ao gerar ou regerar resumos e mapas mentais e ao conversar no chat. A configuração guiada e os atalhos de configuração oferecem as APIs próprias e os motores locais compatíveis.
- Exibe os espaços de anúncios na tela inicial e na biblioteca do Android com qualquer combinação de motores.

## [1.2.6 Beta] — Gravador Nativo Android, Perfis Acústicos e Modelos Quantizados (2026-12)

### Adicionado
- **Gravador nativo Android com perfis acústicos em tempo real**: plugin nativo `NativeAudioRecorderPlugin.java` (`AudioRecord` + `RecordingDsp` + `MediaCodec` AAC/M4A 48 kHz + `PARTIAL_WAKE_LOCK`) que elimina o pipeline de chamada telefônica (`VOICE_COMMUNICATION`) do WebView e oferece 5 perfis selecionáveis no Estúdio (**Voz distante**, **Sala com eco**, **Sala sem eco**, **Estúdio** e **Barulhento**), com filtros dedicados e nivelamento suave sem noise gate destrutivo (também alinhados na captura Web/Desktop).
- **Aviso e atalho de bateria para gravações longas no Android**: verificação real de restrição de bateria (`PowerManager.isIgnoringBatteryOptimizations`) e botão para abrir diretamente as configurações do app.
- **Posicionamento geral de produto**: interface, perfis acústicos, descrições e metadados (`pt-BR` e `en`) atualizados para uso amplo — reuniões, entrevistas, palestras, ideias, documentos e aulas.
- **Modelos Whisper locais GGML quantizados (Mobile + Desktop)**: catálogo unificado em `backend/app/services/ggml_models.py` trocando downloads FP16 por variantes quantizadas (`tiny-q5_1` 32 MB, `base-q5_1` 60 MB, `small-q5_1` 190 MB, `medium-q5_0` 539 MB, `large-v3-turbo-q5_0` 574 MB, `large-v3-turbo-q8_0` 874 MB e `large-v3-q5_0` 1,08 GB), com reaproveitamento de arquivos FP16 já baixados e mapeamento automático para `faster-whisper` no Desktop.

---

## [1.2.5 Beta] — Plataforma Unificada Web/Desktop + Android (2026-12)

### Adicionado
- **Gate obrigatório de anúncios no Modo Patrocinado**: IA e transcrição patrocinadas no Android só são liberadas quando o AdMob está ativo e carregou banner válido na sessão (`AdMobPlugin.isAdsWorking()` → `backend/app/platform.py` → `config.py`), com aviso claro e botão de nova tentativa na tela inicial (banner da Home movido acima da dobra). Novos blocos de banner de produção (`5695783339` Home e `6225607231` Biblioteca).
- **Google Play In-App Updates**: verificação automática de atualizações no app (`AppUpdateController.java` + `AppUpdatePolicy.java` + `AppUpdatePolicyTest.java`), opcional nos primeiros 7 dias e obrigatória após 7 dias de atraso.
- **Arquitetura 100% unificada Web/Desktop ↔ Android**:
  - Fonte única de versão em `VERSION` (`1.2.5 Beta`) lida automaticamente por `backend/app`, `frontend` e `frontend/android/app/build.gradle` (`versionCode 8`).
  - Fonte única de dependências Python compartilhadas em `backend/requirements-core.txt` (incluída por `requirements.txt` e lida automaticamente pelo Chaquopy no `build.gradle` com `android-constraints.txt`).
  - Camadas de abstração de plataforma únicas: `backend/app/platform.py` (centraliza toda detecção `HIANOTER_ANDROID`) e `frontend/src/lib/platform.ts` (centraliza plugins Capacitor, Foreground Service, download, idioma e AdMob).
  - Verificador único `scripts/verify-all.py` e pipeline de CI no GitHub Actions (`.github/workflows/ci.yml`).
- **Cancelamento de transcrição e download de áudio**: suporte para cancelar transcrições em andamento (`POST /api/recordings/{id}/transcription/cancel`) e baixar arquivos de áudio direto para o dispositivo (`GET /api/recordings/{id}/audio/download` + plugin nativo `AudioDownloadPlugin.java`).
- **Internacionalização (i18n)**: seletor de idioma da interface entre Português (Brasil) e Inglês (`InterfaceLanguagePlugin.java`, `translations.en.ts`, `ui-language.ts`).
- **Modo patrocinado e monetização (AdMob + UMP)**: suporte a modo patrocinado no app Android (chave AES-GCM embutida ou serviço intermediário `backend/sponsored_gateway.py` com cotas diárias em SQLite) e banners adaptáveis do Google AdMob com fluxo de consentimento UMP (`AdMobPlugin.java`).
- **Melhoria de compreensão do áudio (Desktop e Android)**: pré-processamento opcional por trechos para elevar vozes baixas e mitigar eco preservando o áudio original e timestamps (`audio_preprocessing.py`, `android_audio_preprocessing.py`, `audio_echo.py`, `audio_quality.py`).
- **Transcrição em segundo plano no Android**: Foreground Service dedicado (`TranscriptionService.java`) com tipo `mediaProcessing` (Android 15+) / `dataSync` (versões anteriores) e notificações de progresso/conclusão.
- **Animação de abertura e polimento de UI**: tela de abertura leve (`LaunchAnimation.tsx`) e layout de banners que só ocupa espaço quando um anúncio é carregado.
- **Backup e restauração completos**: exportação, validação e restauração de configurações e biblioteca completa (`routes/backup.py`, `backup_service.py`).
- **Reorganização do repositório e documentação**: scripts centralizados em `scripts/desktop/` e `scripts/android/`, guias unificados em `docs/`, `AGENTS.md` expandido e índice `llms.txt` para agentes de IA.

### Corrigido
- **Duplicação de áudio no Android**: o pipeline deixa de copiar o upload/gravação para `audio/` quando o arquivo já é a mídia de reprodução (economiza o espaço do “áudio normalizado” idêntico).
- **Alucinações do Whisper local**: o motor JNI passa a filtrar segmentos com alta probabilidade de não-fala e a usar `suppress_nst` / limiares de entropia.
- **Captação ao vivo**: a gravação no WebView desativa AEC/NS agressivos de chamada e mantém AGC, com fallback se o dispositivo rejeitar as constraints.
- **Play Console / R8**: `AD_ID` declarado no manifesto; minify/R8 ligado no release com regras de keep para Capacitor, plugins nativos e AdMob.

### Corrigido e Otimizado (Ciclo de Confiabilidade e Fluidez — 2026-11)
- **Resiliência da transcrição em nuvem**: tratamento de `incomplete chunked read`, retentativas com respeito a `Retry-After`, blocos menores no OpenRouter, preservação de cancelamentos/erros permanentes e offsets exatos de segmentos em todos os provedores (OpenRouter, OpenAI, Groq e API compatível).
- **Gravação confiável no navegador (PC e mobile)**: proteção contra início duplicado, pausa/retomada consistentes, salvamento local incremental de blocos para recuperação após recarregamento, correção de alvos de toque/layout em telas estreitas e controles via notificação web.
- **Importação de `.m4a` em celulares**: opção "Procurar em todos os arquivos" abaixo da importação, suporte amplo a formatos (incluindo FLAC, AAC, WMA) e possibilidade de reimportar o mesmo arquivo.
- **Sincronização em tempo real e desempenho**: stream SSE unificado com reconexão exponencial e revalidação de eventos perdidos, carregamento sob demanda (lazy-loading) de telas e modais, queries otimizadas na listagem sem carregar resumos completos e preservação de assets antigos entre compilações.
- **Idioma e modelo por operação**: seleção independente de idioma (incluindo detecção automática) e modelo no upload, rascunho, estúdio e retranscrição sem sobrescrever o padrão global.
- **Configurações e diagnósticos**: envio das alterações não salvas ao botão "Testar configuração", compatibilidade com modelos que rejeitam `max_tokens`, cache de modelos isolado por provedor/endpoint/credencial e PATCH apenas dos campos alterados.
- **Confiabilidade da fila e anexos**: deduplicação abrangendo jobs em execução, anexos simultâneos sincronizados antes de iniciar o processamento, reinício seguro de fila sem reprocessar resumos interrompidos indevidamente e correção de foco/sobreposição na tela de autenticação durante importação.
- **Mapas mentais e visualização**: zoom com dois dedos no celular, arraste em tela cheia, normalização de dados malformados, renderização recursiva completa (radial, árvore horizontal e exportação Mermaid) e limite seguro de memória na exportação PNG.

---

## [1.0.0 — 1.2.2] — Fundação Web + Android Unificado

### Adicionado
- **Arquitetura compartilhada Web + Android**: mesmo frontend React 18 / Vite / TypeScript e mesmo backend FastAPI / SQLAlchemy / SQLite empacotados via Capacitor 8 + Chaquopy 17 (CPython 3.13) + `whisper.cpp` v1.9.5 via JNI/NDK (alinhamento 16 KB, API 36).
- **Transcrição híbrida**: local (`faster-whisper` com CUDA/CPU, `pywhispercpp` com Vulkan/Metal/CPU e `whisper.cpp` nativo no Android) e em nuvem (OpenRouter, OpenAI, Groq, API customizada).
- **Resumos científicos em 5 estilos + Mapa mental + Chat contextual persistido**: estilos Executivo (ANSI/NISO), Linguagem Simples (Cochrane), Abstract Estruturado (IMRaD), Avaliação Crítica (GRADE) e Fichamento Acadêmico; chat com recuperação lexical BM25.
- **Sessões multimodais por documentos/PDFs**: extração de PDF, Office, imagens e notas (`pypdf` + `PdfRenderer` no Android; PyMuPDF + OCR opcional no desktop).
- **Segurança, armazenamento e integrações**: senha PBKDF2 + token de API opcional, segredos cifrados em repouso (`settings.json`), áudio compactado em FLAC/Opus com expiração automática de modelos, webhooks assinados via HMAC e exportação para Notion, Markdown, Obsidian, Anki, SRT/VTT e PDF.
