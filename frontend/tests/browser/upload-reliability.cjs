const assert = require('node:assert/strict');
const { runCase, openImport, openRecordingStudio, chooseOption } = require('./fixture.cjs');
const { artifacts } = require('./runtime.cjs');
const path = require('node:path');

(async () => {
  await runCase({ failures: { process: 1 } }, async ({ page, calls, records }) => {
    const dialog = await openImport(page);
    await chooseOption(dialog.getByLabel('Idioma do áudio', { exact: true }), 'fr');
    await dialog.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).click();
    await dialog.getByRole('alert').filter({ hasText: 'Falha simulada: process' }).waitFor();
    await dialog.getByRole('button', { name: 'Fechar aviso', exact: true }).click();
    await dialog.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 1);
    assert.equal(records.length, 1);
    for (const call of calls.filter(call => call.path.endsWith('/process'))) assert.equal(JSON.parse(call.body).language, 'fr');
    console.log('PASS: process retry reuses the saved audio, language and recording ID without reload');
  });

  await runCase({ failures: { 'segundo.pdf': 1, text: 1, url: 1 } }, async ({ page, calls, records }) => {
    const dialog = await openImport(page);
    await dialog.locator('input[type="file"]').setInputFiles(['primeiro.pdf', 'segundo.pdf'].map(name => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('test pdf') })));
    await dialog.getByRole('button', { name: '+ Nota', exact: true }).click();
    await dialog.getByPlaceholder('Título da nota ou tema (opcional)').fill('Nota importante');
    await dialog.locator('textarea').fill('Contexto de apoio');
    await dialog.getByRole('button', { name: 'Adicionar Nota', exact: true }).click();
    await dialog.getByRole('button', { name: 'Link / Web / YouTube', exact: true }).click();
    await dialog.getByPlaceholder('Título ou descrição do link (opcional)').fill('Artigo de apoio');
    await dialog.locator('input[type="url"]').fill('https://example.org/artigo');
    await dialog.getByRole('button', { name: 'Adicionar Link', exact: true }).click();
    await dialog.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).click();
    for (const key of ['segundo.pdf', 'text', 'url']) {
      await dialog.getByRole('alert').filter({ hasText: 'Falha simulada: ' + key }).waitFor();
      assert.equal(calls.filter(call => call.path.endsWith('/process')).length, 0, 'must not process with missing materials');
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (key === 'segundo.pdf') await page.screenshot({ path: path.join(artifacts, 'upload-retry-mobile.png') });
      await dialog.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
    }
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 1);
    assert.equal(calls.filter(call => call.path.endsWith('/documents/upload') && call.body.includes('filename="primeiro.pdf"')).length, 1);
    assert.equal(calls.filter(call => call.path.endsWith('/documents/upload') && call.body.includes('filename="segundo.pdf"')).length, 2);
    assert.equal(calls.filter(call => call.path.endsWith('/documents/note') && JSON.parse(call.body).doc_type === 'text').length, 2);
    assert.equal(calls.filter(call => call.path.endsWith('/documents/note') && JSON.parse(call.body).doc_type === 'url').length, 2);
    assert.equal(records[0].documents_count, 4);
    console.log('PASS: PDF, note and link failures remain visible, block processing and retry only unfinished materials');
  });

  await runCase({ expireUpload: true }, async ({ page, calls }) => {
    const dialog = await openImport(page);
    await dialog.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).click();
    const auth = page.getByRole('dialog', { name: 'Acesso protegido', exact: true });
    await auth.waitFor();
    await auth.getByText('O envio foi interrompido. Entre para voltar à sessão e tentar enviar novamente.', { exact: true }).waitFor();
    await auth.getByText(`Servidor ${new URL(page.url()).origin}`, { exact: true }).waitFor();
    assert.ok(await auth.locator('input').evaluate(input => {
      const box = input.getBoundingClientRect();
      return input.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }), 'authentication must be above the import dialog');
    await page.keyboard.press('Escape');
    assert.equal(await dialog.count(), 1, 'authentication Escape must retain the file form');
    await auth.locator('input').fill('test-renewed-token');
    await auth.getByRole('button', { name: 'Entrar', exact: true }).click();
    await auth.waitFor({ state: 'hidden' });
    await dialog.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    const attempts = calls.filter(call => call.path === '/api/recordings/upload');
    assert.equal(attempts.length, 2);
    assert.ok(attempts.every(call => call.body.includes('filename="aula.wav"')));
    assert.equal(attempts[1].token, 'test-renewed-token');
    console.log('PASS: expired upload authentication can be renewed without losing the selected file');
  });

  for (const draft of [false, true]) await runCase({ failures: { text: 1, ...(draft ? {} : { process: 1 }) } }, async ({ page, calls, records }) => {
    await openRecordingStudio(page);
    const studio = page.getByRole('dialog', { name: 'Estúdio de Gravação ao Vivo', exact: true });
    await studio.getByRole('button', { name: 'Iniciar Gravação Agora', exact: true }).click();
    const activeStudio = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Gravando Áudio ao Vivo', exact: true }) });
    await activeStudio.getByPlaceholder('Pontos importantes ou decisões…').fill('Anotação preservada');
    await activeStudio.getByRole('button', { name: 'Anotar', exact: true }).click();
    await activeStudio.getByRole('button', { name: 'Documentos (0)', exact: true }).click();
    await activeStudio.locator('input[type="file"]').setInputFiles({ name: 'slide.pdf', mimeType: 'application/pdf', buffer: Buffer.from('test slide') });
    await activeStudio.getByRole('button', { name: draft ? 'Salvar como Rascunho' : 'Finalizar e Processar', exact: true }).click();
    const pending = page.getByRole('dialog', { name: 'Estúdio de Gravação ao Vivo', exact: true });
    await pending.getByRole('alert').filter({ hasText: 'Falha simulada: text' }).waitFor();
    assert.equal(calls.filter(call => call.path.endsWith('/process')).length, 0);
    await pending.getByRole('button', { name: 'Tentar enviar novamente', exact: true }).click();
    if (!draft) {
      await pending.getByRole('alert').filter({ hasText: 'Falha simulada: process' }).waitFor();
      await pending.getByRole('button', { name: 'Tentar enviar novamente', exact: true }).click();
      await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    } else {
      await pending.waitFor({ state: 'hidden' });
      assert.equal(calls.filter(call => call.path.endsWith('/process')).length, 0);
      assert.equal(records[0].status, 'DRAFT');
    }
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 1);
    assert.equal(calls.filter(call => call.path.endsWith('/documents/upload')).length, 1);
    assert.equal(calls.filter(call => call.path.endsWith('/documents/note')).length, 2);
    assert.equal(records[0].documents_count, 2);
    console.log('PASS: live recording resumes files and timestamped notes while preserving ' + (draft ? 'draft mode' : 'processing mode'));
  });
})().catch(error => { console.error(error); process.exitCode = 1; });
