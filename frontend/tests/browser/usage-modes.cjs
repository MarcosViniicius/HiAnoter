const assert = require('node:assert/strict');
const path = require('node:path');
const { runCase, openImport, detail, openMenu, openAppSettings } = require('./fixture.cjs');
const { artifacts } = require('./runtime.cjs');

(async () => {
  await runCase({ mobile: true, showOnboarding: true, sponsoredAvailable: true }, async ({ page, calls }) => {
    const welcome = page.getByRole('dialog', { name: 'Boas-vindas ao HiAnoter' });
    assert.equal(await welcome.getByRole('radio', { name: 'Usar API do HiAnoter' }).isChecked(), true);
    await page.setViewportSize({ width: 320, height: 568 });
    await welcome.getByRole('button', { name: 'Continuar', exact: true }).click();
    const preferences = page.getByRole('dialog', { name: 'Motores de processamento' });
    assert.ok(await preferences.evaluate(panel => panel.scrollWidth <= panel.clientWidth));
    await page.locator('.hianoter-launch').waitFor({ state: 'hidden' });
    await page.screenshot({ path: path.join(artifacts, 'onboarding-320.png'), animations: 'disabled' });
    await preferences.getByLabel('Idioma padrão do áudio').selectOption('pt-br');
    await preferences.getByRole('button', { name: 'Salvar e começar', exact: true }).click();
    await preferences.waitFor({ state: 'hidden' });
    assert.deepEqual(JSON.parse(calls.find(call => call.method === 'PATCH').body).values, {
      default_transcription_provider: 'hianoter', default_llm_provider: 'hianoter', whisper_language: 'pt-br',
    });
    await page.locator('[data-ad-placement="home"]').waitFor({ state: 'attached' });

    const upload = await openImport(page);
    await upload.getByLabel('Motor de transcrição', { exact: true }).selectOption('local');
    assert.equal(await upload.getByLabel('IA para resumos e mapas', { exact: true }).inputValue(), 'hianoter');
    assert.equal(await upload.getByRole('combobox', { name: 'Idioma do áudio' }).inputValue(), 'pt-br');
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
    const settings = page.getByRole('dialog', { name: 'Configurações', exact: true });
    await settings.getByLabel('Padrão de transcrição').selectOption('local');
    await settings.getByLabel('Padrão de geração com IA').selectOption('gemini');
    await settings.getByLabel('Chave de API', { exact: true }).fill('test-gemini-credential');
    await settings.getByRole('button', { name: 'Salvar Configurações', exact: true }).click();
    await page.getByText('Configurações salvas com sucesso.', { exact: true }).waitFor();
    await settings.getByRole('button', { name: 'Fechar configurações', exact: true }).click();
    const menu = await openMenu(page);
    await menu.getByRole('button', { name: 'Início', exact: true }).click();
    await page.locator('[data-ad-placement="home"]').waitFor({ state: 'attached' });
    await page.getByRole('button', { name: 'Abrir biblioteca', exact: true }).click();
    await page.waitForURL('**/#/library');
    await page.getByRole('region', { name: /^Biblioteca/ })
      .locator('[data-ad-placement="library"]').waitFor({ state: 'attached' });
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
    await step.getByLabel('Padrão de transcrição').selectOption('groq');
    await step.getByLabel('Chave de API · Groq').fill('test-groq-credential');
    await step.getByLabel('Padrão de geração com IA').selectOption('gemini');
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
    assert.equal(await upload.getByLabel('IA para resumos e mapas', { exact: true }).inputValue(), 'gemini');
    await upload.getByLabel('Motor de transcrição', { exact: true }).selectOption('hianoter');
    await upload.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    const sent = calls.find(call => call.path === '/api/recordings/upload');
    assert.equal(sent.query.transcription_provider, 'hianoter');
    assert.equal(sent.query.llm_provider, 'gemini');
    assert.deepEqual(JSON.parse(calls.find(call => call.method === 'PATCH').body).values, {
      gemini_api_key: 'test-gemini-credential',
    });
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
    await summary.getByLabel('IA para gerar resumo', { exact: true }).selectOption('openrouter');
    await summary.getByRole('button', { name: 'Gerar Novo Resumo' }).click();
    await summary.waitFor({ state: 'hidden' });
    assert.equal(JSON.parse(calls.find(call => call.path.endsWith('/summarize')).body).llm_provider, 'openrouter');

    await page.getByRole('tab', { name: 'Mapa Mental', exact: true }).click();
    await page.getByRole('button', { name: 'Regenerar mapa mental', exact: true }).click();
    await page.getByLabel('IA para mapa mental', { exact: true }).selectOption('openrouter');
    const mapRequest = page.waitForRequest(request => request.url().endsWith('/mindmap') && request.method() === 'POST');
    await page.getByRole('button', { name: 'Gerar Mapa Mental com IA' }).click();
    assert.equal((await mapRequest).postDataJSON().llm_provider, 'openrouter');

    await page.getByRole('tab', { name: 'Transcrição', exact: true }).click();
    await page.getByRole('button', { name: 'Transcrever Novamente', exact: true }).click();
    const transcription = page.getByRole('dialog', { name: 'Transcrever áudio' });
    await transcription.getByLabel('Motor de transcrição', { exact: true }).selectOption('hianoter');
    await transcription.getByLabel('IA para resumos e mapas', { exact: true }).selectOption('openrouter');
    await transcription.getByRole('button', { name: 'Iniciar Nova Transcrição' }).click();
    await transcription.waitFor({ state: 'hidden' });
    const next = JSON.parse(calls.find(call => call.path.endsWith('/transcribe')).body);
    assert.equal(next.provider, 'hianoter');
    assert.equal(next.llm_provider, 'openrouter');
    assert.equal(calls.filter(call => call.method === 'PATCH').length, 0);
  });

  console.log('PASS: independent engines, guided setup on 320px, in-place credentials, and ad placements in home/library');
})().catch(error => { console.error(error); process.exitCode = 1; });
