const assert = require('node:assert/strict');
const { runCase, openAppSettings, openMenu, chooseOption } = require('./fixture.cjs');
const { artifacts } = require('./runtime.cjs');
const path = require('node:path');

const success = { ok: true, checks: [{ id: 'llm', label: 'IA de resumo e chat', ok: true, detail: 'Modelo testado com sucesso' }] };
async function openSettings(page) {
  await openAppSettings(page);
  const dialog = page.getByRole('region', { name: 'Configurações', exact: true });
  await dialog.getByRole('button', { name: 'Testar', exact: true }).waitFor();
  return dialog;
}

(async () => {
  const fieldHelp = [
    ['data_dir', 'Diretório de dados', 'Onde o HiAnoter guarda uploads e modelos.'],
    ['database_url', 'URL do banco de dados', 'Use sqlite+aiosqlite:///diretorio-de-dados-muito-extenso/para-testar-a-quebra-de-linha/hinoter.db.'],
    ['max_upload_mb', 'Limite de upload', 'Arquivos acima do limite não são aceitos.'],
  ];
  for (const mobile of [false, true]) {
    await runCase({ mobile, fieldHelp }, async ({ page }) => {
      if (mobile) await page.setViewportSize({ width: 320, height: 460 });
      const settings = await openSettings(page);
      await settings.getByRole('button', { name: 'Avançado', exact: true }).click();
      const help = fieldHelp.map(([, label]) => page.getByRole('button', { name: 'Ajuda sobre ' + label, exact: true }));
      const popup = page.getByRole('tooltip');
      await help[0].scrollIntoViewIfNeeded();
      await page.getByText('Armazenamento & Banco de Dados', { exact: true }).hover();
      assert.equal(await popup.count(), 0, 'hovering the settings group must not open help');

      const openHelp = button => mobile ? button.tap() : button.hover();
      await openHelp(help[0]);
      await popup.waitFor();
      assert.equal(await popup.textContent(), fieldHelp[0][2]);
      await openHelp(help[1]);
      assert.equal(await popup.count(), 1);
      assert.equal(await popup.textContent(), fieldHelp[1][2]);
      assert.ok(await popup.evaluate(node => {
        const rect = node.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight &&
          node.scrollWidth <= node.clientWidth && getComputedStyle(node).textTransform === 'none';
      }), 'help text must wrap and remain within the viewport');

      if (mobile) {
        await help[1].tap();
        await popup.waitFor({ state: 'detached' });
        await help[2].tap();
        await popup.waitFor();
        await page.locator('#adv-max-upload-mb').tap();
        await popup.waitFor({ state: 'detached' });
      } else {
        await page.keyboard.press('Escape');
        await popup.waitFor({ state: 'detached' });
        await page.locator('#adv-data-dir').focus();
        await page.keyboard.press('Tab');
        assert.equal(await help[1].evaluate(node => node === document.activeElement), true);
        await popup.waitFor();
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('hinoter:back', { cancelable: true })));
        await popup.waitFor({ state: 'detached' });
        assert.equal(await help[1].evaluate(node => node === document.activeElement), true);
      }
      console.log(`PASS: field help is exclusive, dismissible and fits on ${mobile ? 'mobile' : 'desktop'}`);
    });
  }

  await runCase({ mobile: true }, async ({ page }) => {
    await page.getByRole('button', { name: /^Abrir biblioteca/i }).click();
    const search = page.getByRole('textbox', { name: 'Buscar gravações' });
    await search.fill('aula');
    const settings = await openSettings(page);
    const back = page.getByRole('button', { name: 'Voltar das configurações' });
    assert.equal(new URL(page.url()).hash, '#/settings');
    await settings.locator('h1:focus').waitFor();
    assert.equal(await page.locator('main #settings-title').count(), 1);
    assert.equal(await page.locator('[aria-modal="true"]').count(), 0);
    await page.setViewportSize({ width: 320, height: 640 });
    const save = settings.getByRole('button', { name: 'Salvar Configurações' });
    assert.ok(await save.evaluate(button => {
      const bounds = button.getBoundingClientRect();
      const main = document.querySelector('main');
      const viewport = main.getBoundingClientRect();
      return bounds.top >= viewport.top && bounds.bottom <= viewport.bottom &&
        main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= innerWidth;
    }), 'save must fit in the mobile viewport before scrolling');
    await page.screenshot({ path: path.join(artifacts, 'settings-page-320.png'), animations: 'disabled' });

    const settingsMenu = await openMenu(page);
    assert.equal(await settingsMenu.getByRole('button', { name: 'Configurações' }).getAttribute('aria-current'), 'page');
    await page.keyboard.press('Escape');
    await settingsMenu.waitFor({ state: 'hidden' });

    const provider = settings.getByLabel('Padrão de geração com IA');
    await chooseOption(provider, 'openai');
    const discard = page.getByRole('alertdialog', { name: 'Descartar alterações não salvas?' });
    await back.click();
    await discard.getByRole('button', { name: 'Cancelar' }).click();
    await discard.waitFor({ state: 'hidden' });
    assert.match(await provider.innerText(), /OpenAI/);

    await page.evaluate(() => history.back());
    await discard.getByRole('button', { name: 'Descartar', exact: true }).click();
    await search.waitFor();
    assert.equal(new URL(page.url()).hash, '#/library');
    assert.equal(await search.inputValue(), 'aula');

    await page.evaluate(() => window.dispatchEvent(new CustomEvent('hinoter:open-settings', { detail: { focus: 'notion' } })));
    await page.locator('#settings-notion-section :focus').waitFor();
    assert.equal(new URL(page.url()).hash, '#/settings?section=notion');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('hinoter:open-settings', { detail: { focus: 'engines' } })));
    await page.locator('#settings-engines-section :focus').waitFor();
    assert.equal(new URL(page.url()).hash, '#/settings?section=engines');
    await back.click();
    await search.waitFor();
    console.log('PASS: full settings route, keyboard focus, unsaved changes protection, section links and return to filtered library');
  });

  await runCase({ diagnostics: ({ res, json }) => json(res, success) }, async ({ page, calls }) => {
    const dialog = await openSettings(page);
    await chooseOption(dialog.getByLabel('Padrão de geração com IA'), 'openai');
    await dialog.locator('input[type="password"]').first().fill('test-unsaved-credential');
    await dialog.getByRole('button', { name: 'Testar', exact: true }).click();
    await dialog.getByText('Modelo testado com sucesso', { exact: true }).waitFor();
    const request = calls.find(call => call.path === '/api/settings/test');
    const body = request.body ? JSON.parse(request.body) : {};
    assert.equal(body.values?.default_llm_provider, 'openai', 'test must check the current form provider');
    assert.equal(body.values?.openai_api_key, 'test-unsaved-credential', 'test must check the unsaved key');
    assert.equal(calls.filter(call => call.method === 'PATCH').length, 0, 'testing must not save the draft');
    await page.screenshot({ path: path.join(artifacts, 'settings-test-desktop.png') });
    console.log('PASS: configuration test sends current form values without saving');
  });

  for (const invalid of [false, true]) {
    let attempts = 0;
    await runCase({ mobile: invalid, diagnostics: ({ res, json }) => {
      attempts++;
      if (attempts === 1) return invalid ? json(res, { ok: true }) : json(res, { detail: 'Falha simulada no provedor' }, 503);
      json(res, success);
    } }, async ({ page }) => {
      const dialog = await openSettings(page);
      await dialog.getByRole('button', { name: 'Testar', exact: true }).click();
      await dialog.getByText(invalid ? 'O servidor retornou um resultado de teste inválido. Tente novamente.' : 'Falha simulada no provedor', { exact: true }).waitFor();
      assert.ok(await dialog.getByRole('button', { name: 'Testar', exact: true }).isEnabled());
      if (invalid) {
        await dialog.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {}))));
        await page.screenshot({ path: path.join(artifacts, 'settings-test-mobile-error.png') });
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await dialog.getByRole('button', { name: 'Testar', exact: true }).click();
      await dialog.getByText('Modelo testado com sucesso', { exact: true }).waitFor();
      assert.equal(attempts, 2);
      console.log('PASS: ' + (invalid ? 'invalid response' : 'provider error') + ' keeps the settings usable and supports retry');
    });
  }

  let finishFirst, receivedFirst;
  const firstRequest = new Promise(resolve => { receivedFirst = resolve; });
  let count = 0;
  await runCase({ diagnostics: ({ res, json }) => {
    count++;
    if (count === 1) { finishFirst = () => json(res, { ...success, checks: [{ ...success.checks[0], detail: 'Resultado antigo' }] }); receivedFirst(); }
    else json(res, success);
  } }, async ({ page, calls }) => {
    const dialog = await openSettings(page);
    await dialog.getByRole('button', { name: 'Testar', exact: true }).click();
    await firstRequest;
    assert.ok(await dialog.getByRole('button', { name: 'Testando…', exact: true }).isDisabled());
    await dialog.getByRole('button', { name: 'Cancelar teste', exact: true }).click();
    assert.ok(await dialog.getByRole('button', { name: 'Testar', exact: true }).isEnabled());
    await dialog.getByRole('button', { name: 'Testar', exact: true }).click();
    await dialog.getByText('Modelo testado com sucesso', { exact: true }).waitFor();
    finishFirst();
    await page.waitForTimeout(100);
    assert.equal(await dialog.getByText('Resultado antigo', { exact: true }).count(), 0);
    assert.equal(calls.filter(call => call.path === '/api/settings/test').length, 2);
    console.log('PASS: cancellation releases the button and ignores the previous response');
  });

  let editedFirst, receivedEdit;
  const editRequest = new Promise(resolve => { receivedEdit = resolve; });
  let editCount = 0;
  await runCase({ diagnostics: ({ res, json }) => {
    editCount++;
    if (editCount === 1) { editedFirst = () => json(res, { ...success, checks: [{ ...success.checks[0], detail: 'Chave antiga' }] }); receivedEdit(); }
    else json(res, success);
  } }, async ({ page, calls }) => {
    const dialog = await openSettings(page);
    const input = dialog.locator('input[type="password"]').first();
    await input.fill('first-test-credential');
    await dialog.getByRole('button', { name: 'Testar', exact: true }).click();
    await editRequest;
    await input.fill('second-test-credential');
    assert.ok(await dialog.getByRole('button', { name: 'Testar', exact: true }).isEnabled());
    await dialog.getByRole('button', { name: 'Testar', exact: true }).click();
    await dialog.getByText('Modelo testado com sucesso', { exact: true }).waitFor();
    editedFirst();
    assert.equal(await dialog.getByText('Chave antiga', { exact: true }).count(), 0);
    const requests = calls.filter(call => call.path === '/api/settings/test');
    assert.equal(JSON.parse(requests[1].body).values.openrouter_api_key, 'second-test-credential');
    console.log('PASS: editing a setting cancels an outdated test and the next attempt uses the new value');
  });

  let release, received;
  const requestStarted = new Promise(resolve => { received = resolve; });
  await runCase({ diagnostics: ({ res, json }) => { release = () => json(res, success); received(); } }, async ({ page }) => {
    let dialog = await openSettings(page);
    await dialog.getByRole('button', { name: 'Testar', exact: true }).click();
    await requestStarted;
    await page.getByRole('button', { name: 'Voltar das configurações', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    release();
    dialog = await openSettings(page);
    assert.ok(await dialog.getByRole('button', { name: 'Testar', exact: true }).isEnabled());
    assert.equal(await dialog.getByRole('list', { name: 'Resultados do teste de configurações' }).count(), 0);
    console.log('PASS: closing and reopening settings clears an interrupted test');
  });
})().catch(error => { console.error(error); process.exitCode = 1; });
