const assert = require('node:assert/strict');
const path = require('node:path');
const { runCase, openImport, detail, openMenu, openAppSettings, chooseOption } = require('./fixture.cjs');
const { artifacts } = require('./runtime.cjs');

(async () => {
  await runCase({ mobile: true, configure: context => context.addInitScript(() => {
    localStorage.setItem('hinoter_theme', 'dark');
  }) }, async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openAppSettings(page);
    const settings = page.getByRole('region', { name: 'Configurações', exact: true });
    const audio = settings.getByLabel('Padrão de transcrição', { exact: true });
    const ai = settings.getByLabel('Padrão de geração com IA', { exact: true });

    const checkGuide = async (field, url, text) => {
      await field.waitFor();
      const id = await field.getAttribute('aria-describedby');
      assert.ok(id, 'the input is associated with its provider instructions');
      const help = page.locator(`[id=${JSON.stringify(id)}]`);
      assert.match(await help.innerText(), text);
      const link = help.locator('..').getByRole('link');
      if (!url) {
        assert.equal(await link.count(), 0);
        return;
      }
      assert.equal(await link.getAttribute('href'), url);
      assert.equal(await link.getAttribute('target'), '_blank');
      assert.match(await link.getAttribute('rel'), /\bnoopener\b/);
    };

    for (const [id, name, url, instructions] of [
      ['openrouter', 'OpenRouter', 'https://openrouter.ai/keys', /clique em Create/],
      ['openai', 'OpenAI', 'https://platform.openai.com/api-keys', /Create new secret key/],
      ['groq', 'Groq', 'https://console.groq.com/keys', /escolha seu projeto/],
    ]) {
      await chooseOption(audio, id);
      await checkGuide(settings.getByLabel(`Chave de API · ${name}`, { exact: true }), url, instructions);
    }
    const groq = settings.getByRole('link', { name: 'Obter chave no GroqCloud' });
    await groq.focus();
    assert.ok(await groq.evaluate(link => link === document.activeElement));
    const tapTarget = await groq.boundingBox();
    assert.ok(tapTarget.height >= 44 && tapTarget.x >= 0 && tapTarget.x + tapTarget.width <= 320);
    for (const name of ['Exportações & Backups', 'Salvar Configurações']) {
      assert.ok(await settings.getByRole('button', { name, exact: true }).evaluate(button => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }), `${name} must stay above the focused form card`);
    }
    await page.screenshot({ path: path.join(artifacts, 'api-key-help-mobile.png'), animations: 'disabled' });
    await context.route('https://console.groq.com/keys', route => route.fulfill({ body: 'GroqCloud' }));
    const [panel] = await Promise.all([page.waitForEvent('popup'), groq.press('Enter')]);
    await panel.waitForURL('https://console.groq.com/keys');
    await panel.close();
    await settings.waitFor();

    const generationKey = settings.getByLabel('Chave de API', { exact: true });
    await chooseOption(ai, 'gemini');
    await checkGuide(generationKey, 'https://aistudio.google.com/app/apikey', /escolha um projeto/);
    await chooseOption(ai, 'freellmapi');
    assert.equal(await generationKey.count(), 0);
    await settings.getByRole('button', { name: /Servidor externo/ }).click();
    await settings.getByLabel('URL da API', { exact: true }).fill('https://llm.example.test/instance/v1?temp=example');
    await checkGuide(generationKey, 'https://llm.example.test/instance/', /chave unificada/);
    await chooseOption(ai, 'custom');
    await checkGuide(generationKey, 'https://docs.ollama.com/api/authentication', /Ollama local/);
    await settings.getByLabel('URL da API', { exact: true }).fill('https://api.deepseek.com/v1');
    await checkGuide(generationKey, 'https://platform.deepseek.com/api_keys', /DeepSeek/);
    await settings.getByLabel('URL da API', { exact: true }).fill('https://api.example.test/v1');
    await checkGuide(generationKey, null, /peça uma ao administrador/);

    await checkGuide(settings.getByLabel('Token de integração do Notion', { exact: true }),
      'https://www.notion.so/profile/integrations', /conexão interna/);
    await chooseOption(audio, 'local');
    await settings.getByText('O Whisper Local usa um modelo baixado no aparelho e dispensa chave de API.').waitFor();

    await page.setViewportSize({ width: 768, height: 1024 });
    await chooseOption(settings.getByLabel('Idioma da interface', { exact: true }), 'en');
    const english = page.getByRole('region', { name: 'Settings', exact: true });
    await english.getByText(/Local Whisper uses a model downloaded/).waitFor();
    await checkGuide(english.getByLabel('Notion integration token', { exact: true }),
      'https://www.notion.so/profile/integrations', /Create an internal connection/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await page.setViewportSize({ width: 1440, height: 900 });
    await english.getByRole('button', { name: /^Light\b/ }).click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await english.getByRole('link', { name: 'Create a Notion integration' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(artifacts, 'api-key-help-desktop.png'), animations: 'disabled' });
    console.log('PASS: localized API key instructions and provider dashboards on mobile, tablet and desktop');
  });

  await runCase({ mobile: true, configure: context => context.addInitScript(() => {
    window.notificationRequests = 0;
    Object.defineProperty(Notification, 'permission', { get: () => window.notificationRequests ? 'denied' : 'default' });
    Notification.requestPermission = async () => { window.notificationRequests++; return 'denied'; };
  }) }, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openAppSettings(page);
    const settings = page.getByRole('region', { name: 'Configurações', exact: true });
    const engine = settings.getByLabel('Padrão de transcrição');
    await engine.scrollIntoViewIfNeeded();
    await engine.press('ArrowDown');
    const listbox = page.getByRole('listbox');
    await page.locator('.hianoter-launch').waitFor({ state: 'hidden' });
    await page.screenshot({ path: path.join(artifacts, 'liquid-provider-menu-320.png'), animations: 'disabled' });
    const popup = await page.locator('.liquid-select-popover').boundingBox();
    assert.ok(popup.y >= 0 && popup.y + popup.height <= 568, JSON.stringify(popup));
    await page.keyboard.press('Escape');
    await listbox.waitFor({ state: 'hidden' });
    await settings.waitFor();
    assert.ok(await engine.evaluate(node => node === document.activeElement));
    await engine.press('ArrowDown');
    await page.keyboard.press('End');
    const selectedValue = await page.evaluate(() => document.activeElement.dataset.optionValue);
    await page.keyboard.press('Enter');
    assert.equal(await engine.getAttribute('data-value'), selectedValue);
    await engine.scrollIntoViewIfNeeded();
    await engine.press('ArrowDown');
    await listbox.waitFor();
    assert.equal(await page.evaluate(() => document.dispatchEvent(new CustomEvent('hinoter:back', { bubbles: true, cancelable: true }))), false);
    await listbox.waitFor({ state: 'hidden' });

    const allow = settings.getByRole('button', { name: 'Permitir notificações' });
    await allow.click();
    const prompt = page.getByRole('dialog', { name: 'Ativar notificações' });
    await prompt.waitFor();
    await page.screenshot({ path: path.join(artifacts, 'liquid-notification-permission-320.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await prompt.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.notificationRequests), 0);
    await settings.waitFor();
    await allow.click();
    await prompt.getByRole('button', { name: 'Permitir notificações' }).click();
    await settings.getByText('Permita notificações nas configurações do dispositivo ou do site.').waitFor();
    assert.equal(await page.evaluate(() => window.notificationRequests), 1);
  });

  await runCase({ configure: context => context.addInitScript(() => {
    HTMLElement.prototype.showPopover = undefined;
    localStorage.setItem('hinoter_theme', 'dark');
  }) }, async ({ page }) => {
    const upload = await openImport(page);
    const language = upload.getByRole('combobox', { name: 'Idioma do áudio' });
    await language.click();
    const search = page.getByRole('textbox', { name: 'Buscar idioma…' });
    await search.fill('franc');
    const french = page.getByRole('option', { name: 'Francês' });
    await french.click({ trial: true });
    await page.screenshot({ path: path.join(artifacts, 'liquid-language-menu-desktop.png'), animations: 'disabled' });
    await search.press('Enter');
    assert.equal(await language.getAttribute('data-value'), 'fr');
    assert.ok(await language.evaluate(node => node === document.activeElement));
  });

  await runCase({ mobile: true, showOnboarding: true, sponsoredAvailable: true }, async ({ page, calls }) => {
    const welcome = page.getByRole('dialog', { name: 'Boas-vindas ao HiAnoter' });
    assert.equal(await welcome.getByRole('radio', { name: 'Usar API do HiAnoter' }).isChecked(), true);
    await page.setViewportSize({ width: 320, height: 568 });
    await welcome.getByRole('button', { name: 'Continuar', exact: true }).click();
    const preferences = page.getByRole('dialog', { name: 'Motores de processamento' });
    assert.ok(await preferences.evaluate(panel => panel.scrollWidth <= panel.clientWidth));
    await page.locator('.hianoter-launch').waitFor({ state: 'hidden' });
    await page.screenshot({ path: path.join(artifacts, 'onboarding-320.png'), animations: 'disabled' });
    await chooseOption(preferences.getByLabel('Idioma padrão do áudio'), 'pt-br');
    await preferences.getByRole('button', { name: 'Salvar e começar', exact: true }).click();
    await preferences.waitFor({ state: 'hidden' });
    assert.deepEqual(JSON.parse(calls.find(call => call.method === 'PATCH').body).values, {
      default_transcription_provider: 'hianoter', default_llm_provider: 'hianoter', whisper_language: 'pt-br',
    });
    await page.locator('[data-ad-placement="home"]').waitFor({ state: 'attached' });

    const upload = await openImport(page);
    await chooseOption(upload.getByLabel('Motor de transcrição', { exact: true }), 'local');
    assert.equal(await upload.getByLabel('IA para resumos e mapas', { exact: true }).getAttribute('data-value'), 'hianoter');
    assert.equal(await upload.getByRole('combobox', { name: 'Idioma do áudio' }).getAttribute('data-value'), 'pt-br');
    await upload.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    const sent = calls.find(call => call.path === '/api/recordings/upload');
    assert.equal(sent.query.transcription_provider, 'local');
    assert.equal(sent.query.llm_provider, 'hianoter');
    assert.equal(sent.query.language, 'pt-br');
    assert.equal(sent.query.whisper_model, 'tiny');
    const process = JSON.parse(calls.find(call => /\/process$/.test(call.path) && call.method === 'POST').body);
    assert.equal(process.transcription_provider, 'local');
    assert.equal(process.llm_provider, 'hianoter');
    assert.equal(calls.filter(call => call.method === 'PATCH').length, 1);

    await openAppSettings(page);
    const settings = page.getByRole('region', { name: 'Configurações', exact: true });
    await chooseOption(settings.getByLabel('Padrão de transcrição'), 'local');
    await chooseOption(settings.getByLabel('Padrão de geração com IA'), 'gemini');
    await settings.getByLabel('Chave de API', { exact: true }).fill('test-gemini-credential');
    await settings.getByRole('button', { name: 'Salvar Configurações', exact: true }).click();
    await page.getByText('Configurações salvas com sucesso.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Voltar das configurações', exact: true }).click();
    const menu = await openMenu(page);
    await menu.getByRole('button', { name: 'Início', exact: true }).click();
    await page.locator('[data-ad-placement="home"]').waitFor({ state: 'attached' });
    await page.getByRole('button', { name: 'Abrir biblioteca', exact: true }).click();
    await page.waitForURL('**/#/library');
    await page.getByRole('region', { name: /^Biblioteca/ })
      .locator('[data-ad-placement="library"]').waitFor({ state: 'attached' });
  });

  await runCase({ mobile: true, recordings: Array.from({ length: 215 }, (_, i) => detail(`long-list-${i}`, `Sessão ${i + 1}`)) }, async ({ page }) => {
    await page.getByRole('button', { name: 'Abrir biblioteca' }).click();
    await page.getByText('200 carregadas', { exact: true }).waitFor();
    const card = page.locator('[data-recording-id="long-list-198"]');
    await card.click();
    await page.getByRole('button', { name: 'Biblioteca', exact: true }).click();
    await page.waitForFunction(() => {
      const card = document.activeElement;
      if (card?.getAttribute('data-recording-id') !== 'long-list-198') return false;
      const { top, bottom } = card.getBoundingClientRect();
      return top < innerHeight && bottom > 0;
    });
    await page.getByRole('button', { name: 'Carregar mais', exact: true }).click();
    await page.getByText('215', { exact: true }).waitFor();
  });

  for (const mobile of [false, true]) {
    const recordings = [
      detail('draft', 'Rascunho mais novo'),
      ...Array.from({ length: 6 }, (_, index) => ({
        ...detail('result-' + index, 'Resultado ' + (index + 1)),
        created_at: new Date(Date.UTC(2026, 11, 6 - index, 12)).toISOString(),
        status: 'COMPLETED',
        summary_preview: index % 2 === 0 ? 'Resumo de teste' : null,
      })),
    ];
    await runCase({ mobile, recordings, configure: context => context.addInitScript(() => {
      localStorage.setItem('hinoter_theme', 'dark');
      localStorage.setItem('hinoter_user_name', 'Marcos');
    }) }, async ({ page }) => {
      const device = mobile ? 'mobile' : 'desktop';
      if (mobile) await page.setViewportSize({ width: 320, height: 800 });
      const recent = page.getByRole('region', { name: 'Resultados recentes' });
      await recent.getByRole('button', { name: /^Resultado 5/ }).waitFor();
      assert.equal(await recent.getByRole('listitem').count(), 5);
      assert.equal(await recent.getByText('Rascunho mais novo', { exact: true }).count(), 0);
      assert.equal(await page.getByRole('textbox', { name: 'Buscar gravações' }).count(), 0);
      await page.screenshot({ path: path.join(artifacts, 'workspace-home-' + device + '.png'), animations: 'disabled' });

      const menu = await openMenu(page);
      await menu.waitFor();
      const menuBox = await menu.boundingBox();
      const viewport = page.viewportSize();
      assert.ok(menuBox && Math.abs(menuBox.width - viewport.width) < 2 && Math.abs(menuBox.height - viewport.height) < 2,
        "the menu fills the viewport on desktop and mobile");
      const theme = menu.getByRole('switch', { name: 'Tema escuro' });
      assert.equal(await theme.getAttribute('aria-checked'), 'true');
      await theme.click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
      await theme.click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      await page.screenshot({ path: path.join(artifacts, 'workspace-menu-' + device + '.png'), animations: 'disabled' });
      await menu.getByRole('button', { name: 'Biblioteca', exact: true }).click();
      await page.waitForURL('**/#/library');
      await menu.waitFor({ state: 'hidden' });

      const library = page.getByRole('region', { name: /^Biblioteca/ });
      await library.getByRole('textbox', { name: 'Buscar gravações' }).waitFor();
      await library.getByRole('button', { name: /^Resultado 6/ }).waitFor();
      assert.equal(await recent.count(), 0);
      assert.ok(await library.getByRole('heading').evaluate(title => title === document.activeElement));
      await page.screenshot({ path: path.join(artifacts, 'workspace-library-' + device + '.png'), animations: 'disabled' });

      await library.getByRole('button', { name: /^Rascunho mais novo/ }).click();
      await page.waitForURL('**/#/recording/draft');
      await page.getByRole('button', { name: 'Biblioteca', exact: true }).click();
      await page.waitForURL('**/#/library');
      await openMenu(page);
      assert.equal(await menu.getByRole('button', { name: 'Biblioteca', exact: true }).getAttribute('aria-current'), 'page');
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
      assert.ok(await page.getByRole('button', { name: 'Abrir menu' }).evaluate(button => button === document.activeElement));

      await openMenu(page);
      await menu.getByRole('button', { name: 'Nova sessão', exact: true }).click();
      const session = page.getByRole('dialog', { name: 'Nova sessão', exact: true });
      await session.getByRole('button', { name: 'Fechar', exact: true }).click();
      await library.waitFor();

      await openMenu(page);
      await menu.getByRole('button', { name: 'Início', exact: true }).click();
      await recent.getByRole('button', { name: 'Abrir biblioteca', exact: true }).click();
      await page.waitForURL('**/#/library');
      await page.goBack();
      await recent.waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    });
  }

  await runCase({ showOnboarding: true }, async ({ page, calls }) => {
    const welcome = page.getByRole('dialog', { name: 'Boas-vindas ao HiAnoter' });
    await welcome.getByRole('radio', { name: 'Usar API do HiAnoter' }).waitFor();
    assert.equal(await welcome.getByRole('radio', { name: 'Usar API do HiAnoter' }).isDisabled(), true);
    await welcome.getByRole('button', { name: 'Continuar', exact: true }).click();
    const step = page.getByRole('dialog', { name: 'Motores de processamento' });
    await chooseOption(step.getByLabel('Padrão de transcrição'), 'groq');
    await step.getByLabel('Chave de API · Groq').fill('test-groq-credential');
    await chooseOption(step.getByLabel('Padrão de geração com IA'), 'gemini');
    await step.getByLabel('Chave de API', { exact: true }).fill('test-gemini-credential');
    await step.getByRole('button', { name: 'Salvar e começar' }).click();
    await step.waitFor({ state: 'hidden' });
    const patch = JSON.parse(calls.find(call => call.method === 'PATCH').body).values;
    assert.equal(patch.default_transcription_provider, 'groq');
    assert.equal(patch.default_llm_provider, 'gemini');
    assert.equal(patch.groq_api_key, 'test-groq-credential');
    assert.equal(patch.gemini_api_key, 'test-gemini-credential');
  });

  await runCase({ sponsoredAvailable: true }, async ({ page, calls }) => {
    const upload = await openImport(page);
    await upload.getByRole('button', { name: 'Configurar ia para resumos e mapas', exact: true }).click();
    const configuration = page.getByRole('dialog', { name: 'Configurar geração com IA' });
    await configuration.getByLabel('Provedor', { exact: true }).click();
    await configuration.getByRole('option', { name: /Google Gemini/ }).click();
    await configuration.getByLabel('Chave de API', { exact: true }).fill('test-gemini-credential');
    await configuration.getByRole('button', { name: 'Salvar & Aplicar' }).click();
    await configuration.waitFor({ state: 'hidden' });
    assert.equal(await upload.getByLabel('IA para resumos e mapas', { exact: true }).getAttribute('data-value'), 'gemini');
    await chooseOption(upload.getByLabel('Motor de transcrição', { exact: true }), 'hianoter');
    await upload.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    const sent = calls.find(call => call.path === '/api/recordings/upload');
    assert.equal(sent.query.transcription_provider, 'hianoter');
    assert.equal(sent.query.llm_provider, 'gemini');
    assert.deepEqual(JSON.parse(calls.find(call => call.method === 'PATCH').body).values, {
      gemini_api_key: 'test-gemini-credential',
    });
  });

  await runCase({ mobile: true, sponsoredAvailable: true }, async ({ page, calls }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addStyleTag({ content: ':root { --edge-top: 28px; }' });
    const header = await page.locator('.liquid-topbar').boundingBox();
    assert.ok(header.y >= 28 && header.height < 66, 'status bar inset stays outside the header');
    await page.getByRole('button', { name: /^Nova sessão/ }).click();
    const session = page.getByRole('dialog', { name: 'Nova sessão', exact: true });
    await session.getByRole('button', { name: 'Só transcrever' }).click();
    const chooser = page.waitForEvent('filechooser');
    await session.getByRole('button', { name: /^Importar Áudio/ }).click();
    await (await chooser).setFiles({ name: 'teste.wav', mimeType: 'audio/wav', buffer: Buffer.from('audio') });
    const upload = page.getByRole('dialog', { name: 'Só transcrever' });
    await chooseOption(upload.getByLabel('Motor de transcrição', { exact: true }), 'local');
    assert.equal(await upload.getByLabel('IA para resumos e mapas').count(), 0);
    await upload.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    assert.equal(calls.find(call => call.path === '/api/recordings/upload').query.llm_provider, 'none');
    assert.equal(JSON.parse(calls.find(call => call.path.endsWith('/process')).body).llm_provider, 'none');
    await page.getByRole('button', { name: 'Exportar para o Notion' }).click();
    await page.getByRole('link', { name: 'Página no Notion' }).waitFor();
    await page.getByRole('button', { name: 'Atualizar no Notion' }).click();
    await page.getByText('Conteúdo enviado ao Notion.', { exact: true }).waitFor();
    assert.equal(calls.filter(call => call.path.endsWith('/export-notion')).length, 2);

    // Exercise both portrait and landscape layouts with safe-area offsets.
    for (const [width, height] of [[768, 1024], [1024, 768]]) {
      await page.setViewportSize({ width, height });
      await openAppSettings(page);
      const settings = page.getByRole('region', { name: 'Configurações', exact: true });
      assert.ok(await settings.evaluate(panel => panel.scrollWidth <= panel.clientWidth));
      await page.screenshot({ path: path.join(artifacts, `liquid-settings-${width}.png`), animations: 'disabled' });
      await page.getByRole('button', { name: 'Voltar das configurações' }).click();
    }

    const menu = await openMenu(page);
    await menu.getByRole('button', { name: 'Nova sessão', exact: true }).click();
    await session.getByRole('button', { name: 'Só transcrever' }).click();
    await session.getByRole('button', { name: /^Gravar Áudio/ }).click();
    const studio = page.getByRole('dialog', { name: 'Só transcrever' });
    await studio.getByRole('button', { name: 'Iniciar Gravação Agora' }).click();
    await page.getByRole('heading', { name: 'Gravando Áudio ao Vivo' }).waitFor();
    await page.getByText('00:01', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'Salvar e transcrever', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').at(-1).query.llm_provider, 'none');
    assert.equal(JSON.parse(calls.filter(call => call.path.endsWith('/process')).at(-1).body).llm_provider, 'none');
  });

  const recording = {
    ...detail('mixed', 'Regeneração com motores independentes'),
    status: 'COMPLETED', raw_transcript: 'Áudio de teste',
    summary_markdown: '## Tema\n- Conceito da gravação',
    mindmap_json: JSON.stringify({ name: 'Tema', subbranches: [{ name: 'Conceito', subbranches: [] }] }),
    llm_provider: 'hianoter',
  };
  await runCase({ cloud: true, sponsoredAvailable: true, recordings: [recording] }, async ({ page, calls }) => {
    await page.evaluate(() => { location.hash = '/recording/mixed'; });
    await page.getByRole('tab', { name: 'Resumo', exact: true }).click();
    await page.getByRole('button', { name: 'Novo Resumo', exact: true }).click();
    const summary = page.getByRole('dialog', { name: 'Gerar resumo com IA' });
    await chooseOption(summary.getByLabel('IA para gerar resumo', { exact: true }), 'openrouter');
    await summary.getByRole('button', { name: 'Gerar Novo Resumo' }).click();
    await summary.waitFor({ state: 'hidden' });
    assert.equal(JSON.parse(calls.find(call => call.path.endsWith('/summarize')).body).llm_provider, 'openrouter');

    await page.getByRole('tab', { name: 'Mapa Mental', exact: true }).click();
    await page.getByRole('button', { name: 'Regenerar mapa mental', exact: true }).click();
    await chooseOption(page.getByLabel('IA para mapa mental', { exact: true }), 'openrouter');
    const mapRequest = page.waitForRequest(request => request.url().endsWith('/mindmap') && request.method() === 'POST');
    await page.getByRole('button', { name: 'Gerar Mapa Mental com IA' }).click();
    assert.equal((await mapRequest).postDataJSON().llm_provider, 'openrouter');

    await page.getByRole('tab', { name: 'Transcrição', exact: true }).click();
    await page.getByRole('button', { name: 'Transcrever Novamente', exact: true }).click();
    const transcription = page.getByRole('dialog', { name: 'Transcrever áudio' });
    await chooseOption(transcription.getByLabel('Motor de transcrição', { exact: true }), 'hianoter');
    await chooseOption(transcription.getByLabel('IA para resumos e mapas', { exact: true }), 'openrouter');
    await transcription.getByRole('button', { name: 'Iniciar Nova Transcrição' }).click();
    await transcription.waitFor({ state: 'hidden' });
    const next = JSON.parse(calls.find(call => call.path.endsWith('/transcribe')).body);
    assert.equal(next.provider, 'hianoter');
    assert.equal(next.llm_provider, 'openrouter');
    assert.equal(calls.filter(call => call.method === 'PATCH').length, 0);
  });

  console.log('PASS: independent engines, guided setup on 320px, in-place credentials, and ad placements in home/library');
})().catch(error => { console.error(error); process.exitCode = 1; });
