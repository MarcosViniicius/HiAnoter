const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { unzipSync, strFromU8 } = require('fflate');
const { artifacts } = require('./runtime.cjs');
const { runCase, detail, openRecordingStudio } = require('./fixture.cjs');

(async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQ6soCAAIAAR+cjyCEAAAAAElFTkSuQmCC', 'base64');
  const recording = {
    ...detail('export', 'Aula de revisão'), status: 'COMPLETED',
    summary_markdown: '# Síntese\n\nRevisão da matéria.',
    raw_transcript: 'Transcrição completa.',
    action_items: ['Revisar as notas da aula.'],
    documents: [
      { id: 'photo', filename: 'lousa.png', doc_type: 'image' },
      { id: 'note', filename: 'Pontos da aula', doc_type: 'text', content_text: 'Minha anotação.' },
      { id: 'link', filename: 'Site do curso', doc_type: 'url', diagnostics: { source_url: 'https://example.com/curso' } },
    ],
  };
  await runCase({ recordings: [recording], exportImage: png, mobile: true }, async ({ page }) => {
    await page.evaluate(() => { location.hash = '#/recording/export'; });
    const open = () => page.getByRole('button', { name: 'Exportar sessão', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Exportar sessão' });
    await open();
    await dialog.getByRole('button', { name: 'Markdown' }).click();
    await dialog.getByRole('checkbox', { name: 'Transcrição' }).uncheck();
    const [zip] = await Promise.all([
      page.waitForEvent('download'), dialog.getByRole('button', { name: 'Baixar arquivo' }).click(),
    ]);
    assert.match(zip.suggestedFilename(), /\.zip$/);
    const entries = unzipSync(await fs.readFile(await zip.path()));
    const document = strFromU8(entries['Aula de revisão.md']);
    assert.match(document, /Minha anotação/);
    assert.match(document, /https:\/\/example\.com\/curso/);
    assert.match(document, /imagens\/1-lousa\.png/);
    assert.doesNotMatch(document, /Transcrição completa/);
    assert.deepEqual(Buffer.from(entries['imagens/1-lousa.png']), png);

    await open();
    const [pdf] = await Promise.all([
      page.waitForEvent('download'), dialog.getByRole('button', { name: 'Baixar arquivo' }).click(),
    ]);
    assert.match(pdf.suggestedFilename(), /\.pdf$/);
    assert.equal((await fs.readFile(await pdf.path())).subarray(0, 5).toString(), '%PDF-');
    await pdf.saveAs(path.join(artifacts, 'session-export.pdf'));
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('tab', { name: 'Transcrição' }).click();
    await page.getByRole('tab', { name: 'Resumo' }).click();
    await page.getByRole('region', { name: 'Conteúdo do Resumo' }).getByText('Revisar as notas da aula.').waitFor();
    console.log('PASS: selected Markdown archive has images, notes and links, and PDF downloads in mobile browser');

    await page.route('**/documents/photo/original', route => route.fulfill({ status: 404 }));
    await open();
    const [partialPdf] = await Promise.all([
      page.waitForEvent('download', { timeout: 8000 }), dialog.getByRole('button', { name: 'Baixar arquivo' }).click(),
    ]);
    assert.equal((await fs.readFile(await partialPdf.path())).subarray(0, 5).toString(), '%PDF-');
    await dialog.getByRole('status').filter({ hasText: /Algumas imagens não puderam ser incluídas/ }).waitFor();
    await dialog.getByRole('button', { name: 'Markdown' }).click();
    const [partialMarkdown] = await Promise.all([
      page.waitForEvent('download'), dialog.getByRole('button', { name: 'Baixar arquivo' }).click(),
    ]);
    assert.match(partialMarkdown.suggestedFilename(), /\.md$/);
    assert.match(await fs.readFile(await partialMarkdown.path(), 'utf8'), /Transcrição completa/);
    await dialog.getByRole('status').filter({ hasText: /Algumas imagens não puderam ser incluídas/ }).waitFor();
    console.log('PASS: a missing original image does not block PDF or Markdown text');
  });

  const longSummary = [
    '# Resumo com fórmulas',
    '$$\nx^2 + y^2 = z^2\n$$',
    ...Array.from({ length: 80 }, (_, index) => `Parágrafo ${index + 1}. ${'Trecho de uma revisão de álgebra. '.repeat(3)}`),
    '[07:49] Última linha da síntese longa.',
  ].join('\n\n');
  await runCase({ recordings: [{ ...recording, summary_markdown: longSummary }] }, async ({ page }) => {
    await page.evaluate(() => {
      location.hash = '#/recording/export';
      window.print = () => { window.printInvoked = true; };
    });
    const summary = page.getByRole('region', { name: 'Conteúdo do Resumo' });
    await summary.getByRole('button', { name: 'PDF', exact: true }).click();
    assert.equal(await page.evaluate(() => window.printInvoked), true);
    const [markdown] = await Promise.all([
      page.waitForEvent('download'), summary.getByRole('button', { name: '.md', exact: true }).click(),
    ]);
    assert.match(markdown.suggestedFilename(), /\.md$/);
    assert.equal(await fs.readFile(await markdown.path(), 'utf8'), longSummary);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('.liquid-topbar').isVisible(), false);
    assert.equal(await page.getByRole('tablist').isVisible(), false);
    assert.equal(await page.locator('main').evaluate(main => getComputedStyle(main).overflow), 'visible');
    assert.equal(await summary.locator('.katex-display').isVisible(), true);
    assert.equal(await summary.getByText('[07:49]', { exact: true }).isVisible(), true);
    const printed = await page.pdf({ format: 'A4', path: path.join(artifacts, 'summary-printed.pdf') });
    assert.ok(printed.toString('latin1').match(/\/Type \/Page\b/g)?.length > 2, 'long summary spans multiple A4 pages');
    console.log('PASS: summary Markdown downloads and print preserves math and flows across multiple pages');
  });

  await runCase({ allowReload: true, mobile: true }, async ({ page, context, calls }) => {
    const url = page.url();
    await page.getByRole('button', { name: /^Nova sessão/ }).waitFor();
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'aula offline.wav', mimeType: 'audio/wav', buffer: Buffer.from('audio-guardado'),
    });
    await page.getByText('Contexto da transcrição', { exact: true }).click();
    await page.getByLabel('Descrição breve').fill('Aula de álgebra');
    await page.getByRole('button', { name: 'Adicionar à fila offline' }).click();
    await page.getByRole('heading', { name: 'Fila offline' }).waitFor();
    assert.equal(calls.filter((call) => call.path === '/api/recordings/upload').length, 0);

    await page.close();
    await context.setOffline(false);
    const reopened = await context.newPage();
    const started = reopened.waitForResponse((response) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/process'));
    await reopened.goto(url + '#/library');
    await reopened.getByRole('button', { name: /aula offline/ }).waitFor();
    await started;
    const uploads = calls.filter((call) => call.path === '/api/recordings/upload');
    assert.equal(uploads.length, 1);
    assert.match(uploads[0].query.offline_id, /^[\da-f-]{36}$/);
    assert.match(uploads[0].body, /audio-guardado/);
    assert.match(uploads[0].body, /Aula de álgebra/);
    assert.equal(uploads[0].query.transcription_context, undefined);
    const process = calls.find(call => call.path === `/api/recordings/${uploads[0].query.offline_id}/process`);
    assert.equal(JSON.parse(process.body).only_draft, true);
    await reopened.getByRole('heading', { name: 'Fila offline' }).waitFor({ state: 'hidden' });
    console.log('PASS: imported audio stays on the device offline and resumes automatically after reopening');
  });

  await runCase({ mobile: true, expireUpload: true }, async ({ page, context, calls }) => {
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'fila autenticada.wav', mimeType: 'audio/wav', buffer: Buffer.from('audio-preservado'),
    });
    await page.getByRole('button', { name: 'Adicionar à fila offline' }).click();
    await page.getByRole('heading', { name: 'Fila offline' }).waitFor();
    await context.setOffline(false);
    const auth = page.getByRole('dialog', { name: 'Acesso protegido' });
    await auth.locator('input').fill('test-renewed-token');
    await auth.getByRole('button', { name: 'Entrar', exact: true }).click();
    await auth.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: 'Fila offline' }).waitFor({ state: 'hidden' });
    const uploads = calls.filter(call => call.path === '/api/recordings/upload');
    assert.equal(uploads.length, 2);
    assert.equal(uploads[0].query.offline_id, uploads[1].query.offline_id);
    assert.equal(uploads[1].token, 'test-renewed-token');
    console.log('PASS: offline upload resumes after sign-in with the same recording ID');
  });

  await runCase({ mobile: true }, async ({ page, context, calls }) => {
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await openRecordingStudio(page);
    await page.getByRole('button', { name: 'Iniciar Gravação Agora' }).click();
    await page.getByRole('heading', { name: 'Gravando Áudio ao Vivo' }).waitFor();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'Adicionar à fila offline' }).click();
    await page.getByRole('heading', { name: 'Fila offline' }).waitFor();
    assert.equal(calls.filter((call) => call.path === '/api/recordings/upload').length, 0);
    await context.setOffline(false);
    await page.getByRole('heading', { name: 'Fila offline' }).waitFor({ state: 'hidden' });
    const upload = calls.find((call) => call.path === '/api/recordings/upload' && call.query.offline_id);
    assert.match(upload.body, /Content-Type: audio\//i);
    console.log('PASS: live microphone capture can start offline and is sent on reconnect');
  });
})().catch((error) => { console.error(error); process.exitCode = 1; });
