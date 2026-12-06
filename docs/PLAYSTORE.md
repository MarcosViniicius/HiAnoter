# 🚀 Publicação na Google Play, Monetização e Política de Privacidade

Guia unificado de lançamento e manutenção do **HiAnoter (`com.hianoter.app`)** na Google Play Store, incluindo configuração de assinatura, modo patrocinado, Google AdMob/UMP, serviços em primeiro plano, formulário de Segurança dos Dados e publicação da política de privacidade via GitHub Pages.

---

## 1. Metadados e Ficha da Loja

| Campo | Valor atual |
|---|---|
| **Nome do app** | HiAnoter |
| **Pacote Android** | `com.hianoter.app` |
| **Versão atual (`VERSION` / `build.gradle`)** | `versionName "1.3.2"` (lido de `VERSION`) · `versionCode 15` |
| **API de destino** | `targetSdk 36` (Android 16) · ABIs `arm64-v8a`, `x86_64` (16 KB page size) |
| **Idioma padrão** | Português (Brasil) — `pt-BR` (suporte também a `en`) |
| **Categoria / Preço** | Produtividade · Gratuito (contém anúncios) |
| **E-mail de suporte** | `marcosvinicius.lucena27@gmail.com` |
| **Política de privacidade pública** | `https://marcosviniicius.github.io/HiAnoter/privacy-policy.html` |

### Textos da Loja

**Descrição curta:**
```text
Grave, transcreva e resuma reuniões, entrevistas, palestras, ideias e aulas.
```

**Descrição completa:**
```text
Transforme reuniões, entrevistas, palestras, ideias e aulas em uma biblioteca organizada e pesquisável. Com o HiAnoter, você grava pelo celular com perfis de captação dedicados ou importa qualquer áudio, gera transcrições com marcações de tempo e reúne documentos e notas na mesma sessão.

• Grave ao vivo com gravador nativo e escolha o perfil ideal para o ambiente (Voz distante, Sala com eco, Sala sem eco, Estúdio ou Barulhento), acompanhando pela notificação mesmo em segundo plano.
• Importe arquivos como M4A, MP3, WAV e outros. Escolha o idioma e consulte a transcrição completa com marcações de tempo.
• Use o Whisper offline no aparelho após baixar o modelo, ou utilize transcrição e IA na nuvem (no modo patrocinado ou com suas próprias chaves).
• Reúna anotações, PDFs e imagens junto ao áudio. Gere resumos executivos, detalhados ou estruturados, mapas mentais e converse com o assistente sobre toda a sessão.
• Copie a transcrição com ou sem timestamps e exporte os resultados para Markdown, Notion, SRT/VTT, PDF e outras ferramentas.

No modo local, gravações e resultados ficam na biblioteca do aparelho. Recursos em nuvem e o download de modelos usam internet. Chaves de API opcionais podem ter custos cobrados pelo provedor escolhido.
```

**Notas da versão (`pt-BR`):**
```text
• Interface Liquid renovada, com painéis arredondados e transições suaves nos temas claro e escuro.
• Nova logomarca em vidro verde-escuro e ícone atualizado no Android.
• Nova abertura do HiAnoter, com onda sonora, reflexo na marca e suporte a movimento reduzido.
• Novo visual para o menu, a biblioteca, o estúdio, as sessões e as configurações. As opções da sessão por documentos se ajustam melhor a telas estreitas.
```

### Assets Visuais

Localizados em `frontend/android/play-assets/` (regeneráveis via `python scripts/android/generate_android_icons.py`):
- Ícone 512 × 512: `frontend/android/play-assets/icon-512.png`
- Gráfico de destaque 1024 × 500: `frontend/android/play-assets/feature-graphic-1024x500.png`
- Capturas de telefone da versão 1.2.9: `frontend/android/play-assets/screenshots/1.2.9/`

---

## 2. Modo Patrocinado e Google AdMob

Em **Configurações → Principais**, o usuário escolhe separadamente os motores padrão de transcrição e geração. A API do HiAnoter cobre a transcrição em nuvem (`openai/whisper-large-v3-turbo`) e a geração (`~deepseek/deepseek-flash-latest`) dentro da cota configurada. É possível combinar a API patrocinada com Whisper local ou chaves próprias, por exemplo, Whisper para transcrever e HiAnoter para resumos.

### 2.1 Configurar o Processamento Patrocinado no Build Android

Há duas formas de habilitar o modo patrocinado (sem nenhuma das duas, o modo aparece como indisponível):

1. **Chave OpenRouter embutida (direto do aparelho)**:
   - Crie o arquivo local (ignorado pelo Git) `frontend/android/sponsored.properties`:
     ```properties
     openrouterApiKey=sk-or-v1-...
     ```
   - Ou defina a variável de ambiente `HIANOTER_ANDROID_OPENROUTER_API_KEY` (tem precedência em CI/build automatizado).
   - O Gradle cifra a chave com **AES-GCM** no `BuildConfig`. Como o app contém o material de decriptação, **configure limite estrito de crédito na chave no OpenRouter**.
2. **Serviço intermediário (recomendado para controle centralizado de cotas)**:
   - Faça deploy de `backend/sponsored_gateway.py` atrás de HTTPS (ver [`docs/DESKTOP-DEPLOY.md`](DESKTOP-DEPLOY.md#7-deploy-do-gateway-do-modo-patrocinado-sponsored_gatewaypy)).
   - Exporte `SPONSORED_API_URL=https://seu-gateway/v1` no ambiente antes de rodar `.\android.cmd release`.

### 2.2 Blocos do Google AdMob e Consentimento (UMP)

| ID AdMob (`com.hianoter.app`) | Papel | Exibição |
|---|---|---|
| `ca-app-pub-8729769513660491~2151997837` | App ID Android | Inicialização do SDK |
| `ca-app-pub-8729769513660491/5695783339` | Banner Início | Tela inicial (todos os motores) |
| `ca-app-pub-8729769513660491/6225607231` | Banner Biblioteca | Acima da busca e da lista (todos os motores) |

- A integração AdMob roda somente no app Android instalado. Builds **debug** usam os IDs de demonstração do Google.
- Builds **release** usam os IDs acima (sobrescrevíveis via variáveis de ambiente no `build.gradle`).
- Para inspecionar o espaço dos banners sem carregar anúncios reais, defina `VITE_ADS_PREVIEW=true`.
- Configure e publique uma mensagem de consentimento para o HiAnoter em **Privacidade e mensagens** no AdMob. O SDK UMP consulta o consentimento antes do primeiro anúncio e expõe **Configurações → Geral → Opções de publicidade** quando exigido.
- Se o Logcat registrar `Publisher misconfiguration` e `no form(s) configured`, confira se a mensagem publicada está vinculada ao App ID do HiAnoter. Repita o teste com o APK extraído do AAB de release em um emulador, mantendo o modo de anúncios de teste do Google.

---

## 3. Conteúdo do App, Serviços em Primeiro Plano e Segurança dos Dados

### 3.1 Declarações Gerais na Play Console

| Formulário | Preenchimento |
|---|---|
| **Acesso ao app** | Abre sem conta. O modo patrocinado permite testar transcrição na nuvem; para testar offline, escolha **Motor de transcrição → Whisper Local (Offline)**. |
| **Contém anúncios** | **Sim** (Google AdMob). |
| **Criação de conta** | Não cria conta com o desenvolvedor. A senha opcional é local na instância escolhida. |
| **Público-alvo / IARC** | Sugestão: adultos (18+). No questionário IARC, informe geração opcional de texto por IA; não há feed nem chat público entre usuários. |

### 3.2 Serviços em Primeiro Plano (FGS)

- **`FOREGROUND_SERVICE_MICROPHONE`** (*Acesso ao áudio em segundo plano*):
  - **Descrição da função**: o usuário inicia uma gravação no estúdio do HiAnoter com o app aberto e concede acesso ao microfone. O serviço mantém a captura ao trocar de app ou bloquear a tela com notificação visível, encerrando ao finalizar a gravação.
  - **Impacto da interrupção**: partes da aula ou reunião deixam de ser capturadas se o serviço atrasar ou for interrompido.
  - **Vídeo de revisão**: forneça URL pública/não listada mostrando início da gravação, notificação com o app minimizado e salvamento do rascunho.
- **`FOREGROUND_SERVICE_MEDIA_PROCESSING`** (Android 15+) e **`FOREGROUND_SERVICE_DATA_SYNC`** (Android ≤ 14):
  - Mantém a fila de transcrição ativa em segundo plano até concluir todos os itens e exibe notificação de progresso/conclusão. Demonstre no vídeo o início da transcrição, bloqueio de tela e conclusão.

### 3.3 Formulário de Segurança dos Dados

- **Coleta ou compartilhamento**: **Sim** (considera todos os fluxos opcionais + SDK do AdMob). Finalidade principal: **Funcionalidade do app** (+ publicidade/análise/prevenção a fraudes pelo SDK do AdMob, incluindo ID de publicidade, IP, diagnósticos e interações).
- **Tipos de dados opcionais (dependem da configuração/ação do usuário)**:
  - *Áudio/voz*: transcrição em nuvem, modo patrocinado (OpenRouter/gateway) ou envio a servidor HiAnoter remoto.
  - *Arquivos/documentos e fotos/vídeos*: anexos enviados ao servidor remoto ou ao LLM multimodal.
  - *Outras mensagens / conteúdos gerados*: perguntas do chat, transcrições, notas e resumos enviados às APIs configuradas ou ao Notion.
  - *Outras informações pessoais*: credenciais/chaves informadas para autenticar nos provedores ou servidor remoto.
- **Criptografia em trânsito**: informe **Não** na pergunta sobre *todos* os dados, pois o usuário pode apontar manualmente para um servidor HiAnoter HTTP na rede local.
- **Exclusão**: disponível diretamente na biblioteca e nas configurações da instância; pedidos sobre suporte são atendidos pelo e-mail público.

---

## 4. Política de Privacidade e GitHub Pages

A política embarcada vive em [`frontend/public/privacy.html`](../frontend/public/privacy.html) (aberta no app em **Configurações → Principais → Política de privacidade**).

A cópia pública fica em [`docs/privacy-policy.html`](privacy-policy.html) e é publicada automaticamente em `https://marcosviniicius.github.io/HiAnoter/privacy-policy.html` pelo workflow [`.github/workflows/privacy-pages.yml`](../.github/workflows/privacy-pages.yml).

Sempre que atualizar a política, sincronize os dois arquivos antes do commit/push para `main` (o workflow falha se houver qualquer diferença entre eles):

```powershell
Copy-Item -LiteralPath frontend/public/privacy.html -Destination docs/privacy-policy.html
```

---

## 5. Passo a Passo para Gerar e Enviar uma Release (AAB)

### Primeira vez (configurar chave de upload)

1. Gere o keystore (validade de 30 anos):
   ```cmd
   .\android.cmd keystore
   ```
2. Copie `frontend/android/keystore.properties.example` para `frontend/android/keystore.properties` e preencha `storeFile`, `storePassword`, `keyAlias` e `keyPassword`.
3. **Faça backup seguro fora do Git** de `frontend/android/hianoter-release.jks` e das senhas.

### A cada nova versão

1. Atualize `VERSION` e sincronize a versão em `frontend/package.json` e `frontend/package-lock.json`.
2. Confirme que `frontend/public/privacy.html` e `docs/privacy-policy.html` estão idênticos e publicados.
3. Confira `frontend/android/sponsored.properties` (ou `SPONSORED_API_URL`) se o modo patrocinado for incluído.
4. Gere o AAB assinado incrementando `versionCode` automaticamente (verifique que supera o último código na Play Console):
   ```cmd
   .\android.cmd release-next
   ```
5. Valide o AAB gerado em `dist-android/HiAnoter-<versão>-<AAAAMMDD-HHMM>.aab` e envie na Play Console (**Teste interno** ou **Teste fechado** → **Produção**).
   > Para contas pessoais criadas após 13/11/2023, o Google exige teste fechado com pelo menos 12 testadores inscritos por 14 dias consecutivos antes de liberar produção.
6. Em **Configuração → Integridade do app**, mantenha o **Play App Signing** habilitado.
