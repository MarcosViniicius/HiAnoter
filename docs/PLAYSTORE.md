# Publicação do HiAnoter no Google Play

## Ficha da loja

| Campo | Valor |
|---|---|
| Nome | HiAnoter |
| Idioma padrão | Português (Brasil) — `pt-BR` |
| Tipo | Aplicativo |
| Categoria | Produtividade |
| Preço inicial | Gratuito |
| E-mail de suporte | `marcosvinicius.lucena27@gmail.com` |
| Pacote Android | `com.hianoter.app` |
| Nome da versão | `1.0` |
| Código da versão | `1` |
| API Android de destino | `36` (Android 16) |

**Descrição curta**

```text
Grave e transcreva áudios. Organize aulas e reuniões com resumos e notas.
```

**Descrição completa**

```text
Transforme gravações de aulas, reuniões e entrevistas em uma biblioteca de consulta. Com o HiAnoter, você pode gravar no celular ou importar um áudio que já tem, transcrever a fala e reunir os materiais da mesma sessão.

• Grave áudio no celular e acompanhe a notificação quando a gravação estiver em andamento.
• Importe arquivos como M4A, MP3 e WAV. Escolha o idioma e consulte a transcrição com marcações de tempo.
• Use o Whisper no aparelho após baixar o modelo, ou configure um provedor de transcrição na nuvem.
• Reúna anotações e documentos junto ao áudio. Com uma API de IA configurada, gere resumos e mapas mentais ou faça perguntas sobre a gravação e os materiais.
• Copie a transcrição com ou sem marcações de tempo e exporte os resultados para usar em outras ferramentas.

No modo local, gravações e resultados ficam na biblioteca do aparelho. Recursos em nuvem e o download de modelos usam internet. As APIs opcionais usam a chave que você configura e podem ter custos cobrados pelo provedor.
```

**Notas da versão — Português (Brasil)**

```text
Primeira versão do HiAnoter para Android. Grave ou importe áudios, transcreva com marcações de tempo e organize suas sessões com notas e documentos. O app oferece transcrição local e integração opcional com serviços de IA para resumos e mapas mentais.
```

Use o [ícone de 512 × 512](../frontend/android/play-assets/icon-512.png), o [gráfico de destaque de 1024 × 500](../frontend/android/play-assets/feature-graphic-1024x500.png) e pelo menos duas [capturas de telefone](../frontend/android/play-assets/screenshots/). [Requisitos das imagens](https://support.google.com/googleplay/android-developer/answer/9866151)

Sugestões de texto alternativo para as capturas do kit

- `01-inicio.png` — Tela inicial com as opções de gravar áudio, importar um arquivo e organizar materiais de estudo.
- `02-estudio.png` — Estúdio de gravação com controle para iniciar a captura pelo microfone.
- `03-gravando.png` — Estúdio durante a gravação, com controles de pausa e salvamento.
- `04-rascunho.png` — Gravação salva na biblioteca, pronta para processamento posterior.

## Conteúdo do app

| Formulário | Preenchimento |
|---|---|
| Acesso ao app | O app abre sem conta. Para testar, grave ou importe um arquivo e salve como rascunho. Para transcrever offline, selecione **Local**, escolha **tiny** e baixe o modelo. Recursos de nuvem usam uma chave escolhida pelo usuário. |
| Contém anúncios | Não. |
| Criação de conta | O app não cria conta com o desenvolvedor. A senha opcional protege a instância escolhida. |
| Público-alvo | Sugestão de lançamento: adultos (18+). Confirme a faixa de público que você pretende alcançar. |
| Classificação indicativa | Responda ao questionário IARC. Informe a geração opcional de texto por IA quando perguntado. O app não tem feed público de usuários nem conversas entre usuários. |
| Política de privacidade | Cole o [endereço público da política](https://marcosviniicius.github.io/HiAnoter/privacy-policy.html). A mesma página está no app em **Configurações → Principais → Política de privacidade**. [Publicação no GitHub Pages](PUBLICAR-POLITICA.md) |

### Serviço em primeiro plano — microfone

Escolha **Acesso ao áudio em segundo plano** para `FOREGROUND_SERVICE_MICROPHONE`. O Google pede texto sobre a função, o impacto de interrupção e uma URL de vídeo acessível aos revisores. [Declaração de serviço em primeiro plano](https://support.google.com/googleplay/android-developer/answer/13392821)

O vídeo `gravacao-segundo-plano.mp4` do kit foi gravado no emulador Android e mostra o início da captura, a notificação após sair do app e o salvamento do rascunho. Hospede o MP4 ou publique-o como vídeo não listado e cole o link na declaração do microfone.

**Descrição da função**

```text
O usuário inicia uma gravação no estúdio do HiAnoter com o app aberto e concede acesso ao microfone. O serviço de primeiro plano do tipo microfone mantém a captura quando o usuário alterna de aplicativo ou bloqueia a tela. A notificação mostra que a gravação está em andamento. Ao finalizar a gravação, o serviço é encerrado, e o usuário pode salvar o áudio para transcrever depois.
```

**Impacto se o serviço for adiado ou interrompido**

```text
Se o serviço começar com atraso, o áudio pode parar de ser capturado quando o usuário trocar de aplicativo. Se o Android interromper o serviço durante a gravação, partes da aula ou reunião podem ficar ausentes. A continuidade da captura é necessária durante a sessão iniciada pelo usuário.
```

### Segurança dos dados

O formulário considera todos os fluxos distribuídos. Use **Sim** para a pergunta geral sobre coleta ou compartilhamento. O modo embarcado mantém a biblioteca no aparelho, e os recursos opcionais enviam dados ao servidor ou provedor escolhido. A finalidade desses fluxos é **Funcionalidade do app**. [Orientação sobre o formulário](https://support.google.com/googleplay/android-developer/answer/10787469)

| Tipo de dado | Fluxo a declarar |
|---|---|
| Gravações de voz ou som e outros arquivos de áudio | Transcrição em nuvem e envio à instância HiAnoter escolhida. |
| Arquivos e documentos | Materiais anexados em uma instância remota e conteúdo enviado à IA quando o recurso usa anexos. |
| Fotos e vídeos | Fotos e páginas como imagens em recursos multimodais. Vídeos importados podem ser enviados à instância HiAnoter escolhida. |
| Outras mensagens no app | Perguntas e contexto enviados no chat com a API de IA. |
| Outros conteúdos gerados pelo usuário | Transcrições, notas, resumos e outros textos usados nas integrações e nas APIs escolhidas. |
| Outras informações pessoais, quando aplicável | Credenciais e chaves configuradas para autenticar nos provedores ou na instância escolhida. |

- Os envios são opcionais e dependem da configuração ou ação do usuário. Provedores têm suas próprias regras de retenção. Declare retenção efêmera só quando puder demonstrá-la para todos os caminhos daquele tipo de dado.
- **Criptografia em trânsito**: informe **Não** na pergunta sobre todos os dados. O app suporta endpoints HTTP configurados pelo usuário, inclusive um servidor HiAnoter na rede local.
- **Exclusão**: a biblioteca e as configurações oferecem exclusão na instância em uso. Dados já enviados aos serviços externos são administrados por cada destino. O e-mail público atende pedidos sobre mensagens enviadas ao suporte.
- O app não inclui SDK de anúncios ou analytics. Nos campos de compartilhamento, avalie as exceções de transferência claramente iniciada pelo usuário descritas pelo Google. O resumo automático também é um fluxo de envio quando configurado.

## Envio e manutenção

1. Em **Configuração → Integridade do app**, use o Play App Signing. O AAB desta versão usa a chave de upload gerada para o primeiro envio.
2. Envie o `.aab` para **Teste interno** ou **Teste fechado**. Preencha as declarações antes de enviar para revisão.
3. Se sua conta pessoal foi criada após 13 de novembro de 2023, o Google exige teste fechado com pelo menos 12 testadores inscritos por 14 dias consecutivos para pedir acesso à produção. [Requisitos para contas pessoais](https://support.google.com/googleplay/android-developer/answer/14151465)
4. Guarde um backup privado de `frontend/android/hianoter-release.jks` e de suas credenciais de assinatura. O arquivo `keystore.properties` mantém a configuração local. Nenhum dos dois vai para o Play Console junto do AAB.
5. Para versões futuras, use `.\scripts\android-release.ps1 -BumpVersionCode` e mantenha a mesma chave de upload. Confirme que o código de versão é maior do que o último enviado.
