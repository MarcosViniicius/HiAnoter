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
    console.log('PASS: selected Markdown archive has images, notes and links, and PDF downloads in mobile browser');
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
