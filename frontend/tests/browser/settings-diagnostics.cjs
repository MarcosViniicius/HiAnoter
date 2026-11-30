const assert = require('node:assert/strict');
const { runCase } = require('./fixture.cjs');
const { artifacts } = require('./runtime.cjs');
const path = require('node:path');

const success = { ok: true, checks: [{ id: 'llm', label: 'IA de resumo e chat', ok: true, detail: 'Modelo testado com sucesso' }] };
async function openSettings(page) {
  await page.getByRole('button', { name: 'Configurações', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Configurações', exact: true });
  await dialog.getByRole('button', { name: 'Testar', exact: true }).waitFor();
  return dialog;
}

(async () => {
  await runCase({ diagnostics: ({ res, json }) => json(res, success) }, async ({ page, calls }) => {
    const dialog = await openSettings(page);
    await dialog.getByRole('button', { name: /OpenRouter \(Multi-Modelos\)/ }).click();
    await page.getByRole('option', { name: /OpenAI Oficial/ }).click();
    await dialog.locator('input[type="password"]').first().fill('test-unsaved-credential');
    await dialog.getByRole('button', { name: 'Testar', exact: true }).click();
    await dialog.getByText('Modelo testado com sucesso', { exact: true }).waitFor();
    const request = calls.find(call => call.path === '/api/settings/test');
    const body = request.body ? JSON.parse(request.body) : {};
    assert.equal(body.values?.llm_provider, 'openai', 'test must check the current form provider');
    assert.equal(body.values?.llm_model, 'gpt-4o-mini', 'test must check the current form model');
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
    await dialog.getByRole('button', { name: 'Fechar configurações', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    release();
    dialog = await openSettings(page);
    assert.ok(await dialog.getByRole('button', { name: 'Testar', exact: true }).isEnabled());
    assert.equal(await dialog.getByRole('list', { name: 'Resultados do teste de configurações' }).count(), 0);
    console.log('PASS: closing and reopening settings clears an interrupted test');
  });
})().catch(error => { console.error(error); process.exitCode = 1; });
