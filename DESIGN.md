---
version: alpha
name: HiAnoter Liquid
description: Interface compartilhada de gravação, transcrição e estudo para Android, navegador e desktop.
colors:
  primary: "#0D7266"
  primary-hover: "#0A5B51"
  on-primary: "#FFFFFF"
  paper-light: "#F5F2ED"
  surface-light: "#FFFFFF"
  surface-secondary-light: "#FBF9F5"
  subtle-light: "#EDE9E0"
  border-light: "#E5E0D4"
  border-secondary-light: "#EEEADF"
  ink-light: "#1D1A15"
  ink-soft-light: "#5A544A"
  ink-faint-light: "#6E6759"
  ink-muted-light: "#B3AC9C"
  accent-soft-light: "#E1F2EE"
  accent-border-light: "#BBE4DB"
  accent-ink-light: "#0A5B51"
  paper-dark: "#14120E"
  surface-dark: "#1C1914"
  surface-secondary-dark: "#24201A"
  subtle-dark: "#2D2820"
  border-dark: "#383228"
  border-secondary-dark: "#433C31"
  ink-dark: "#F2EFE8"
  ink-soft-dark: "#B8B0A2"
  ink-faint-dark: "#9F9789"
  ink-muted-dark: "#635C50"
  accent-soft-dark: "#14352F"
  accent-border-dark: "#1E4F46"
  accent-ink-dark: "#6FD2C1"
  hero-text: "#F4FCF7"
  hero-text-soft: "#D9F2E7"
  hero-action: "#D7F2E6"
  hero-action-text: "#123F36"
  success: "#16A34A"
  warning: "#D97706"
  danger: "#DC2626"
typography:
  headline-display:
    fontFamily: Fraunces Variable
    fontSize: 4rem
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: -0.025em
  headline-page:
    fontFamily: Fraunces Variable
    fontSize: 2rem
    fontWeight: 600
    lineHeight: 1.25
  headline-dialog:
    fontFamily: Fraunces Variable
    fontSize: 1.5rem
    fontWeight: 600
    lineHeight: 1.25
  body-lg:
    fontFamily: Instrument Sans Variable
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.5
  body-md:
    fontFamily: Instrument Sans Variable
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.5
  label-md:
    fontFamily: Instrument Sans Variable
    fontSize: 0.875rem
    fontWeight: 600
    lineHeight: 1.25
  label-sm:
    fontFamily: Instrument Sans Variable
    fontSize: 0.75rem
    fontWeight: 600
    lineHeight: 1.25
  metadata:
    fontFamily: JetBrains Mono Variable
    fontSize: 0.75rem
    fontWeight: 400
    lineHeight: 1.25
rounded:
  md: 0.5rem
  lg: 0.75rem
  xl: 1rem
  2xl: 1.4rem
  3xl: 1.9rem
  full: 9999px
spacing:
  xs: 0.25rem
  sm: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  target: 2.75rem
  content-max: 75rem
  settings-max: 37.5rem
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
  hero-action:
    backgroundColor: "{colors.hero-action}"
    textColor: "{colors.hero-action-text}"
    rounded: "{rounded.full}"
  select-trigger:
    height: "{spacing.target}"
    rounded: "{rounded.2xl}"
  select-options:
    rounded: "{rounded.2xl}"
  select-option-selected-light:
    backgroundColor: "{colors.accent-soft-light}"
    textColor: "{colors.accent-ink-light}"
  select-option-selected-dark:
    backgroundColor: "{colors.accent-soft-dark}"
    textColor: "{colors.accent-ink-dark}"
  workspace-card:
    rounded: "{rounded.3xl}"
  permission-panel:
    rounded: "{rounded.3xl}"
---

# Sistema de design do HiAnoter

## Visão geral

O Liquid combina papel quente, tinta de alto contraste, verde profundo e formas arredondadas. A abertura e o destaque da tela inicial concentram a expressão visual. Menus, configurações, estúdio, biblioteca, detalhes e exportações usam acabamento discreto para facilitar a leitura.

- Preserve a marca **HiAnoter** e seu logotipo verde de ondas de áudio. Reutilize o componente Logomark no cabeçalho, no menu e na saudação. Na saudação, a grade e a onda decorativa acompanham a marca e respeitam a preferência de movimento reduzido. [Logo](frontend/src/components/Logo.tsx) · [Animação de abertura](frontend/src/startup.css)
- Aplique o mesmo sistema visual no navegador, no desktop e no Android. A prévia aprovada registra a hierarquia e o acabamento. Use os dados, controles e estados reais na interface React. [Prévia visual](hianoter-taste-preview.html) · [Interface React](frontend/src/App.tsx)
- Em redesenhos, preserve os fluxos, ações, estados e dados existentes, salvo quando a tarefa mudar explicitamente um comportamento. Use texto onde ele ajuda a entender, navegar ou agir.

## Cores

- Configure **Claro**, **Escuro** e **Sistema**. Use os papéis semânticos paper, surface, surface2, subtle, line, ink e accent. Campos, autofill, foco, seleção de texto, gráficos e avisos também seguem o tema. [Variáveis de cor](frontend/src/index.css) · [Configuração Tailwind](frontend/tailwind.config.js)
- Use verde profundo para a ação principal e verde suave para seleção e foco. Preserve o fundo escuro quente e o contraste de texto claro. Mantenha laranja, vermelho e verde semântico para estados reais, com rótulos ou ícones junto à cor. Diagramas podem usar cores distintas por ramo para facilitar a leitura. [Estados da sessão](frontend/src/lib/status.ts) · [Paleta dos mapas](frontend/src/lib/mindmap.ts)
- Preserve contraste de pelo menos 4,5:1 para texto comum e 3:1 para texto grande. Use ink-soft para texto secundário que precisa ser lido. Valores decorativos com baixo contraste servem para bordas e detalhes visuais.
- Avisos de erro, alerta e sucesso usam os tokens semânticos `danger`, `warn` e `success`, cada um com `-fg`, `-bg` e `-line` que mudam com o tema e mantêm pelo menos 4,5:1 no claro e no escuro. Botões `danger` usam fundo sólido `danger` com texto branco, e nunca `danger-fg`, que é claro no tema escuro. [Variáveis de cor](frontend/src/index.css)
- Identifique quando as métricas cobrem somente as sessões já carregadas. Na biblioteca, preserve busca, filtro, posição e foco ao retornar de um detalhe. [Biblioteca](frontend/src/components/RecordingLibrary.tsx)

## Tipografia

- Use **Fraunces Variable** para a marca, saudação e títulos de página ou painel. Use **Instrument Sans Variable** em botões, campos, navegação e corpo. Use **JetBrains Mono Variable** para IDs, modelos, códigos, horários e metadados que se beneficiam de algarismos alinhados. [Fontes do aplicativo](frontend/src/main.tsx)
- A saudação escala de 1,8 a 4 rem. Permita quebra de linha com nomes longos e mantenha espaço para a edição do nome e para o logotipo. Nos diálogos nativos, use título serifado, texto e ações na fonte do Android e tamanhos em sp para acompanhar a escala do sistema.
- Localize rótulos, ações, estados e textos auxiliares em português brasileiro e inglês. Preserve títulos longos e termos técnicos. Em conteúdo gerado, preserve tabelas, equações, código e estruturas de leitura que o usuário já utiliza. [Idiomas da interface](frontend/src/lib/ui-language.ts) · [Traduções](frontend/src/lib/translations.en.ts)

## Layout e espaçamento

- Comece pela largura compacta e amplie espaço ou colunas conforme a tarefa. Os pontos de quebra do aplicativo são 420, 640, 768, 1024, 1280 e 1536 px. Revise também 320 px, retrato, paisagem, telas divididas e textos ampliados. Permita que colunas encolham, que textos quebrem e que painéis tenham rolagem interna.
- A barra superior contém a marca e um menu hambúrguer. A borda inferior separa o cabeçalho do conteúdo. Alinhe ambos às mesmas margens, com limite de 75 rem. Respeite os insets de recorte, barra de status, navegação e teclado, inclusive em paisagem. [Cabeçalho e áreas seguras](frontend/src/liquid.css)
- Configurações e Biblioteca são páginas próprias com o mesmo cabeçalho Liquid e margens responsivas. Em Configurações, agrupe os cartões em uma coluna no celular e no tablet e em duas a partir de 1024 px. Use campos e seletores com pelo menos 50 px de altura e mantenha as seções, as ações de salvar e restaurar e a versão acessíveis durante a rolagem. Os painéis de decisão abrem junto à borda inferior em telas estreitas e centralizam a partir de 640 px.
- Use alvos de toque de pelo menos 44 px nos controles primários, menus e itens de seleção da interface web. Use pelo menos 48 dp nos botões dos diálogos nativos. Preserve espaço entre alvos e verifique o fluxo com teclado e toque.
- No detalhe da sessão, as abas ficam em uma única linha. Quando a faixa exceder a largura disponível, use setas para revelar as próximas ou anteriores e preserve a rolagem por toque. Mantenha a aba ativa visível ao navegar por teclado ou por atalho. O cabeçalho e o player são compactos e o conteúdo da aba começa na primeira dobra de 320 × 640 px. A exportação para o Notion fica abaixo do conteúdo. Reserve folga inferior para o atalho de rolagem.

## Elevação e profundidade

- Use superfícies tonais, borda suave, brilho interno e sombra baixa para cartões. Reserve elevação maior para menus, seletores e diálogos. A luz verde da saudação e da marca pode ser mais intensa por fazer parte da identidade.
- Aplique desfoque somente quando ele ajuda a criar distância entre um diálogo e seu fundo. Mantenha textos e listas sobre superfícies legíveis. Concentre transições em abertura, seleção e pressão, com animações de opacidade e deslocamento que evitem repintar listas inteiras.
- A curva Liquid é **cubic-bezier(0.22, 1, 0.36, 1)**. Os controles usam cerca de 180 ms, os seletores 170 ms, os diálogos 250 ms e o menu 260 ms. Respeite a preferência de movimento reduzido no navegador e no Android. A abertura apresenta a marca estática no Android e pula a vinheta no navegador quando o usuário prefere movimento reduzido. [Transições](frontend/src/liquid.css) · [Abertura](frontend/src/startup.css)

## Formas

- Use os raios definidos nos tokens. Controles frequentes e ações principais podem ser cápsulas. Campos e listas usam cantos médios. Cartões, painéis e avisos usam raios maiores. Agrupe título, descrição, opções e rodapé dentro de uma superfície com divisões discretas.
- Use ícones Lucide nos componentes React. Ícones decorativos ficam fora da leitura assistiva. Botões com ícone como único conteúdo precisam de nome acessível. A marca usa o ativo próprio do aplicativo.

## Componentes e fluxos

### Navegação, início e biblioteca

- Mantenha **Início**, **Biblioteca**, **Configurações**, **Nova sessão** e o atalho de tema no menu principal de tela inteira. Em telas largas, limite a largura dos controles dentro do menu. O interruptor de tema e a versão ficam no rodapé, e as configurações também exibem a versão.
- A Biblioteca é uma tela própria com busca, filtros e gerenciamento. Busque e filtre no acervo inteiro e pagine os resultados. Use linhas com título, tipo de sessão, prévia disponível, metadados e estado. Permita que dados longos quebrem e que o estado passe para a linha seguinte em telas compactas.
- A tela inicial lista até cinco resultados recentes de transcrição ou resumo e oferece **Abrir biblioteca**. Se houver um rascunho salvo, ofereça um atalho para o seu detalhe. Em telas largas o atalho fica ao lado dos resultados. A seleção abre o detalhe, e Voltar retorna à origem. Os anúncios de produção pertencem ao Android nativo e ficam fora dos diálogos.
- Em Configurações, **Voltar** retorna à página de origem. Ao sair com edições pendentes, peça confirmação e mantenha os valores se o usuário cancelar. Atalhos para motores e Notion levam o foco à seção correspondente. [Página de configurações](frontend/src/components/SettingsPage.tsx)
- A biblioteca lembra busca, filtro, posição de rolagem e o último item aberto ao voltar de um detalhe, e oferece o filtro **Falhas**. A tela inicial mostra o total de falhas como atalho e recolhe o pedido de nome em **Personalizar saudação**.
- **Nova sessão** mantém **Sessão completa** e **Só transcrever**. Ambos permitem gravação ou importação de áudio e vídeo. A sessão completa também oferece documentos. O modo **Só transcrever** preserva a opção de gerar um resumo manualmente depois. - Em **Só transcrever**, a importação mostra arquivo, motor, idioma e título primeiro, e deixa os anexos em uma seção recolhida. Na sessão completa, os anexos continuam abertos.
- Durante a gravação ao vivo, anexos, anotações com marcador de tempo, título, estilo, idioma e melhoria de áudio ficam salvos neste aparelho em um banco próprio. Eles sobrevivem a pausa, minimização, interrupção do microfone, recriação da WebView e recarga. Ao reabrir o estúdio, as contagens e a aba de documentos aparecem, e o rascunho salvo mostra os anexos sem recarregar. O armazenamento é limpo só depois do envio confirmado ou do descarte confirmado. [Menu principal](frontend/src/components/WorkspaceMenu.tsx) · [Biblioteca](frontend/src/components/RecordingLibrary.tsx) · [Nova sessão](frontend/src/components/NewSessionModal.tsx) · [Persistência da gravação](frontend/src/lib/live-session-storage.ts)
- Depois de uma interrupção, mostre **Retomar gravação** ao lado das ações de salvar. Mantenha o rascunho acessível quando os anúncios ainda estiverem carregando e ofereça a escolha de outro motor no detalhe.

### Padrões Liquid da área de trabalho

- Alinhe a barra superior e as páginas pelo mesmo contêiner. Use papel quente no fundo, uma borda discreta no cabeçalho e superfícies tonais nos painéis. Mantenha o verde mais intenso no destaque do Início e nas ações principais. [Estilos compartilhados](frontend/src/liquid.css)
- No Início, concentre data, saudação e **Nova sessão** no destaque verde. A onda, a grade e o logotipo têm função decorativa. Mostre métricas em uma faixa com divisões suaves e organize resultados recentes em linhas. Use duas colunas quando houver espaço para apresentar os resultados e o rascunho lado a lado. [Início](frontend/src/App.tsx)
- No detalhe, apresente título, estado, data, metadados do áudio e ações de download e exportação antes do player. Mantenha a faixa de abas visível durante a rolagem. Preserve os rótulos completos, a seleção visível e o acesso aos materiais e ao histórico. [Detalhe da sessão](frontend/src/components/DetailView.tsx)
- Quando as abas transbordarem, reserve espaço para setas de pelo menos 44 px ao lado da faixa. Desative a direção que chegou à extremidade. As setas movem a faixa e mantêm a seleção. Os atalhos de teclado mudam a seleção e trazem a aba ativa à vista. Respeite a preferência de movimento reduzido ao rolar. [Abas](frontend/src/components/ui/tabs.tsx)
- Em mapas radiais densos, priorize a leitura do nó central dentro da área livre da barra de ferramentas. Em tela cheia, abra a visão geral. A ação **Mapa inteiro** reenquadra a estrutura e preserva zoom, gestos, edição e exportação. Nas barras do gráfico, mostre o nome, o valor e a proporção em texto e use a cor para vincular o tópico ao mapa. [Mapa e gráfico](frontend/src/components/MindmapPanel.tsx) · [Área do mapa](frontend/src/hooks/useCanvasViewport.ts)

### Campos, seletores e feedback

- Reutilize o componente **Select** para provedores, modelos, idiomas, filtros e versões. A lista Liquid mostra a opção atual com marca de seleção e pode trazer ícone, descrição e metadados. Adicione busca em listas extensas e entrada manual onde o fluxo já admite um ID próprio.
- Permita quebra de linha em rótulos, nomes de arquivos e modelos. Pré-visualizações curtas levam ao conteúdo completo. Em diálogos de edição, mantenha o cabeçalho e o rodapé visíveis e deixe o conteúdo rolar.
- A lista abre acima ou abaixo conforme o espaço e fica visível sobre painéis com rolagem, inclusive em navegadores sem Popover API. Dê suporte a setas, Home, End, Enter, Escape, Tab e Voltar. Ao fechar por escolha ou Escape, devolva o foco ao acionador. [Seletor compartilhado](frontend/src/components/ui/select.tsx)
- Use rótulos associados, foco visível, estados de carregamento, vazio, erro e sucesso, e mensagens que expliquem a recuperação. Preserve as abas do detalhe, o progresso da fila e as informações de histórico. Exiba falhas de operação junto à ação quando o usuário precisar decidir ou tentar de novo.
- Na ajuda de campos, mostre somente a explicação acionada. Mantenha o texto dentro da área visível, com quebra de linha. Abra pelo mouse, foco ou toque e permita fechar com Escape, Voltar ou toque fora.
- Nos campos de credenciais, associe a explicação ao campo e ofereça o link oficial do provedor junto aos passos para criar e copiar a chave. Para instâncias próprias, direcione ao painel do servidor quando ele for conhecido. [Ajuda de credenciais](frontend/src/components/ApiKeyHelp.tsx)
- No Notion, concentre exportação e atualização no detalhe da sessão. Exiba o link após enviar. Use a mesma página para reenvios e preserve edições fora da seção gerenciada pelo HiAnoter. [Exportação para o Notion](frontend/src/components/NotionExportCard.tsx) · [Contrato da integração](docs/API.md)
- No detalhe da sessão, **Exportar sessão** oferece PDF e Markdown com seleção do conteúdo disponível. No Markdown com imagens, informe que o ZIP mantém os arquivos juntos. Avise quando alguma imagem não puder ser incluída e entregue o conteúdo disponível. No Android, **Baixar arquivo** abre o seletor de destino e **Compartilhar arquivo** abre a folha de compartilhamento.
- O PDF do resumo usa o diálogo de impressão da plataforma. Imprima a síntese e as tarefas em fundo claro, com as fórmulas renderizadas e paginação livre. O cabeçalho de navegação e as abas ficam fora do documento.
- Em **Baixar gravação**, mostre os formatos disponíveis no servidor e explique quais usam o arquivo já salvo. No primeiro acesso e em **Armazenamento**, ofereça a compactação automática como escolha opcional, com intervalo editável. Confirme a remoção de um modelo local e identifique os que o aplicativo está usando.
- Na falta de conexão, a ação principal de finalizar ou importar áudio oferece **Adicionar à fila offline**. Mostre os itens guardados no aparelho na Biblioteca e mantenha os erros junto ao item.
- Na Biblioteca, mantenha projetos e filtros recolhidos até que o usuário precise deles. Permita combinar grupo, projeto, período e status e preserve os filtros ao voltar do detalhe.
- Na gravação e na importação, **Contexto da transcrição** reúne a descrição breve, os termos da sessão e o projeto. O glossário aparece ao selecionar um projeto que possui termos.
- No detalhe da sessão, a aba **Flashcards** permite gerar cartões com o motor de IA escolhido e mostra os cartões pendentes. Revele a resposta antes da avaliação. Preserve as versões geradas quando houver edição do mapa ou do gráfico. Mostre ações de retomada quando houver posição de áudio ou de leitura guardada.
- Use o verde profundo no nó central do mapa e superfícies tonais nos ramos. Mantenha as cores que distinguem as conexões. No gráfico, use barras arredondadas e deixe valor e porcentagem legíveis ao lado do tópico. Os mapas radial, em árvore e a prévia Mermaid compartilham a paleta. A exportação PNG e SVG resolve as cores do tema no arquivo.
- Quando o mapa radial estiver em uma coluna estreita, abra os mapas densos em uma escala que favoreça a leitura do nó central e do ramo próximo. Preserve **Ajustar mapa à tela** para enquadrar toda a estrutura e a visão geral ao abrir em tela cheia.
- No histórico, mostre uma prévia expansível por versão e identifique o modelo e a API registrados. Indique quando um resumo antigo não tem API registrada.
- Quando o processamento usar a API do HiAnoter, mostre apenas o nome da API no histórico, no progresso e nos diagnósticos.

### Permissões e atualizações

- No primeiro acesso, ofereça **Usar API do HiAnoter**, **Transcrever offline** e **Usar minhas chaves**. O texto sobre anúncios aparece só no Android nativo. O modo offline define Whisper local e desliga o resumo automático. [Primeiro acesso](frontend/src/components/OnboardingModal.tsx) · [Modos de uso](frontend/src/components/UsageModeOptions.tsx)
- Explique o motivo da permissão no momento em que ela ajuda. Nos avisos do HiAnoter, mostre um ícone, título, texto curto e as ações **Agora não** e **Permitir**. Solicite a autorização oficial após o toque. Respeite recusa, adiamento e configuração do sistema. Os controles pertinentes continuam disponíveis para recuperação.
- Os avisos próprios de atualização obrigatória e reinício do Android seguem a marca e o tema do HiAnoter, inclusive durante a inicialização da WebView. Mantenha **Atualizar agora** ou **Reiniciar agora** como ação principal. Ofereça **Depois** quando a política permitir e **Sair** no fluxo obrigatório. Confirmações da Play Store e permissões do Android ou do navegador usam a interface oficial desses sistemas. [Avisos de permissão](frontend/src/components/PermissionPrompt.tsx) · [Diálogo nativo](frontend/android/app/src/main/java/com/hianoter/app/AppUpdateDialog.java) · [Comportamento no Android](docs/ANDROID.md)

## Regras de manutenção e verificação

- Consulte este documento antes de editar uma superfície. Reutilize tokens e componentes e registre aqui mudanças no sistema visual, no comportamento compartilhado ou nos estados. Preserve paleta, marca e identidade fora do escopo autorizado. Mantenha a documentação e o código-fonte sincronizados na mesma alteração.
- Use o espaço para conteúdo e ações. Preserve a hierarquia, descarte decoração genérica e mantenha fontes, ícones e estilos consistentes. As orientações gerais de design do projeto e as específicas de web e mobile continuam aplicáveis. [Regras para agentes](AGENTS.md) · [Regras de design existentes](.agents/rules/design-rules.md) · [Frontend](.agents/agent/frontend-specialist.md) · [Mobile](.agents/agent/mobile-developer.md)
- Verifique fluxo real em tela pequena, tablet e desktop nos temas claro e escuro. Confira o Android nativo em emulador ou aparelho quando houver alteração de permissões, janela do sistema, anúncio, abertura ou atualização. Teste contraste, texto ampliado, teclado, Voltar, toque e movimento reduzido nas superfícies afetadas.
- Use os testes e o build do repositório para validar mudanças. Para capturas de revisão ou publicação, use dados fictícios e mantenha gravações e credenciais privadas fora das imagens. [Verificação e build](AGENTS.md) · [Publicação e imagens de loja](docs/PLAYSTORE.md)
